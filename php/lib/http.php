<?php
/** cURL helpers — cPanel par allow_url_fopen band ho to bhi chalte hain. */

function fq_fetch_text(string $url, int $timeout = 30): string
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_USERAGENT => 'Mozilla/5.0 (Linux; Android 13) FatwaQA/2.0',
        CURLOPT_HTTPHEADER => ['Accept-Language: ur,en;q=0.8'],
        CURLOPT_SSL_VERIFYPEER => true,
    ]);
    $body = curl_exec($ch);
    $err = curl_error($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    if ($body === false || $code < 200 || $code >= 300) {
        throw new RuntimeException("Page nahi mila (HTTP $code)" . ($err ? ": $err" : ''));
    }
    return $body;
}

function fq_download_file(string $url, string $dest): int
{
    $fp = @fopen($dest, 'wb');
    if (!$fp) throw new RuntimeException("Temporary file nahi ban saka");
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_FILE => $fp,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_TIMEOUT => 180,
        CURLOPT_USERAGENT => 'Mozilla/5.0 (Linux; Android 13) FatwaQA/2.0',
        CURLOPT_HTTPHEADER => ['Accept-Language: ur,en;q=0.8'],
    ]);
    $ok = curl_exec($ch);
    $err = curl_error($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $size = (int)curl_getinfo($ch, CURLINFO_SIZE_DOWNLOAD);
    fclose($fp);
    if (!$ok || $code < 200 || $code >= 300) {
        @unlink($dest);
        throw new RuntimeException("Download fail (HTTP $code)" . ($err ? ": $err" : ''));
    }
    return $size;
}
