<?php
/**
 * law_proxy.php — Server-side proxy for zakon.rada.gov.ua
 * Upload this file next to index.html on your server.
 * The browser calls: law_proxy.php?url=https://zakon.rada.gov.ua/...
 * This script fetches the page server-side (no CORS restrictions) and returns the HTML.
 */

// Allow the same-origin page to call this script
header('Access-Control-Allow-Origin: *');
header('X-Content-Type-Options: nosniff');

// --- Validate input ---
$url = isset($_GET['url']) ? trim($_GET['url']) : '';

if (!$url) {
    http_response_code(400);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'Missing url parameter']);
    exit;
}

// Security: only http(s) URLs on rada.gov.ua itself
$parsed = parse_url($url);
$scheme = strtolower($parsed['scheme'] ?? '');
$host   = strtolower($parsed['host'] ?? '');
$allowedHost = ($host === 'rada.gov.ua' || str_ends_with($host, '.rada.gov.ua'));

if (($scheme !== 'http' && $scheme !== 'https') || !$allowedHost) {
    http_response_code(403);
    header('Content-Type: application/json');
    echo json_encode(['error' => 'Only http(s) URLs on rada.gov.ua are allowed']);
    exit;
}

// --- Fetch the page ---
$context = stream_context_create([
    'http' => [
        'method'          => 'GET',
        'header'          =>
            "Accept: text/html,application/xhtml+xml,application/xml,image/avif,image/webp,image/png,image/*,*/*;q=0.8\r\n" .
            "Accept-Language: uk-UA,uk;q=0.9,en;q=0.5\r\n" .
            "Accept-Encoding: identity\r\n" .
            "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) " .
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36\r\n" .
            "Cache-Control: no-cache\r\n",
        'timeout'         => 30,
        'follow_location' => true,
        'max_redirects'   => 5,
        'ignore_errors'   => true,
    ],
    'ssl' => [
        'verify_peer'      => true,
        'verify_peer_name' => true,
    ],
]);

$html = @file_get_contents($url, false, $context);

if ($html === false) {
    http_response_code(502);
    header('Content-Type: application/json');
    $last = error_get_last();
    $message = (is_array($last) && isset($last['message'])) ? $last['message'] : 'unknown';
    echo json_encode(['error' => 'Failed to fetch URL: ' . $message]);
    exit;
}

// Check HTTP response code from $http_response_header
$statusCode = 200;
if (!empty($http_response_header)) {
    preg_match('/HTTP\/\d\.\d\s+(\d+)/', $http_response_header[0], $m);
    $statusCode = intval($m[1] ?? 200);
}

if ($statusCode >= 400) {
    http_response_code($statusCode);
    header('Content-Type: application/json');
    echo json_encode(['error' => "Remote server returned HTTP $statusCode"]);
    exit;
}

// Keep the remote content type so images stay binary and HTML stays HTML.
$contentType = 'text/html; charset=utf-8';
if (!empty($http_response_header)) {
    foreach ($http_response_header as $headerLine) {
        if (stripos($headerLine, 'Content-Type:') === 0) {
            $contentType = trim(substr($headerLine, strlen('Content-Type:')));
            break;
        }
    }
}
header('Content-Type: ' . $contentType);
echo $html;
