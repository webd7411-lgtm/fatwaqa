<?php
/** cURL helpers — cPanel par allow_url_fopen band ho to bhi chalte hain. */

/** IPv4 force + thoda retry: hosting servers par IPv6 / temporary refuse se bachata hai. */
function fq_curl_ipv4(array &$options): void
{
    if (defined('CURL_IPRESOLVE_V4')) {
        $options[CURLOPT_IPRESOLVE] = CURL_IPRESOLVE_V4;
    }
}

function fq_fetch_text(string $url, int $timeout = 30): string
{
    $code = 0;
    $err = '';

    for ($attempt = 1; $attempt <= 2; $attempt++) {
        $options = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_FRESH_CONNECT => true,
            CURLOPT_CONNECTTIMEOUT => 15,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_USERAGENT => 'Mozilla/5.0 (Linux; Android 13) FatwaQA/2.0',
            CURLOPT_HTTPHEADER => [
                'Accept-Language: ur,en;q=0.8',
                'Referer: https://fatwaqa.com/',
            ],
            CURLOPT_SSL_VERIFYPEER => true,
        ];
        fq_curl_ipv4($options);

        $ch = curl_init($url);
        curl_setopt_array($ch, $options);
        $body = curl_exec($ch);
        $err = curl_error($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($body !== false && $code >= 200 && $code < 300) return $body;
        if ($attempt < 2) usleep(1000000); // 1 second
    }

    throw new RuntimeException("Page nahi mila (HTTP $code)" . ($err ? ": $err" : ''));
}

function fq_download_file(string $url, string $dest): int
{
    $code = 0;
    $err = '';
    $size = 0;
    $delays = [0, 1000000, 3000000]; // pehle 1s, phir 3s

    for ($attempt = 1; $attempt <= 3; $attempt++) {
        $fp = @fopen($dest, 'wb');
        if (!$fp) throw new RuntimeException("Temporary file nahi ban saka");

        $options = [
            CURLOPT_FILE => $fp,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_FRESH_CONNECT => true,
            CURLOPT_CONNECTTIMEOUT => 15,
            CURLOPT_TIMEOUT => 180,
            CURLOPT_USERAGENT => 'Mozilla/5.0 (Linux; Android 13) FatwaQA/2.0',
            CURLOPT_HTTPHEADER => [
                'Accept-Language: ur,en;q=0.8',
                'Referer: https://fatwaqa.com/',
            ],
            CURLOPT_SSL_VERIFYPEER => true,
        ];
        fq_curl_ipv4($options);

        $ch = curl_init($url);
        curl_setopt_array($ch, $options);
        $ok = curl_exec($ch);
        $err = curl_error($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $size = (int)curl_getinfo($ch, CURLINFO_SIZE_DOWNLOAD);
        curl_close($ch);
        fclose($fp);

        if ($ok && $code >= 200 && $code < 300) return $size;

        @unlink($dest);
        if ($attempt < 3) usleep($delays[$attempt] ?? 1000000);
    }

    throw new RuntimeException("Download fail (HTTP $code)" . ($err ? ": $err" : ''));
}
