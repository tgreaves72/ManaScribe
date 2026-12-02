<?php
declare(strict_types=1);

ini_set('display_errors', '0');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'");

function stopRequest(int $status, string $message): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => $message], JSON_THROW_ON_ERROR);
    exit;
}

if (($_SERVER['HTTP_HOST'] ?? '') !== 'tylergreaves.com') stopRequest(421, 'Invalid application host.');
if (($_SERVER['HTTPS'] ?? '') !== 'on') stopRequest(400, 'HTTPS is required.');
$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!in_array($method, ['GET', 'HEAD', 'POST'], true)) stopRequest(405, 'Method not allowed.');
$uri = $_SERVER['REQUEST_URI'] ?? '';
if (strlen($uri) > 2048 || !str_starts_with($uri, '/manascribe/') || preg_match('/[\\\\\r\n\x00]/', $uri)) stopRequest(404, 'Not found.');
if (isset($_SERVER['CONTENT_LENGTH']) && (!ctype_digit((string) $_SERVER['CONTENT_LENGTH']) || (int) $_SERVER['CONTENT_LENGTH'] > 160000)) stopRequest(413, 'Request body is too large.');

// This file lives beside public_html, never in a publicly served directory.
$configFile = dirname(__DIR__, 2) . '/private-manascribe/gateway.json';
try {
    if (!is_file($configFile) || (fileperms($configFile) & 0077) !== 0) throw new RuntimeException();
    $config = json_decode(file_get_contents($configFile), true, 8, JSON_THROW_ON_ERROR);
    if (!is_array($config) || array_diff(array_keys($config), ['upstream', 'gatewaySecret']) || count($config) !== 2
        || $config['upstream'] !== 'https://manascribe-api.tylergreaves.com'
        || !is_string($config['gatewaySecret']) || !preg_match('/^[a-f0-9]{64}$/D', $config['gatewaySecret'])) throw new RuntimeException();
} catch (Throwable $error) { stopRequest(503, 'Mana Scribe hosting is not configured.'); }

$body = '';
if ($method === 'POST') {
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') stopRequest(415, 'Send application/json.');
    $stream = fopen('php://input', 'rb');
    if ($stream === false) stopRequest(400, 'Cannot read request.');
    $body = stream_get_contents($stream, 160001);
    fclose($stream);
    if ($body === false || strlen($body) > 160000) stopRequest(413, 'Request body is too large.');
}
$headers = ['X-Manascribe-Gateway: ' . $config['gatewaySecret']];
if (isset($_SERVER['HTTP_X_MANASCRIBE_ACCOUNT'])) {
    if (!preg_match('/^[a-f0-9]{64}$/D', $_SERVER['HTTP_X_MANASCRIBE_ACCOUNT'])) stopRequest(400, 'Invalid account binding.');
    $headers[] = 'X-Manascribe-Account: ' . $_SERVER['HTTP_X_MANASCRIBE_ACCOUNT'];
}
if ($method === 'POST') $headers[] = 'Content-Type: application/json';
if (isset($_SERVER['HTTP_ORIGIN'])) {
    if ($_SERVER['HTTP_ORIGIN'] !== 'https://tylergreaves.com') stopRequest(403, 'Request origin is not allowed.');
    $headers[] = 'Origin: https://tylergreaves.com';
}
if (isset($_SERVER['HTTP_SEC_FETCH_SITE'])) {
    if (!in_array($_SERVER['HTTP_SEC_FETCH_SITE'], ['same-origin', 'same-site', 'cross-site', 'none'], true)) stopRequest(403, 'Invalid request context.');
    $headers[] = 'Sec-Fetch-Site: ' . $_SERVER['HTTP_SEC_FETCH_SITE'];
}
$sessionCookies = [];
foreach (explode(';', $_SERVER['HTTP_COOKIE'] ?? '') as $cookie) {
    $cookie = trim($cookie);
    if (str_starts_with($cookie, '__Host-mana_scribe_session=')) {
        if (!preg_match('/^__Host-mana_scribe_session=[a-f0-9]{64}$/D', $cookie)) stopRequest(400, 'Invalid session cookie.');
        $sessionCookies[] = $cookie;
    }
}
if (count($sessionCookies) > 1) stopRequest(400, 'Duplicate session cookie.');
if ($sessionCookies) $headers[] = 'Cookie: ' . $sessionCookies[0];

$responseBody = '';
$responseHeaders = [];
$headerBytes = 0;
$allowedHeaders = ['content-type', 'cache-control', 'content-security-policy', 'permissions-policy',
    'referrer-policy', 'x-content-type-options', 'x-frame-options', 'x-robots-tag', 'strict-transport-security', 'retry-after'];
$curl = curl_init($config['upstream'] . $uri);
if ($curl === false) stopRequest(503, 'Mana Scribe service is unavailable.');
curl_setopt_array($curl, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_MAXREDIRS => 0,
    CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 18,
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_SSL_VERIFYHOST => 2,
    CURLOPT_NOBODY => $method === 'HEAD',
    CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$responseHeaders, &$headerBytes, $allowedHeaders): int {
        $headerBytes += strlen($line);
        if ($headerBytes > 65536) return 0;
        if (str_starts_with($line, 'HTTP/')) $responseHeaders = [];
        $pair = explode(':', $line, 2);
        if (count($pair) === 2) {
            $name = strtolower(trim($pair[0])); $value = trim($pair[1]);
            if (in_array($name, $allowedHeaders, true) && !preg_match('/[\r\n\x00]/', $value)) $responseHeaders[$name] = $value;
            if ($name === 'set-cookie' && preg_match('/^__Host-mana_scribe_session=(?:[a-f0-9]{64})?; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=[0-9]+$/D', $value)) $responseHeaders[$name] = $value;
        }
        return strlen($line);
    },
    CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$responseBody): int {
        if (strlen($responseBody) + strlen($chunk) > 4000000) return 0;
        $responseBody .= $chunk;
        return strlen($chunk);
    }
]);
if ($method === 'POST') curl_setopt($curl, CURLOPT_POSTFIELDS, $body);
$success = curl_exec($curl);
$status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
curl_close($curl);
if ($success === false || $status < 200 || $status > 599 || ($status >= 300 && $status <= 399)) stopRequest(503, 'Mana Scribe service is unavailable. No new request was submitted automatically.');
http_response_code($status);
foreach ($responseHeaders as $name => $value) header($name . ': ' . $value);
if ($method !== 'HEAD') { header('Content-Length: ' . strlen($responseBody)); echo $responseBody; }
