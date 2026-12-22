# PHP Hosting Deployment Guide (cPanel / Hostinger / GoDaddy / XAMPP)

ही संपूर्ण वेबसाईट **PHP Shared Hosting** (Hostinger, cPanel, GoDaddy, XAMPP) वर चालवण्यासाठी आवश्यक असणाऱ्या सर्व PHP फाइल्स `php-hosting/` फोल्डरमध्ये तयार करून दिल्या आहेत.

## Upload कसे करावे (Step-by-Step)

1. **Frontend Build तयार करा:**
   तुमच्या संगणकावर प्रोजेक्ट फोल्डरमध्ये खालील कमांड चालवा:
   ```bash
   npm install
   npm run build
   ```
   यामुळे `dist/` नावाचा फोल्डर तयार होईल.

2. **सर्व्हरवर (cPanel `public_html` किंवा XAMPP `htdocs`) फाइल्स अपलोड करा:**
   - `dist/` फोल्डरमधील **सर्व फाइल्स** (`index.html`, `assets/`, इत्यादी) `public_html/` मध्ये अपलोड करा.
   - `php-hosting/` फोल्डरमधील **सर्व फाइल्स** (`.htaccess`, `index.php`, आणि `api/` फोल्डर) त्याच `public_html/` फोल्डरमध्ये अपलोड करा.

3. **API Key सेट करा (ऐच्छिक - AI Auto-Fill साठी):**
   - `public_html` च्या एक फोल्डर वर (किंवा `public_html/.env` मध्ये) `.env` फाइल तयार करा:
     ```env
     GEMINI_API_KEY=तुमची_Gemini_API_Key_येथे_टाका
     ```
   - `.htaccess` मुळे `.env` आणि `api/config.php` फाइल्स पूर्णपणे सुरक्षित (block) राहतात.

4. **वेबसाईट सुरू!**
   - तुमचे डोमेन उघडा — Apache आपोआप `index.php` चालवेल आणि सर्व `/api/*` रिक्वेस्ट PHP स्क्रिप्टद्वारे हाताळल्या जातील.
   - PDF क्रॉपिंग, Farmer ID Card, Aadhaar/PAN PVC, Passport Photo आणि सर्व प्रिंट टूल्स थेट ब्राउझरमध्ये आणि PHP सर्व्हरवर अखंडपणे काम करतील.
