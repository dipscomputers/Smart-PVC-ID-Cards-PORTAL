<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

/**
 * PHP fallback handler for /api/parse-farmer-pdf.
 * Returns a structured response instructing the browser to fall back
 * cleanly to /api/parse-document (Gemini PHP API) and local browser PDF.js parser.
 */
$body = getJsonBody();
if (empty($body['base64Data'])) {
    sendJson(['success' => false, 'error' => 'Missing base64Data'], 400);
}

sendJson([
    'success' => false,
    'useClientParser' => true,
    'message' => 'Using PHP Gemini / browser PDF parser fallback.',
]);
