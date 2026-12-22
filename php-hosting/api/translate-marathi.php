<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

$body = getJsonBody();
$text = trim((string) ($body['text'] ?? ''));
$type = trim((string) ($body['type'] ?? 'general name or address'));

if ($text === '') {
    sendJson(['translated' => '']);
}

// If text already contains Devanagari characters, return directly
if (preg_match('/[\x{0900}-\x{097F}]/u', $text)) {
    sendJson(['translated' => $text]);
}

$prompt = "Transliterate and translate this Maharashtra government form field value from English to Marathi (Devanagari script):\n"
    . "Input: \"" . str_replace('"', '\"', $text) . "\"\n"
    . "Type: " . $type . "\n"
    . "Return ONLY the Marathi Devanagari text, with no explanations, punctuation, or quotation marks.";

$result = callGeminiGenerateContent([
    ['text' => $prompt],
], false);

if ($result['ok'] && !empty($result['text'])) {
    sendJson(['translated' => trim((string) $result['text'])]);
}

// Graceful fallback so frontend uses its built-in offline transliterator
sendJson(['translated' => '']);
