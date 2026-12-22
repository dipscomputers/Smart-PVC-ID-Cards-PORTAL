<?php
declare(strict_types=1);

/**
 * PHP Entry Point for cPanel / Hostinger / XAMPP Shared Hosting.
 * Serves the compiled frontend application (index.html from Vite `dist/`).
 */
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');
header('Referrer-Policy: strict-origin-when-cross-origin');

$indexHtml = __DIR__ . '/index.html';

if (!is_file($indexHtml)) {
    http_response_code(503);
    header('Content-Type: text/html; charset=UTF-8');
    echo '<!DOCTYPE html><html lang="mr"><head><meta charset="UTF-8"><title>Setup Pending</title></head>';
    echo '<body style="font-family:sans-serif;padding:40px;text-align:center;">';
    echo '<h2>Frontend build files (dist/) upload करणे बाकी आहे</h2>';
    echo '<p>कृपया <code>npm run build</code> करून <code>dist/</code> फोल्डरमधील सर्व फाइल्स (<code>index.html</code> आणि <code>assets/</code>) या फोल्डरमध्ये अपलोड करा.</p>';
    echo '</body></html>';
    exit;
}

header('Content-Type: text/html; charset=UTF-8');
readfile($indexHtml);
