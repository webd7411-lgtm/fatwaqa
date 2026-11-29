<?php
/**
 * CLI test: 3 real fatwa PDFs download karein, pure PHP se A4 merge karein,
 * waqt aur size report karein. cPanel par iski zarurat nahi — ye sirf test hai.
 */

require __DIR__ . '/lib/pdfmerge.php';

$defaults = [
    'https://data2.dawateislami.net/download/special/static/pdf/fatwa/fqa-15043-isal-e-sawab-ka-tarika.pdf',
    'https://data2.dawateislami.net/download/special/static/pdf/fatawa/w-15210-dil-ke-murda-na-hone-wali-hadees-ki-sharah.pdf',
    'https://data2.dawateislami.net/download/special/static/pdf/fatwa/wh-15174-teeja-satwan-chaliswan-sharai-haisiyat.pdf',
];
$urls = array_slice($argv, 1) ?: $defaults;

$tmp = sys_get_temp_dir() . '/fatwaqa-php-test-' . getmypid();
@mkdir($tmp, 0777, true);

function fetch_to(string $url, string $dest): int
{
    $fp = fopen($dest, 'wb');
    if (!$fp) throw new RuntimeException("File nahi khul saka: $dest");
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_FILE => $fp,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_CONNECTTIMEOUT => 20,
        CURLOPT_TIMEOUT => 120,
        CURLOPT_USERAGENT => 'Mozilla/5.0 (Linux; Android 13) FatwaQA-PHP-Test/1.0',
        CURLOPT_HTTPHEADER => ['Accept-Language: ur,en;q=0.8'],
        CURLOPT_FAILONERROR => true,
    ]);
    $ok = curl_exec($ch);
    $err = curl_error($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    fclose($fp);
    if (!$ok) throw new RuntimeException("Download fail ($code): $err");
    return $code;
}

$files = [];
$t0 = microtime(true);

foreach ($urls as $i => $url) {
    $file = $tmp . '/src-' . $i . '.pdf';
    $code = fetch_to($url, $file);
    $bytes = filesize($file);
    printf("[%d] HTTP %d  %s  %.1f KB\n", $i + 1, $code, basename($url), $bytes / 1024);
    $files[] = $file;
}

$tDownload = microtime(true) - $t0;
$t1 = microtime(true);
$result = pm_merge($files);
$tMerge = microtime(true) - $t1;

$out = $tmp . '/merged-a4.pdf';
file_put_contents($out, $result['pdf']);

printf("download: %.2fs\n", $tDownload);
printf("merge:    %.2fs\n", $tMerge);
printf("pages:    %d\n", $result['pages']);
printf("size:     %.1f KB\n", filesize($out) / 1024);
printf("output:   %s\n", $out);

// MediaBox check (pure PHP).
$data = file_get_contents($out);
preg_match_all('/\/MediaBox\s*\[([^\]]*)\]/', $data, $mb);
printf("mediabox: %s (%d entries)\n", trim($mb[1][0] ?? 'MISSING'), count($mb[1]));

echo "qpdf check:\n";
passthru('qpdf --check ' . escapeshellarg($out) . ' 2>&1', $rc);
printf("qpdf rc: %d\n", $rc);
