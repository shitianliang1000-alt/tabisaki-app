<?php
// 手元の PHP（php -S）で、.htaccess と同じ道をつけます（./tabisaki serve php）。
// InfinityFree などの Apache では使いません（.htaccess が受け持ちます）。
$p = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if (preg_match('#^/app/?$#', $p) || in_array($p, ['/index.html', '/app.php'], true)) { $q = parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_QUERY); header('Location: /trip' . ($q ? '?' . $q : ''), true, 301); return true; }
if (preg_match('#^/landing/?$#', $p) || $p === '/landing.php') { header('Location: /', true, 301); return true; }
if ($p === '/tour' || $p === '/tour/') { header('Location: /', true, 301); return true; }
if (preg_match('#^/(ssh|mobile|api|trip)/?$#', $p, $m)) { header('Content-Type: text/html; charset=utf-8'); readfile(__DIR__ . '/../.php-site/' . $m[1] . '.html'); return true; }
if ($p === '/about' || $p === '/about/') { header('Location: /', true, 301); return true; }
if (str_starts_with($p, '/inc/') || $p === '/inc') { http_response_code(403); return true; }
// 無いファイルは、.htaccess の ErrorDocument と同じく 404.html を出します。
$file = __DIR__ . '/../.php-site' . rawurldecode($p);
if ($p !== '/' && !is_file($file) && !is_dir($file) && is_file(__DIR__ . '/../.php-site/404.html')) {
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/../.php-site/404.html');
    return true;
}
return false;
