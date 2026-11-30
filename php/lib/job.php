<?php
/** PHP job engine: chote batches + auto-resume (no exec/cron). */

require_once __DIR__ . '/pdfmerge.php';
require_once __DIR__ . '/site.php';
require_once __DIR__ . '/http.php';

define('FQ_TTL_HOURS', 24);
define('FQ_ITEM_DELAY_US', 2000000);  // har fatwe ke beech 2s
define('FQ_BATCH_SIZE', 10);          // har batch me 10 fatwe
define('FQ_BATCH_COOLDOWN', 180);     // batch ke baad 3 minute
define('FQ_BLOCK_COOLDOWN', 1800);    // connection refuse par 30 minute
define('FQ_RETRY_COOLDOWN', 60);      // pehli refusal ke baad 1 minute

function fq_ensure_dirs(string $root): void
{
    foreach (['data', 'data/jobs', 'data/output', 'data/tmp'] as $dir) {
        $path = $root . '/' . $dir;
        if (!is_dir($path)) @mkdir($path, 0777, true);
    }
}

/** Adhoora/corrupt PDF pakadne ke liye: header + tail dono check. */
function fq_pdf_is_valid(string $file): bool
{
    if (!is_file($file)) return false;
    $size = filesize($file);
    if ($size === false || $size < 64) return false;

    $fp = @fopen($file, 'rb');
    if (!$fp) return false;

    $head = fread($fp, 5);
    $tailOffset = $size > 4096 ? $size - 4096 : 0;
    fseek($fp, $tailOffset);
    $tail = fread($fp, $size - $tailOffset);
    fclose($fp);

    return strpos($head, '%PDF') === 0 && strpos($tail, '%%EOF') !== false;
}

function fq_sanitize(string $name, string $fallback = 'fatawa'): string
{
    $name = preg_replace('#[\\/:*?"<>|\n\r\t]+#', '-', $name);
    $name = preg_replace('#\s+#', ' ', $name);
    $name = trim($name, " .-\t\n\r\0\x0B");
    $name = mb_substr($name, 0, 100);
    return $name !== '' ? $name : $fallback;
}

function fq_job_path(string $root, string $id): string
{
    // id sirf hex hai — path traversal mumkin nahi
    return $root . '/data/jobs/' . preg_replace('/[^a-zA-Z0-9_-]/', '', $id) . '.json';
}

function fq_job_save(string $root, array &$job): void
{
    $job['updatedAt'] = gmdate('c');
    fq_ensure_dirs($root);
    $path = fq_job_path($root, $job['id']);
    $tmp = $path . '.tmp';
    file_put_contents($tmp, json_encode($job, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    rename($tmp, $path);
}

function fq_job_load(string $root, string $id): ?array
{
    $path = fq_job_path($root, $id);
    if (!is_file($path)) return null;
    $job = json_decode(file_get_contents($path), true);
    return is_array($job) ? $job : null;
}

function fq_public_job(array $job): array
{
    $outputs = [];
    foreach ($job['outputs'] ?? [] as $i => $o) {
        $outputs[] = [
            'index' => $i,
            'name' => $o['name'],
            'pages' => $o['pages'],
            'bytes' => $o['bytes'],
            'items' => $o['items'],
            'category' => $o['category'] ?? null,
            'url' => '/api/jobs/' . $job['id'] . '/download/' . $i,
            'downloaded' => !empty($o['downloaded']) || empty($o['path']) || !is_file($o['path']),
        ];
    }
    return [
        'id' => $job['id'],
        'status' => $job['status'],
        'phase' => $job['phase'],
        'total' => $job['total'],
        'done' => $job['done'],
        'failed' => $job['failed'],
        'skipped' => (int)($job['skipped'] ?? 0),
        'waitingUntil' => (int)max((int)($job['cooldownUntil'] ?? 0), (int)($job['blockedUntil'] ?? 0)),
        'bytes' => $job['bytes'],
        'current' => $job['current'],
        'outputs' => $outputs,
        'errors' => array_slice($job['errors'] ?? [], -20),
        'error' => $job['error'] ?? null,
        'startedAt' => $job['startedAt'],
        'updatedAt' => $job['updatedAt'],
    ];
}

function fq_detail(string $root, string $url): array
{
    fq_ensure_dirs($root);
    $cacheFile = $root . '/data/details.json';
    $cache = [];
    if (is_file($cacheFile)) {
        $cache = json_decode(file_get_contents($cacheFile), true) ?: [];
    }
    if (!empty($cache[$url]['download'])) return $cache[$url];

    $html = fq_fetch_text($url);
    $parsed = fq_parse_detail($html);
    if (!$parsed['downloads']) throw new RuntimeException('is fatwe me download link nahi mila');
    $record = [
        'title' => $parsed['title'],
        'download' => $parsed['downloads'][0],
        'downloads' => $parsed['downloads'],
        'at' => gmdate('c'),
    ];
    $cache[$url] = $record;
    $tmp = $cacheFile . '.tmp';
    file_put_contents($tmp, json_encode($cache, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    @rename($tmp, $cacheFile);
    return $record;
}

function fq_jpeg_info(string $bytes): ?array
{
    $len = strlen($bytes);
    $i = 2;
    while ($i < $len) {
        if ($bytes[$i] !== "\xFF") { $i++; continue; }
        while ($i < $len && $bytes[$i] === "\xFF") $i++;
        if ($i >= $len) break;
        $marker = ord($bytes[$i++]);
        if ($marker === 0x01 || ($marker >= 0xD0 && $marker <= 0xD7)) continue;
        if ($marker === 0xD8 || $marker === 0xD9 || $marker === 0xDA) break;
        if ($i + 2 > $len) break;
        $seglen = unpack('n', substr($bytes, $i, 2))[1];
        if ($seglen < 2) break;
        if (in_array($marker, [0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF], true)) {
            if ($i + 8 > $len) return null;
            $h = unpack('n', substr($bytes, $i + 3, 2))[1];
            $w = unpack('n', substr($bytes, $i + 5, 2))[1];
            $comps = ord($bytes[$i + 7]);
            return [$w, $h, $comps];
        }
        $i += $seglen;
    }
    return null;
}

/** JPG/PNG fatwe ko bhi A4 PDF bana deta hai (GD zaroori nahi). */
function fq_image_pdf(string $file): string
{
    $bytes = file_get_contents($file);
    if ($bytes === false) throw new RuntimeException('Image nahi padhi gayi');

    if (substr($bytes, 0, 2) === "\xFF\xD8") {
        $info = fq_jpeg_info($bytes);
        if (!$info) throw new RuntimeException('JPEG sample ghalat hai');
        [$w, $h, $comps] = $info;
        $jpeg = $bytes;
    } elseif (substr($bytes, 0, 8) === "\x89PNG\r\n\x1a\n") {
        if (!function_exists('imagecreatefrompng')) {
            throw new RuntimeException('PNG ke liye GD extension chahiye (ya PDF version istemal karein)');
        }
        $im = @imagecreatefrompng($file);
        if (!$im) throw new RuntimeException('PNG nahi khul saka');
        if (function_exists('imagepalettetotruecolor')) imagepalettetotruecolor($im);
        imagealphablending($im, false);
        imagesavealpha($im, false);
        ob_start();
        imagejpeg($im, null, 88);
        $jpeg = ob_get_clean();
        imagedestroy($im);
        $info = fq_jpeg_info($jpeg);
        if (!$info) throw new RuntimeException('PNG convert nahi hua');
        [$w, $h, $comps] = $info;
    } else {
        throw new RuntimeException('Sirf PDF/JPG/PNG support hain');
    }

    $colorSpace = $comps === 1 ? '/DeviceGray' : ($comps === 4 ? '/DeviceCMYK' : '/DeviceRGB');
    $margin = PDF_MARGIN;
    $scale = min((A4_W - 2 * $margin) / $w, (A4_H - 2 * $margin) / $h);
    $tx = $margin + ((A4_W - 2 * $margin) - $scale * $w) / 2;
    $ty = $margin + ((A4_H - 2 * $margin) - $scale * $h) / 2;
    $content = sprintf("q %.4f 0 0 %.4f %.4f %.4f cm /Im0 Do Q\n", $scale, $scale, $tx, $ty);

    $objects = [
        1 => '<< /Type /Catalog /Pages 2 0 R >>',
        2 => '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        3 => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' . A4_W . ' ' . A4_H . '] '
            . '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
        4 => '<< /Type /XObject /Subtype /Image /Width ' . $w . ' /Height ' . $h
            . ' /ColorSpace ' . $colorSpace . ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' . strlen($jpeg)
            . " >>\nstream\n" . $jpeg . "\nendstream",
        5 => '<< /Length ' . strlen($content) . " >>\nstream\n" . $content . 'endstream',
    ];
    return pm_write_pdf($objects);
}

function fq_create_job(string $root, array $urls, string $mode, string $name): array
{
    fq_ensure_dirs($root);
    $id = bin2hex(random_bytes(6));
    $items = [];
    foreach ($urls as $url) {
        $items[] = [
            'url' => $url,
            'title' => '',
            'category' => fq_category_from_url($url),
            'status' => 'pending',
        ];
    }
    $job = [
        'id' => $id,
        'status' => 'running',
        'phase' => 'starting',
        'total' => count($items),
        'done' => 0,
        'failed' => 0,
        'skipped' => 0,
        'connFails' => 0,
        'batchSize' => FQ_BATCH_SIZE,
        'batchDone' => 0,
        'cooldownUntil' => 0,
        'blockedUntil' => 0,
        'bytes' => 0,
        'current' => '',
        'outputs' => [],
        'errors' => [],
        'error' => null,
        'mode' => $mode,
        'name' => $name,
        'items' => $items,
        'startedAt' => gmdate('c'),
        'updatedAt' => gmdate('c'),
    ];
    fq_job_save($root, $job);
    return $job;
}

function fq_finish_job(string $root, array &$job): void
{
    $job['phase'] = 'merging';
    fq_job_save($root, $job);

    $groups = [];
    foreach ($job['items'] as $item) {
        if ($item['status'] !== 'done' || empty($item['file'])) continue;
        $key = $job['mode'] === 'per-category'
            ? ($item['category'] ?: 'mutafariq')
            : fq_sanitize($job['name'], 'fatawa');
        $groups[$key][] = $item;
    }

    $filesToDelete = [];
    foreach ($groups as $key => $items) {
        $files = [];
        $bad = [];
        foreach ($items as $it) {
            $f = (string)($it['file'] ?? '');
            if ($f !== '' && fq_pdf_is_valid($f)) {
                $files[] = $f;
                continue;
            }
            if ($f !== '' && is_file($f)) $filesToDelete[] = $f;
            $bad[] = basename($f !== '' ? $f : (string)($it['url'] ?? 'item'));
        }
        if ($bad) {
            $job['skipped'] = (int)($job['skipped'] ?? 0) + count($bad);
            $job['errors'][] = [
                'group' => $key,
                'error' => 'Kharab/adhoori file(s) skip ki gayi: ' . implode(', ', array_slice($bad, 0, 5)),
            ];
        }
        if (!$files) {
            $job['failed']++;
            continue;
        }
        try {
            $merged = pm_merge($files);
            $base = fq_sanitize((string)$key, 'fatawa');
            $fileName = $base . '.pdf';
            $path = $root . '/data/output/' . $base . '-' . substr($job['id'], -6) . '.pdf';
            file_put_contents($path, $merged['pdf']);
            $job['outputs'][] = [
                'name' => $fileName,
                'path' => $path,
                'pages' => $merged['pages'],
                'bytes' => strlen($merged['pdf']),
                'items' => count($files),
                'category' => $job['mode'] === 'per-category' ? $key : null,
                'downloaded' => false,
            ];
            foreach ($files as $f) $filesToDelete[] = $f;
        } catch (Throwable $e) {
            $job['failed']++;
            $job['errors'][] = ['group' => $key, 'error' => $e->getMessage()];
        }
    }

    foreach ($filesToDelete as $f) @unlink($f);
    $tmpDir = $root . '/data/tmp/' . $job['id'];
    if (is_dir($tmpDir)) @rmdir($tmpDir);

    $job['status'] = $job['outputs'] ? 'done' : 'error';
    $job['phase'] = $job['outputs'] ? 'done' : 'error';
    $job['current'] = '';
    if (!$job['outputs']) $job['error'] = 'Koi PDF tayyar nahi hui';
    fq_job_save($root, $job);
}

/** Chote batches me process karta hai; block ho to apne aap wait kar ke resume. */
function fq_process_advance(string $root, array &$job, int $perCall = 1): void
{
    if ($job['status'] !== 'running') return;
    fq_ensure_dirs($root);
    $now = time();

    // Block ka wait khatam hua? Fresh chance do.
    $blockedUntil = (int)($job['blockedUntil'] ?? 0);
    if ($blockedUntil && $now >= $blockedUntil) {
        $job['blockedUntil'] = 0;
        $job['connFails'] = 0;
        $job['batchDone'] = 0;
    }

    // Abhi block ya cooldown chal raha hai — sirf status update, koi download nahi.
    if ($now < (int)($job['blockedUntil'] ?? 0)) {
        $job['phase'] = 'downloading';
        $job['current'] = 'Host ne IP temporarily block kiya — ' . gmdate('H:i:s', (int)$job['blockedUntil']) . ' UTC par auto-resume';
        fq_job_save($root, $job);
        return;
    }
    if ($now < (int)($job['cooldownUntil'] ?? 0)) {
        $job['phase'] = 'downloading';
        $job['current'] = 'Chhota batch complete — ' . gmdate('H:i:s', (int)$job['cooldownUntil']) . ' UTC par agla batch';
        fq_job_save($root, $job);
        return;
    }
    $job['cooldownUntil'] = 0;
    $job['phase'] = 'downloading';

    $tmpDir = $root . '/data/tmp/' . $job['id'];
    if (!is_dir($tmpDir)) @mkdir($tmpDir, 0777, true);

    $batchSize = max(1, (int)($job['batchSize'] ?? FQ_BATCH_SIZE));
    $processed = 0;
    $count = count($job['items']);
    for ($i = 0; $i < $count && $processed < $perCall; $i++) {
        if (($job['items'][$i]['status'] ?? '') !== 'pending') continue;
        $processed++;
        $item = &$job['items'][$i];
        $job['current'] = $item['title'] ?: $item['url'];
        $counted = true;

        try {
            $detail = fq_detail($root, $item['url']);
            $item['title'] = $detail['title'] ?? '';

            // PDF variant ko preference (image se pehle).
            $downloadUrl = $detail['download'] ?? '';
            foreach ((array)($detail['downloads'] ?? []) as $candidate) {
                $ce = strtolower(pathinfo(parse_url((string)$candidate, PHP_URL_PATH) ?: '', PATHINFO_EXTENSION));
                if ($ce === 'pdf') { $downloadUrl = (string)$candidate; break; }
            }

            $ext = strtolower(pathinfo(parse_url($downloadUrl, PHP_URL_PATH) ?: '', PATHINFO_EXTENSION));
            if (!in_array($ext, ['pdf', 'jpg', 'jpeg', 'png'], true)) $ext = 'pdf';
            $raw = $tmpDir . '/' . str_pad((string)$i, 4, '0', STR_PAD_LEFT) . '.' . $ext;
            $size = fq_download_file($downloadUrl, $raw);

            if ($ext !== 'pdf') {
                $pdf = fq_image_pdf($raw);
                $final = $tmpDir . '/' . str_pad((string)$i, 4, '0', STR_PAD_LEFT) . '.pdf';
                file_put_contents($final, $pdf);
                @unlink($raw);
                if (!fq_pdf_is_valid($final)) {
                    @unlink($final);
                    throw new RuntimeException('Image se bani PDF adhoori hai');
                }
                $item['file'] = $final;
            } else {
                if (!fq_pdf_is_valid($raw)) {
                    @unlink($raw);
                    throw new RuntimeException('Download ki gayi file PDF nahi hai ya adhoori hai');
                }
                $item['file'] = $raw;
            }
            $item['status'] = 'done';
            $item['bytes'] = $size;
            $job['bytes'] += $size;
            $job['connFails'] = 0;
            $job['done']++;
        } catch (Throwable $e) {
            $msg = $e->getMessage();

            // Connection refuse par item pending rakho taake baad me retry ho.
            if (stripos($msg, 'Connection refused') !== false || stripos($msg, 'HTTP 0') !== false) {
                $counted = false;
                $job['connFails'] = (int)($job['connFails'] ?? 0) + 1;
                if ($job['connFails'] >= 2) {
                    foreach (glob($tmpDir . '/*') ?: [] as $f) @unlink($f);
                    @rmdir($tmpDir);
                    $job['blockedUntil'] = $now + FQ_BLOCK_COOLDOWN;
                    $job['cooldownUntil'] = 0;
                    $job['batchDone'] = 0;
                    $job['error'] = null;
                    $job['current'] = 'Host ne IP block kiya — 30 minute baad auto-resume';
                } else {
                    $job['cooldownUntil'] = $now + FQ_RETRY_COOLDOWN;
                    $job['batchDone'] = 0;
                    $job['current'] = 'Connection refused — 1 minute baad dobara koshish';
                }
                unset($item);
                fq_job_save($root, $job);
                return;
            }

            $item['status'] = 'error';
            $job['failed'] = (int)($job['failed'] ?? 0) + 1;
            $job['errors'][] = ['url' => $item['url'], 'error' => $msg];
            $job['connFails'] = 0;
            $job['done']++;
        }
        unset($item);

        if ($counted) {
            $job['batchDone'] = (int)($job['batchDone'] ?? 0) + 1;
            if ($job['batchDone'] >= $batchSize) {
                $job['cooldownUntil'] = $now + FQ_BATCH_COOLDOWN;
                $job['batchDone'] = 0;
                $job['current'] = 'Batch complete — 3 minute baad agla batch';
                fq_job_save($root, $job);
                return;
            }
        }
        fq_job_save($root, $job);
        if ($i + 1 < $count) usleep(FQ_ITEM_DELAY_US);
    }

    $allDone = true;
    foreach ($job['items'] as $item) {
        if ($item['status'] === 'pending') { $allDone = false; break; }
    }
    if ($allDone) fq_finish_job($root, $job);
}

function fq_cleanup_old_outputs(string $root): void
{
    $dir = $root . '/data/output';
    if (!is_dir($dir)) return;
    $ttl = max(1, (int)(getenv('OUTPUT_TTL_HOURS') ?: FQ_TTL_HOURS)) * 3600;
    $now = time();
    foreach (glob($dir . '/*.pdf') ?: [] as $file) {
        if ($now - filemtime($file) > $ttl) @unlink($file);
    }
}
