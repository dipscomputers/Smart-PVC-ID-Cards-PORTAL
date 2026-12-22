<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

$body = getJsonBody();
$base64Data = (string) ($body['base64Data'] ?? '');
$mimeType = trim((string) ($body['mimeType'] ?? ''));

if ($base64Data === '' || $mimeType === '') {
    sendJson(['success' => false, 'error' => 'Missing base64Data or mimeType'], 400);
}

$allowedMimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
if (!in_array($mimeType, $allowedMimes, true)) {
    sendJson(['success' => false, 'error' => 'Unsupported mimeType'], 400);
}

$cleanBase64 = preg_replace('/^data:[^;]+;base64,/', '', $base64Data);

$prompt = <<<'PROMPT'
You are an expert document parser for Indian and Maharashtra government documents including Farmer Registration Forms, AgriStack records, 7/12 extracts (सातबारा उतारा), 8-A extracts, Aadhaar cards, and MahaDBT agriculture applications.

Carefully read the uploaded document and extract ALL available information to fill out the farmer registration form.

IMPORTANT RULES:
1. Extract the EXACT values written in THIS uploaded document. NEVER use sample, default, or imagined names or numbers.
2. If any field is not found in the document, leave it as an empty string "".
3. For Marathi fields (villageMr, tehsilMr, districtMr, fullNameMr), if only English is present in the document, transliterate/translate it to Devanagari script accurately. If Marathi is already present in the document, use the Marathi text directly.
4. For date of birth:
   - dobDay: 2-digit day ("01" to "31")
   - dobMonth: full English month name (e.g. "January" ... "December")
   - dobYear: 4-digit year (e.g. "1982")
5. For gender: "Male" or "Female"
6. For mobile: 10-digit number
7. For farmerId: 11-digit or alphanumeric ID if present
8. For aadhaarNumber: ONLY extract if explicitly labeled with "Aadhaar" or "आधार" or "UID". Otherwise leave "".
9. For addressEn: Extract the full exact string written under "Address In English" or "Address".
10. For land details, extract every plot with: district, taluka, village, gatNo, khateNo, areaHaR (2 decimal places e.g. "1.44").

Return ONLY a JSON object with this exact structure:
{
  "fullNameEn": "",
  "fullNameMr": "",
  "dobDay": "",
  "dobMonth": "",
  "dobYear": "",
  "gender": "",
  "whatsappNumber": "",
  "aadhaarNumber": "",
  "farmerId": "",
  "addressEn": "",
  "villageEn": "",
  "tehsilEn": "",
  "districtEn": "",
  "pincode": "",
  "villageMr": "",
  "tehsilMr": "",
  "districtMr": "",
  "landDetails": [
    {
      "district": "",
      "taluka": "",
      "village": "",
      "gatNo": "",
      "khateNo": "",
      "areaHaR": ""
    }
  ]
}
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
        'quotaExceeded' => true,
        'error' => $result['error'] ?? 'Failed to parse document',
    ]);
}

$parsed = extractJsonObject((string) $result['text']);
sendJson(['success' => true, 'data' => $parsed]);
