<?php
/** fatwaqa.com URL helpers + detail page parser (Node lib/site.js ka PHP port). */

function fq_normalize_url(string $value): string
{
    $value = trim($value);
    if ($value === '') return '';
    if (!preg_match('#^https?://#i', $value)) $value = 'https://' . $value;
    $parts = parse_url($value);
    if (!$parts || empty($parts['host'])) return '';
    $host = strtolower($parts['host']);
    $path = isset($parts['path']) ? preg_replace('#/+#', '/', $parts['path']) : '/';
    $path = rtrim($path, '/') ?: '/';
    return 'https://' . $host . $path;
}

function fq_is_fatwa_url(string $url): bool
{
    $parts = parse_url($url);
    if (!$parts || empty($parts['host'])) return false;
    $host = strtolower($parts['host']);
    if ($host !== 'fatwaqa.com' && $host !== 'www.fatwaqa.com') return false;
    return (bool)preg_match('#^/(?:ur/)?fatawa/.+#i', $parts['path'] ?? '');
}

function fq_category_from_url(string $url): string
{
    $parts = parse_url($url);
    $segments = array_values(array_filter(explode('/', $parts['path'] ?? ''), 'strlen'));
    foreach ($segments as $i => $seg) {
        if (strtolower($seg) === 'fatawa' && isset($segments[$i + 1])) {
            return rawurldecode($segments[$i + 1]);
        }
    }
    return 'mutafariq';
}

function fq_decode_entities(string $s): string
{
    return html_entity_decode($s, ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

function fq_parse_detail(string $html): array
{
    $title = '';
    if (preg_match('#<meta\s+property=["\']og:title["\']\s+content=["\']([^"\']*)["\']#i', $html, $m)) {
        $title = trim(fq_decode_entities($m[1]));
    }
    if ($title === '' && preg_match('#<h1[^>]*page_heading[^>]*>(.*?)</h1>#is', $html, $m)) {
        $title = trim(strip_tags(fq_decode_entities($m[1])));
    }
    if ($title === '' && preg_match('#<title>(.*?)</title>#is', $html, $m)) {
        $title = trim(strip_tags(fq_decode_entities($m[1])));
    }

    $downloads = [];
    if (preg_match_all('#<a\b[^>]*href=["\']([^"\']+)["\'][^>]*>#i', $html, $links)) {
        foreach ($links[1] as $href) {
            $url = fq_decode_entities($href);
            $url = str_replace('&amp;', '&', $url);
            if (!preg_match('#^https?://#i', $url)) continue;
            if (preg_match('#\.(pdf|jpe?g|png)(\?|$)#i', $url) ||
                (stripos($url, '/download/') !== false && stripos($url, 'dawateislami.net') !== false)) {
                if (!in_array($url, $downloads, true)) $downloads[] = $url;
            }
        }
    }

    usort($downloads, function ($a, $b) {
        $ap = preg_match('#\.pdf(\?|$)#i', $a) ? 0 : 1;
        $bp = preg_match('#\.pdf(\?|$)#i', $b) ? 0 : 1;
        return $ap <=> $bp;
    });

    return ['title' => $title, 'downloads' => $downloads];
}
