<?php
/**
 * FatwaQA — cPanel / pure PHP backend.
 * Node.js, Composer, qpdf, exec ya cron ki zarurat nahi.
 *
 * Static UI public/ folder se serve hoti hai; API /api/* isi file se chalata hai.
 */

@set_time_limit(0);
ignore_user_abort(true);
error_reporting(E_ALL & ~E_DEPRECATED & ~E_NOTICE);

$root = getenv('FATWAQA_ROOT');
if (!$root) {
    $candidate = __DIR__ . '/fatwaqa';
    $root = is_dir($candidate) ? $candidate : dirname(__DIR__);
}
$root = rtrim($root, '/');

$libDir = null;
foreach ([__DIR__ . '/fatwaqa/lib', __DIR__ . '/lib', dirname(__DIR__) . '/php/lib'] as $candidate) {
    if (is_dir($candidate)) { $libDir = $candidate; break; }
}
if (!$libDir) {
    http_response_code(500);
    exit('FatwaQA lib folder nahi mila');
}
require_once $libDir . '/job.php';
require_once $libDir . '/site.php';
require_once $libDir . '/http.php';

fq_ensure_dirs($root);

function fq_json($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fq_mime(string $path): string
{
    static $map = [
        '.html' => 'text/html; charset=utf-8',
        '.js' => 'text/javascript; charset=utf-8',
        '.css' => 'text/css; charset=utf-8',
        '.json' => 'application/json; charset=utf-8',
        '.webmanifest' => 'application/manifest+json; charset=utf-8',
        '.txt' => 'text/plain; charset=utf-8',
        '.svg' => 'image/svg+xml',
        '.png' => 'image/png',
        '.ico' => 'image/x-icon',
        '.pdf' => 'application/pdf',
    ];
    return $map[strtolower(pathinfo($path, PATHINFO_EXTENSION))] ?? 'application/octet-stream';
}

function fq_static(string $root, string $path): void
{
    $base = realpath($root . '/public');
    $file = realpath($root . '/public/' . ltrim($path, '/'));
    if (!$base || !$file || strpos($file, $base . DIRECTORY_SEPARATOR) !== 0 || !is_file($file)) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Not found';
        exit;
    }
    header('Content-Type: ' . fq_mime($file));
    header('Content-Length: ' . filesize($file));
    header('Cache-Control: no-cache');
    if (basename($file) === 'sw.js') header('Service-Worker-Allowed: /');
    readfile($file);
    exit;
}

function fq_free_bytes(string $dir)
{
    $free = @disk_free_space($dir);
    return $free === false ? null : (int)$free;
}

$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');
// mod_rewrite na ho to /index.php/api/status bhi chal jaye
if (strpos($path, '/index.php/') === 0) $path = substr($path, strlen('/index.php')) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    if ($path === '/' || $path === '/index.php') {
        fq_static($root, 'index.html');
    }

    if (strpos($path, '/api/') !== 0) {
        fq_static($root, $path);
    }

    if ($path === '/api/status' && $method === 'GET') {
        fq_cleanup_old_outputs($root);
        $catalogFile = $root . '/data/catalog.json';
        $catalog = null;
        if (is_file($catalogFile)) {
            $data = json_decode(file_get_contents($catalogFile), true);
            if (is_array($data)) {
                $catalog = [
                    'builtAt' => $data['builtAt'] ?? null,
                    'total' => $data['total'] ?? count($data['fatwas'] ?? []),
                    'categories' => count($data['categories'] ?? []),
                ];
            }
        }
        fq_json([
            'ok' => true,
            'catalog' => $catalog,
            'freeBytes' => fq_free_bytes($root . '/data/output'),
        ]);
    }

    if ($path === '/api/catalog' && $method === 'GET') {
        $catalogFile = $root . '/data/catalog.json';
        if (!is_file($catalogFile)) {
            fq_json(['ok' => false, 'error' => 'Catalog nahi mila'], 404);
        }
        http_response_code(200);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('Content-Length: ' . filesize($catalogFile));
        readfile($catalogFile);
        exit;
    }

    if ($path === '/api/fatwa' && $method === 'GET') {
        $url = fq_normalize_url($_GET['url'] ?? '');
        if (!fq_is_fatwa_url($url)) fq_json(['ok' => false, 'error' => 'Ghalat fatwa URL'], 400);
        $detail = fq_detail($root, $url);
        fq_json([
            'ok' => true,
            'url' => $url,
            'title' => $detail['title'] ?? '',
            'download' => $detail['download'] ?? '',
            'category' => fq_category_from_url($url),
        ]);
    }

    if ($path === '/api/jobs' && $method === 'POST') {
        $len = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
        if ($len > 16 * 1024 * 1024) fq_json(['ok' => false, 'error' => 'Request bohat bara hai'], 400);
        $body = json_decode(file_get_contents('php://input'), true);
        if (!is_array($body)) $body = [];
        $urls = [];
        foreach ((array)($body['urls'] ?? []) as $u) {
            $n = fq_normalize_url((string)$u);
            if ($n !== '') $urls[] = $n;
        }
        $urls = array_values(array_unique($urls));
        if (!$urls) fq_json(['ok' => false, 'error' => 'Koi fatwa select nahi hua'], 400);
        if (count($urls) > 500) fq_json(['ok' => false, 'error' => 'Ek baar me 500 se kam fatwe chuno'], 400);
        foreach ($urls as $u) {
            if (!fq_is_fatwa_url($u)) fq_json(['ok' => false, 'error' => "Ghalat URL: $u"], 400);
        }

        $mode = ($body['mode'] ?? '') === 'per-category' ? 'per-category' : 'single';
        $name = trim((string)($body['name'] ?? 'fatawa')) ?: 'fatawa';
        $job = fq_create_job($root, $urls, $mode, $name);
        fq_process_advance($root, $job, 2);
        fq_json(['ok' => true, 'job' => fq_public_job($job)]);
    }

    if ($path === '/api/pending' && $method === 'GET') {
        fq_cleanup_old_outputs($root);
        $items = [];
        $ttl = max(1, (int)(getenv('OUTPUT_TTL_HOURS') ?: FQ_TTL_HOURS)) * 3600;
        $now = time();
        foreach (glob($root . '/data/jobs/*.json') ?: [] as $file) {
            $job = json_decode(file_get_contents($file), true);
            if (!is_array($job)) continue;
            foreach ($job['outputs'] ?? [] as $i => $o) {
                if (!empty($o['downloaded']) || empty($o['path']) || !is_file($o['path'])) continue;
                $mtime = filemtime($o['path']);
                $items[] = [
                    'jobId' => $job['id'],
                    'index' => $i,
                    'name' => $o['name'],
                    'pages' => $o['pages'],
                    'bytes' => $o['bytes'],
                    'items' => $o['items'],
                    'category' => $o['category'] ?? null,
                    'url' => '/api/jobs/' . $job['id'] . '/download/' . $i,
                    'expiresAt' => gmdate('c', $mtime + $ttl),
                    'remainingMs' => max(0, ($mtime + $ttl - $now) * 1000),
                ];
            }
        }
        fq_json(['ok' => true, 'items' => $items]);
    }

    if (preg_match('#^/api/jobs/([a-zA-Z0-9_-]+)$#', $path, $m) && $method === 'GET') {
        $job = fq_job_load($root, $m[1]);
        if (!$job) fq_json(['ok' => false, 'error' => 'Job nahi mila'], 404);
        fq_process_advance($root, $job, 2);
        fq_json(['ok' => true, 'job' => fq_public_job($job)]);
    }

    if (preg_match('#^/api/jobs/([a-zA-Z0-9_-]+)/download/(\d+)$#', $path, $m) && $method === 'GET') {
        $job = fq_job_load($root, $m[1]);
        $index = (int)$m[2];
        $output = $job['outputs'][$index] ?? null;
        if (!$output || empty($output['path']) || !is_file($output['path'])) {
            http_response_code(410);
            header('Content-Type: text/html; charset=utf-8');
            echo '<!doctype html><html lang="ur" dir="rtl"><meta charset="utf-8">'
                . '<title>فائل دستیاب نہیں</title><body style="font-family:sans-serif;padding:2rem">'
                . 'یہ فائل ڈاؤن لوڈ ہو چکی ہے یا مدت ختم ہو گئی۔ براہِ کرم دوبارہ PDF بنائیں۔</body></html>';
            exit;
        }

        $file = $output['path'];
        $name = $output['name'];
        @ob_end_clean();
        header('Content-Type: application/pdf');
        header('Content-Length: ' . filesize($file));
        header('Content-Disposition: attachment; filename="fatwaqa.pdf"; filename*=UTF-8\'\'' . rawurlencode($name));
        header('Cache-Control: no-store');
        header('X-Accel-Buffering: no');
        readfile($file);
        clearstatcache(true, $file);
        if (!connection_aborted()) {
            @unlink($file);
            $job['outputs'][$index]['downloaded'] = true;
            fq_job_save($root, $job);
        }
        exit;
    }

    fq_json(['ok' => false, 'error' => 'Not found'], 404);
} catch (Throwable $e) {
    fq_json(['ok' => false, 'error' => $e->getMessage()], 500);
}
