<?php
/**
 * Pure-PHP PDF merger + A4 normalizer.
 * No Composer, no FPDI, no qpdf, no GD required.
 *
 * Strategy: copy all objects from each source PDF, renumber their references,
 * and create fresh /Page objects whose /MediaBox is A4. The original page
 * content stream is kept byte-for-byte and wrapped with:
 *
 *     q  <scale/rotate/translate matrix> cm
 *     <original content>
 *     Q
 *
 * This preserves compressed image streams without decoding them.
 */

define('A4_W', 595.28);
define('A4_H', 841.89);
define('PDF_MARGIN', 12.0);

function pm_value_after(string $s, string $key): ?string
{
    $pos = strpos($s, $key);
    if ($pos === false) return null;
    $i = $pos + strlen($key);
    $len = strlen($s);
    while ($i < $len && ctype_space($s[$i])) $i++;
    if ($i >= $len) return null;

    if ($s[$i] === '<' && ($s[$i + 1] ?? '') === '<') {
        $depth = 0;
        $start = $i;
        for (; $i < $len; $i++) {
            if ($s[$i] === '<' && ($s[$i + 1] ?? '') === '<') {
                $depth++; $i++;
            } elseif ($s[$i] === '>' && ($s[$i + 1] ?? '') === '>') {
                $depth--; $i++;
                if ($depth === 0) { $i++; break; }
            }
        }
        return substr($s, $start, $i - $start);
    }

    if ($s[$i] === '[') {
        $depth = 0;
        $start = $i;
        for (; $i < $len; $i++) {
            if ($s[$i] === '[') $depth++;
            elseif ($s[$i] === ']') {
                $depth--;
                if ($depth === 0) { $i++; break; }
            }
        }
        return substr($s, $start, $i - $start);
    }

    if (preg_match('/\G(-?\d+)\s+\d+\s+R/', $s, $m, 0, $i)) return $m[0];
    if (preg_match('/\G(\/[\w#.\-]+)/', $s, $m, 0, $i)) return $m[0];
    if (preg_match('/\G(-?\d+(?:\.\d+)?)/', $s, $m, 0, $i)) return $m[0];
    return null;
}

function pm_inherited(array $objects, int $num, string $key): ?string
{
    $seen = [];
    while (isset($objects[$num]) && !isset($seen[$num])) {
        $seen[$num] = true;
        $dict = $objects[$num]['dict'];
        $value = pm_value_after($dict, $key);
        if ($value !== null && $value !== '') return $value;
        $parent = pm_value_after($dict, '/Parent');
        if (!$parent || !preg_match('/(\d+)\s+0\s+R/', $parent, $m)) return null;
        $num = (int)$m[1];
    }
    return null;
}

function pm_rewrite_refs(string $s, array $map): string
{
    return preg_replace_callback('/\b(\d+)\s+0\s+R\b/', function ($m) use ($map) {
        $n = (int)$m[1];
        return isset($map[$n]) ? $map[$n] . ' 0 R' : $m[0];
    }, $s);
}

function pm_stream_raw(string $part): string
{
    $sp = strpos($part, 'stream');
    if ($sp === false) return '';
    $i = $sp + strlen('stream');
    if (($part[$i] ?? '') === "\r" && ($part[$i + 1] ?? '') === "\n") $i += 2;
    elseif (($part[$i] ?? '') === "\n" || ($part[$i] ?? '') === "\r") $i++;
    $ep = strpos($part, 'endstream', $i);
    if ($ep === false) return substr($part, $i);
    $end = $ep;
    if ($end > $i && $part[$end - 1] === "\n") $end--;
    if ($end > $i && $part[$end - 1] === "\r") $end--;
    return substr($part, $i, $end - $i);
}

function pm_png_predict_decode(string $data, int $rowLen): string
{
    $out = '';
    $pos = 0;
    $prev = str_repeat("\0", $rowLen);
    $len = strlen($data);
    while ($pos < $len) {
        $filter = ord($data[$pos]);
        $row = substr($data, $pos + 1, $rowLen);
        $pos += $rowLen + 1;
        if (strlen($row) < $rowLen) $row = str_pad($row, $rowLen, "\0");
        $cur = $row;
        for ($i = 0; $i < $rowLen; $i++) {
            $a = $i > 0 ? ord($cur[$i - 1]) : 0;
            $b = ord($prev[$i]);
            $c = $i > 0 ? ord($prev[$i - 1]) : 0;
            $x = ord($row[$i]);
            switch ($filter) {
                case 1: $x += $a; break;
                case 2: $x += $b; break;
                case 3: $x += intdiv($a + $b, 2); break;
                case 4:
                    $p = $a + $b - $c;
                    $pa = abs($p - $a); $pb = abs($p - $b); $pc = abs($p - $c);
                    $x += ($pa <= $pb && $pa <= $pc) ? $a : (($pb <= $pc) ? $b : $c);
                    break;
            }
            $cur[$i] = chr($x & 0xFF);
        }
        $out .= $cur;
        $prev = $cur;
    }
    return $out;
}

function pm_decode_stream(string $dict, string $part): ?string
{
    $raw = pm_stream_raw($part);
    if (preg_match('/\/FlateDecode/', $dict)) {
        $decoded = @gzuncompress($raw);
        if ($decoded === false) return null;
        if (preg_match('/\/Predictor\s+(\d+)/', $dict, $pm) && (int)$pm[1] >= 10) {
            $cols = preg_match('/\/Columns\s+(\d+)/', $dict, $cm) ? (int)$cm[1] : 1;
            $colors = preg_match('/\/Colors\s+(\d+)/', $dict, $cm) ? (int)$cm[1] : 1;
            $bpc = preg_match('/\/BitsPerComponent\s+(\d+)/', $dict, $cm) ? (int)$cm[1] : 8;
            $rowLen = max(1, (int)ceil($cols * $colors * $bpc / 8));
            $decoded = pm_png_predict_decode($decoded, $rowLen);
        }
        return $decoded;
    }
    return $raw;
}

function pm_parse_objects(string $data): array
{
    $objects = [];
    if (!preg_match_all('/(\d+)\s+\d+\s+obj\b(.*?)\bendobj/s', $data, $matches, PREG_SET_ORDER)) {
        return $objects;
    }
    foreach ($matches as $m) {
        $num = (int)$m[1];
        $body = $m[2];
        $sp = strpos($body, 'stream');
        if ($sp !== false) {
            $dict = substr($body, 0, $sp);
            $ep = strpos($body, 'endstream', $sp);
            $streamPart = $ep === false
                ? substr($body, $sp)
                : substr($body, $sp, $ep - $sp + strlen('endstream'));
        } else {
            $dict = $body;
            $streamPart = '';
        }
        $objects[$num] = ['dict' => $dict, 'stream' => $streamPart];
    }

    // Modern PDFs keep many small objects inside compressed /ObjStm streams.
    $objStms = [];
    foreach ($objects as $num => $o) {
        if (preg_match('/\/Type\s*\/ObjStm\b/', $o['dict'])) $objStms[] = $num;
    }
    foreach ($objStms as $num) {
        $o = $objects[$num];
        $decoded = pm_decode_stream($o['dict'], $o['stream']);
        if ($decoded === null || $decoded === '') continue;
        $count = preg_match('/\/N\s+(\d+)/', $o['dict'], $nm) ? (int)$nm[1] : 0;
        $first = preg_match('/\/First\s+(\d+)/', $o['dict'], $fm) ? (int)$fm[1] : 0;
        if (!$count || !$first || $first > strlen($decoded)) continue;

        $header = substr($decoded, 0, $first);
        preg_match_all('/(\d+)\s+(\d+)/', $header, $pairs);
        $entries = [];
        for ($i = 0; $i < $count && $i < count($pairs[1]); $i++) {
            $entries[] = [(int)$pairs[1][$i], (int)$pairs[2][$i]];
        }
        for ($i = 0; $i < count($entries); $i++) {
            [$onum, $off] = $entries[$i];
            $start = $first + $off;
            $len = ($i + 1 < count($entries))
                ? $entries[$i + 1][1] - $off
                : strlen($decoded) - $start;
            if ($start < $first || $len <= 0 || isset($objects[$onum])) continue;
            $body = substr($decoded, $start, $len);
            if (trim($body) === '') continue;
            $objects[$onum] = ['dict' => $body, 'stream' => ''];
        }
    }

    ksort($objects);
    return $objects;
}

function pm_page_order(array $objects): array
{
    $root = null;
    foreach ($objects as $num => $o) {
        if (preg_match('/\/Type\s*\/Catalog\b/', $o['dict'])) {
            $pagesRef = pm_value_after($o['dict'], '/Pages');
            if ($pagesRef && preg_match('/(\d+)\s+0\s+R/', $pagesRef, $m)) {
                $root = (int)$m[1];
                break;
            }
        }
    }

    $pages = [];
    $walk = function (int $num) use (&$walk, &$pages, $objects): void {
        if (!isset($objects[$num])) return;
        $dict = $objects[$num]['dict'];
        if (preg_match('/\/Type\s*\/Page\b(?!s)/', $dict)) {
            $pages[] = $num;
            return;
        }
        $kids = pm_value_after($dict, '/Kids');
        if ($kids && preg_match_all('/(\d+)\s+0\s+R/', $kids, $m)) {
            foreach ($m[1] as $kid) $walk((int)$kid);
        }
    };

    if ($root !== null) $walk($root);

    if (!$pages) {
        foreach ($objects as $num => $o) {
            if (preg_match('/\/Type\s*\/Page\b(?!s)/', $o['dict'])) $pages[] = $num;
        }
    }
    return $pages;
}

function pm_mat_mul(array $a, array $b): array
{
    return [
        $a[0] * $b[0] + $a[2] * $b[1],
        $a[1] * $b[0] + $a[3] * $b[1],
        $a[0] * $b[2] + $a[2] * $b[3],
        $a[1] * $b[2] + $a[3] * $b[3],
        $a[0] * $b[4] + $a[2] * $b[5] + $a[4],
        $a[1] * $b[4] + $a[3] * $b[5] + $a[5],
    ];
}

function pm_page_matrix(float $x1, float $y1, float $x2, float $y2, int $rotate): array
{
    $sw = max(1.0, $x2 - $x1);
    $sh = max(1.0, $y2 - $y1);
    $t = [1.0, 0.0, 0.0, 1.0, -$x1, -$y1];

    switch (($rotate % 360 + 360) % 360) {
        case 90:
            $r = [0.0, -1.0, 1.0, 0.0, 0.0, 0.0];
            $minX = 0.0; $minY = -$sw; $w = $sh; $h = $sw;
            break;
        case 180:
            $r = [-1.0, 0.0, 0.0, -1.0, 0.0, 0.0];
            $minX = -$sw; $minY = -$sh; $w = $sw; $h = $sh;
            break;
        case 270:
            $r = [0.0, 1.0, -1.0, 0.0, 0.0, 0.0];
            $minX = -$sh; $minY = 0.0; $w = $sh; $h = $sw;
            break;
        default:
            $r = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
            $minX = 0.0; $minY = 0.0; $w = $sw; $h = $sh;
    }

    $availW = A4_W - 2 * PDF_MARGIN;
    $availH = A4_H - 2 * PDF_MARGIN;
    $scale = min($availW / $w, $availH / $h);
    $tx = PDF_MARGIN + ($availW - $scale * $w) / 2 - $scale * $minX;
    $ty = PDF_MARGIN + ($availH - $scale * $h) / 2 - $scale * $minY;
    $s = [$scale, 0.0, 0.0, $scale, $tx, $ty];

    return pm_mat_mul($s, pm_mat_mul($r, $t));
}

function pm_box_numbers(?string $value): ?array
{
    if (!$value || !preg_match_all('/-?\d+(?:\.\d+)?/', $value, $m)) return null;
    $v = array_map('floatval', $m[0]);
    if (count($v) < 4) return null;
    return [$v[0], $v[1], $v[2], $v[3]];
}

/**
 * Merge PDF files into one A4 PDF.
 * @param array $files list of local file paths
 * @return array{pdf:string,pages:int}
 */
function pm_write_pdf(array $objects): string
{
    ksort($objects);
    $pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    $offsets = [];
    foreach ($objects as $id => $body) {
        $offsets[$id] = strlen($pdf);
        $pdf .= $id . " 0 obj\n" . $body . "\nendobj\n";
    }

    $maxId = max(array_keys($objects));
    $xrefPos = strlen($pdf);
    $pdf .= 'xref' . "\n0 " . ($maxId + 1) . "\n0000000000 65535 f \n";
    for ($i = 1; $i <= $maxId; $i++) {
        $pdf .= isset($offsets[$i])
            ? sprintf("%010d 00000 n \n", $offsets[$i])
            : "0000000000 65535 f \n";
    }
    $pdf .= 'trailer' . "\n<< /Size " . ($maxId + 1) . " /Root 1 0 R >>\nstartxref\n" . $xrefPos . "\n%%EOF\n";
    return $pdf;
}

function pm_merge(array $files): array
{
    $sources = [];
    $nextId = 3;

    foreach ($files as $file) {
        $data = @file_get_contents($file);
        if ($data === false || strpos(substr($data, 0, 1024), '%PDF') === false) {
            throw new RuntimeException("PDF nahi pada gaya: " . basename($file));
        }
        $objects = pm_parse_objects($data);
        if (!$objects) throw new RuntimeException("PDF parse nahi hua: " . basename($file));

        $map = [];
        foreach ($objects as $num => $_) $map[$num] = $nextId++;

        $sources[] = [
            'objects' => $objects,
            'map' => $map,
            'pages' => pm_page_order($objects),
        ];
    }

    $flatPages = [];
    foreach ($sources as $si => $src) {
        foreach ($src['pages'] as $pnum) {
            $flatPages[] = ['src' => $si, 'num' => $pnum];
        }
    }
    $pageCount = count($flatPages);
    if (!$pageCount) throw new RuntimeException('Koi page nahi mila');

    $pageIds = [];
    for ($i = 0; $i < $pageCount; $i++) $pageIds[] = $nextId++;

    $outObjects = [];
    $outObjects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    $kids = implode(' ', array_map(function ($id) { return $id . ' 0 R'; }, $pageIds));
    $outObjects[2] = '<< /Type /Pages /Kids [' . $kids . '] /Count ' . $pageCount . ' >>';

    // Copy every source object with renumbered references.
    foreach ($sources as $src) {
        foreach ($src['objects'] as $num => $o) {
            $newId = $src['map'][$num];
            $dict = pm_rewrite_refs($o['dict'], $src['map']);
            $outObjects[$newId] = $o['stream'] !== ''
                ? $dict . "\n" . $o['stream']
                : $dict;
        }
    }

    // Fresh A4 page objects and transform streams.
    $transformObjects = [];
    foreach ($flatPages as $i => $ref) {
        $src = $sources[$ref['src']];
        $obj = $src['objects'][$ref['num']];
        $rawDict = $obj['dict'];

        // Resources / MediaBox / Rotate can be inherited from the page tree.
        $resourcesRaw = pm_value_after($rawDict, '/Resources')
            ?? pm_inherited($src['objects'], $ref['num'], '/Resources');
        if (!$resourcesRaw) $resourcesRaw = '<< >>';
        if (preg_match('/^(\d+)\s+0\s+R$/', trim($resourcesRaw), $rm)) {
            $resources = isset($src['map'][(int)$rm[1]])
                ? $src['map'][(int)$rm[1]] . ' 0 R'
                : '<< >>';
        } else {
            $resources = pm_rewrite_refs($resourcesRaw, $src['map']);
        }

        $contentsValue = pm_value_after($rawDict, '/Contents');
        $contentRefs = [];
        if ($contentsValue && preg_match_all('/(\d+)\s+0\s+R/', $contentsValue, $cm)) {
            foreach ($cm[1] as $cn) {
                if (isset($src['map'][(int)$cn])) {
                    $contentRefs[] = $src['map'][(int)$cn] . ' 0 R';
                }
            }
        }

        $box = pm_box_numbers(pm_value_after($rawDict, '/CropBox')
            ?? pm_inherited($src['objects'], $ref['num'], '/CropBox'));
        if (!$box) {
            $box = pm_box_numbers(pm_value_after($rawDict, '/MediaBox')
                ?? pm_inherited($src['objects'], $ref['num'], '/MediaBox'));
        }
        if (!$box) $box = [0.0, 0.0, A4_W, A4_H];

        $rotateValue = pm_value_after($rawDict, '/Rotate')
            ?? pm_inherited($src['objects'], $ref['num'], '/Rotate');
        $rotate = 0;
        if ($rotateValue && preg_match('/-?\d+/', $rotateValue, $rm)) $rotate = (int)$rm[0];

        $matrix = pm_page_matrix($box[0], $box[1], $box[2], $box[3], $rotate);
        $preId = $nextId++;
        $postId = $nextId++;
        $pre = sprintf("q %.6f %.6f %.6f %.6f %.6f %.6f cm\n", ...$matrix);
        $post = "Q\n";

        $transformObjects[$preId] = '<< /Length ' . strlen($pre) . " >>\nstream\n" . $pre . 'endstream';
        $transformObjects[$postId] = '<< /Length ' . strlen($post) . " >>\nstream\n" . $post . 'endstream';

        $allContents = $contentRefs;
        array_unshift($allContents, $preId . ' 0 R');
        $allContents[] = $postId . ' 0 R';

        $outObjects[$pageIds[$i]] =
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' . A4_W . ' ' . A4_H . '] '
            . '/Resources ' . $resources . ' /Contents [' . implode(' ', $allContents) . '] >>';
    }

    foreach ($transformObjects as $id => $body) $outObjects[$id] = $body;

    return ['pdf' => pm_write_pdf($outObjects), 'pages' => $pageCount];
}
