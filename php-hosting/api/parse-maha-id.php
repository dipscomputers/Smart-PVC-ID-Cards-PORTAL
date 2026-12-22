<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

$body = getJsonBody();
$base64Data = (string) ($body['base64Data'] ?? '');
$mimeType = trim((string) ($body['mimeType'] ?? 'application/pdf'));

if ($base64Data === '') {
    sendJson(['success' => false, 'error' => 'Missing base64Data'], 400);
}

$allowedMimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
if (!in_array($mimeType, $allowedMimes, true)) {
    $mimeType = 'application/pdf';
}

$cleanBase64 = preg_replace('/^data:[^;]+;base64,/', '', $base64Data);

$prompt = <<<'PROMPT'
You are an expert document parser specializing in Maharashtra Government MahaSarathi Card and Maha ID Card documents.
Examine this uploaded document (PDF or image) and extract the following exact fields:
1. "name": Full name of cardholder
2. "dob": Date of Birth in DD-MM-YYYY format
3. "gender": "Female" or "Male"
4. "address": Complete address including village, district, state, pin code
5. "mahaId": Maha ID number
6. "aadhaarNumber": Aadhaar number or masked format
7. "timestamp": Date & time stamp printed on bottom right
8. "qrPayload": Any QR payload, URL, or Maha ID identifier

Return ONLY a valid JSON object with keys: name, dob, gender, address, mahaId, aadhaarNumber, timestamp, qrPayload.
PROMPT;

$result = callGeminiGenerateContent([
    [
        'inline_data' => [
            'mime_type' => $mimeType,
            'data' => $cleanBase64,
        ],
    ],
    [
        'text' => $prompt,
    ],
], true);

if (!$result['ok']) {
    sendJson([
        'success' => false,
        'error' => $result['error'] ?? 'Failed to parse Maha ID document',
    ]);
}

$parsed = extractJsonObject((string) $result['text']);
sendJson(['success' => true, 'data' => $parsed]);
