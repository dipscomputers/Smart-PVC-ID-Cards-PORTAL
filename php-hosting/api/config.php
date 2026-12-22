<?php
declare(strict_types=1);

/**
 * Shared PHP configuration & Gemini REST API helper for PHP hosting.
 * Never hardcode API keys here. Set GEMINI_API_KEY in server env or ../.env (or .env).
 */

function loadEnvFile(string $path): void
{
    if (!is_file($path) || !is_readable($path)) {
        return;
    }
    $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    if ($lines === false) {
        return;
    }
    foreach ($lines as $line) {
        $trimmed = trim($line);
        if ($trimmed === '' || str_starts_with($trimmed, '#') || !str_contains($trimmed, '=')) {
            continue;
        }
        [$key, $val] = explode('=', $trimmed, 2);
        $key = trim($key);
        $val = trim($val, " \t\n\r\0\x0B\"'");
        if ($key !== '' && getenv($key) === false) {
            putenv($key . '=' . $val);
            $_ENV[$key] = $val;
        }
    }
}

// Load .env from root or one level above public_html (recommended for cPanel)
loadEnvFile(dirname(__DIR__, 2) . '/.env');
loadEnvFile(dirname(__DIR__) . '/.env');

function sendJson(array $payload, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=UTF-8');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function getJsonBody(): array
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        sendJson(['success' => false, 'error' => 'Method Not Allowed'], 405);
    }

    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        sendJson(['success' => false, 'error' => 'Empty request body'], 400);
    }

    // Guard against oversized payloads (~25MB)
    if (strlen($raw) > 26 * 1024 * 1024) {
        sendJson(['success' => false, 'error' => 'Payload too large'], 413);
    }

    $decoded = json_decode($raw, true);
    if (!is_array($decoded)) {
        sendJson(['success' => false, 'error' => 'Invalid JSON payload'], 400);
    }

    return $decoded;
}

function getGeminiApiKey(): string
{
    $key = getenv('GEMINI_API_KEY') ?: ($_ENV['GEMINI_API_KEY'] ?? '');
    return trim((string) $key);
}

/**
 * Call Gemini REST API with automatic model fallback.
 *
 * @param array $parts Array of Gemini content parts (inline_data and/or text)
 * @param bool $expectJson Whether to request application/json response
 * @return array{ok:bool, text?:string, quotaExceeded?:bool, error?:string}
 */
function callGeminiGenerateContent(array $parts, bool $expectJson = true): array
{
    $apiKey = getGeminiApiKey();
    if ($apiKey === '') {
        return [
            'ok' => false,
            'quotaExceeded' => true,
            'error' => 'GEMINI_API_KEY is not configured in .env on the PHP server.',
        ];
    }

    if (!function_exists('curl_init')) {
        return [
            'ok' => false,
            'quotaExceeded' => true,
            'error' => 'PHP cURL extension is not enabled on this server.',
        ];
    }

    $models = [
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-2.0-flash',
    ];

    $lastError = 'No response from AI models';
    $quotaHit = false;

    foreach ($models as $model) {
        $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($model) . ':generateContent';

        $body = [
            'contents' => [
                [
                    'role' => 'user',
                    'parts' => $parts,
                ],
            ],
        ];

        if ($expectJson) {
            $body['generationConfig'] = [
                'responseMimeType' => 'application/json',
            ];
        }

        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 45,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/json',
                'x-goog-api-key: ' . $apiKey,
            ],
            CURLOPT_POSTFIELDS => json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        ]);

        $resp = curl_exec($ch);
        $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErr = curl_error($ch);
        curl_close($ch);

        if ($resp === false) {
            $lastError = $curlErr ?: 'Network error contacting Gemini API';
            continue;
        }

        $json = json_decode($resp, true);
        if ($httpCode >= 200 && $httpCode < 300) {
            $text = $json['candidates'][0]['content']['parts'][0]['text'] ?? '';
            if (is_string($text) && trim($text) !== '') {
                return ['ok' => true, 'text' => trim($text)];
            }
        }

        if ($httpCode === 429 || (is_array($json) && (($json['error']['status'] ?? '') === 'RESOURCE_EXHAUSTED'))) {
            $quotaHit = true;
        }

        $lastError = $json['error']['message'] ?? ('HTTP ' . $httpCode);
    }

    return [
        'ok' => false,
        'quotaExceeded' => $quotaHit,
        'error' => $lastError,
    ];
}

function extractJsonObject(string $rawText): array
{
    $decoded = json_decode($rawText, true);
    if (is_array($decoded)) {
        return $decoded;
    }
    if (preg_match('/\{[\s\S]*\}/', $rawText, $matches)) {
        $fallback = json_decode($matches[0], true);
        if (is_array($fallback)) {
            return $fallback;
        }
    }
    return [];
}
