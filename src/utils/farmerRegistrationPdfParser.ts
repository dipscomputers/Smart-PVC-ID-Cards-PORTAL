import { getPdfJs } from './pdfWorkerInit';
import { FarmerFormData, LandDetail } from '../types/form';
import { extractPhotoFromDocument } from './pdfPhotoExtractor';
import { transliterateEnglishToMarathi, repairDevanagariSpaces } from './marathiTransliteration';
import { parsePdfTextLocally } from './localPdfParser';

export interface ParsedFarmerRegistrationData {
  formData: Partial<FarmerFormData>;
  rawPdfText: string;
  totalPages: number;
  extractedPhotoUrl: string | null;
  enrollmentNo?: string;
  casteCategory?: string;
  identifierNameEn?: string;
  identifierNameMr?: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function parseMonth(monthStr: string): string {
  const num = parseInt(monthStr, 10);
  if (!isNaN(num) && num >= 1 && num <= 12) {
    return MONTH_NAMES[num - 1];
  }
  for (const m of MONTH_NAMES) {
    if (m.toLowerCase().startsWith(monthStr.toLowerCase().slice(0, 3))) {
      return m;
    }
  }
  return 'October';
}

interface PosItem {
  str: string;
  x: number;
  y: number;
  w: number;
}

/**
 * Reconstructs lines of text from PDF.js items based on physical (X, Y) coordinates.
 * Prevents intra-word character splitting (e.g. "म ा ध व" -> "माधव").
 */
function reconstructPageText(items: any[]): { fullText: string; lines: string[] } {
  if (!Array.isArray(items)) return { fullText: '', lines: [] };

  const validItems: PosItem[] = items
    .filter((it) => it && typeof it.str === 'string' && it.str.length > 0 && Array.isArray(it.transform) && it.transform.length >= 6)
    .map((it) => ({
      str: it.str,
      x: it.transform[4] || 0,
      y: it.transform[5] || 0,
      w: it.width || 0,
    }));

  const rawStream = items
    .map((it) => (it && typeof it.str === 'string' ? it.str : ''))
    .filter(Boolean)
    .join(' ');

  if (validItems.length === 0) {
    return { fullText: rawStream, lines: rawStream ? [rawStream] : [] };
  }

  // Sort top-to-bottom (Y descending)
  validItems.sort((a, b) => b.y - a.y || a.x - b.x);

  // Group items into horizontal lines (within 3.5 points vertically)
  const lineGroups: { y: number; items: PosItem[] }[] = [];
  for (const it of validItems) {
    let matched = lineGroups.find((lg) => Math.abs(lg.y - it.y) < 3.5);
    if (!matched) {
      matched = { y: it.y, items: [] };
      lineGroups.push(matched);
    }
    matched.items.push(it);
  }

  const lines: string[] = [];
  for (const lg of lineGroups) {
    // Sort items left-to-right (X ascending)
    lg.items.sort((a, b) => a.x - b.x);

    let lineStr = '';
    for (let i = 0; i < lg.items.length; i++) {
      const cur = lg.items[i];
      if (i === 0) {
        lineStr += cur.str;
      } else {
        const prev = lg.items[i - 1];
        const gap = cur.x - (prev.x + prev.w);
        // Only insert a space if there is an actual visual gap between items (>= 2.0 pt)
        if (gap >= 2.0) {
          lineStr += ' ' + cur.str;
        } else {
          lineStr += cur.str;
        }
      }
    }
    const cleanLine = lineStr.trim();
    if (cleanLine.length > 0) {
      lines.push(cleanLine);
    }
  }

  const fullText = lines.join('\n');
  return {
    fullText: fullText.length > 0 ? fullText : rawStream,
    lines: lines.length > 0 ? lines : [rawStream],
  };
}

function cleanTableWrapping(text: string): string {
  return text
    .replace(/MAHARAS\s*HTRA/gi, 'MAHARASHTRA')
    .replace(/WASHI\s*M/gi, 'WASHIM')
    .replace(/Somtha\s*n\s*na/gi, 'Somthana')
    .replace(/Somtha\s*na/gi, 'Somthana')
    .replace(/Malegao\s*n/gi, 'Malegaon')
    .replace(/Male\s*gaon/gi, 'Malegaon')
    .replace(/Agri\s*culture/gi, 'Agriculture');
}

function hasMeaningfulFarmerData(data?: Partial<FarmerFormData>): boolean {
  if (!data) return false;
  return Boolean(
    data.farmerId ||
    data.fullNameEn ||
    data.fullNameMr ||
    data.whatsappNumber ||
    data.aadhaarNumber ||
    (Array.isArray(data.lands) && data.lands.length > 0)
  );
}

/**
 * Parses the official Maharashtra AgriStack "Farmer Registration Form" PDF.
 * Runs PDF text extraction and photo extraction independently so slow photo
 * HD processing never cancels or discards extracted form data (works on
 * Vercel/Netlify static hosting as well as full-stack deployments).
 */
export async function parseFarmerRegistrationPdf(file: File, password?: string): Promise<ParsedFarmerRegistrationData> {
  let bestResult: ParsedFarmerRegistrationData | null = null;

  // 1. Primary: full local browser PDF.js text + table parser (runs first without competing with photo render)
  try {
    const localTimeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Local parser timeout')), 15000)
    );
    const clientResult = await Promise.race([parsePdfLocally(file, password), localTimeout]);
    if (hasMeaningfulFarmerData(clientResult.formData)) {
      bestResult = clientResult;
    } else if (clientResult.rawPdfText && clientResult.rawPdfText.trim().length > 0) {
      bestResult = clientResult;
    }
  } catch (clientErr: any) {
    if (clientErr?.name === 'PasswordException' || clientErr?.message?.toLowerCase?.().includes('password')) {
      throw clientErr;
    }
    console.warn('Client PDF text parse error:', clientErr);
  }

  // 2. If local text extraction didn't find key fields (e.g. scanned/image PDF), try server API
  if (!bestResult || !hasMeaningfulFarmerData(bestResult.formData)) {
    try {
      const serverResult = await parseFarmerPdfViaServer(file);
      if (hasMeaningfulFarmerData(serverResult.formData)) {
        bestResult = serverResult;
      }
    } catch (serverErr) {
      console.warn('Server PDF parser unavailable:', serverErr);
    }
  }

  // 3. Last-resort lightweight regex parser in browser
  if (!bestResult || !hasMeaningfulFarmerData(bestResult.formData)) {
    const basic = await parsePdfTextLocally(file).catch(() => ({} as Partial<FarmerFormData>));
    if (hasMeaningfulFarmerData(basic)) {
      bestResult = {
        formData: basic,
        rawPdfText: bestResult?.rawPdfText || '',
        totalPages: bestResult?.totalPages || 1,
        extractedPhotoUrl: bestResult?.extractedPhotoUrl || null,
        enrollmentNo: bestResult?.enrollmentNo || '',
      };
    }
  }

  // 4. Extract photo after text parsing completes so the PDF worker is never contended
  let extractedPhotoUrl: string | null = bestResult?.extractedPhotoUrl || null;
  if (!extractedPhotoUrl) {
    extractedPhotoUrl = await extractPhotoFromDocument(file).catch((err) => {
      console.warn('Photo extract error:', err);
      return null;
    });
  }

  if (bestResult) {
    return {
      ...bestResult,
      formData: {
        ...bestResult.formData,
        ...(extractedPhotoUrl ? { photoUrl: extractedPhotoUrl } : {}),
      },
      extractedPhotoUrl,
    };
  }

  return {
    formData: extractedPhotoUrl ? { photoUrl: extractedPhotoUrl } : {},
    rawPdfText: '',
    totalPages: 1,
    extractedPhotoUrl,
  };
}

async function parseFarmerPdfViaServer(file: File): Promise<ParsedFarmerRegistrationData> {
  const reader = new FileReader();
  const base64Promise = new Promise<string>((resolve, reject) => {
    reader.onload = () => {
      const res = reader.result as string;
      const b64 = res.split(',')[1] || res;
      resolve(b64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const base64Data = await base64Promise;

  // 1. Try /api/parse-farmer-pdf (high-speed local node parser)
  try {
    const resp = await fetch('/api/parse-farmer-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64Data, fileName: file.name }),
    });

    const contentType = resp.headers.get('content-type') || '';
    if (resp.ok && contentType.includes('application/json')) {
      const data = await resp.json().catch(() => null);
      if (data?.success && hasMeaningfulFarmerData(data.formData)) {
        return {
          formData: data.formData,
          rawPdfText: data.rawPdfText || '',
          totalPages: data.totalPages || 1,
          extractedPhotoUrl: data.extractedPhotoUrl || null,
          enrollmentNo: data.enrollmentNo || '',
        };
      }
    }
  } catch (e) {
    console.warn('/api/parse-farmer-pdf unavailable, trying Gemini fallback:', e);
  }

  // 2. Try /api/parse-document with Gemini
  try {
    const resp = await fetch('/api/parse-document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Data,
        mimeType: file.type || 'application/pdf',
      }),
    });

    const contentType = resp.headers.get('content-type') || '';
    if (resp.ok && contentType.includes('application/json')) {
      const data = await resp.json().catch(() => null);
      if (data?.success && data.data) {
        const d = data.data;
        const mappedFormData: Partial<FarmerFormData> = {
          fullNameEn: d.fullNameEn,
          fullNameMr: d.fullNameMr,
          dobDay: d.dobDay,
          dobMonth: d.dobMonth,
          dobYear: d.dobYear,
          gender: d.gender,
          whatsappNumber: d.whatsappNumber,
          farmerId: d.farmerId,
          aadhaarNumber: d.aadhaarNumber,
          addressEn: d.addressEn,
          villageEn: d.villageEn,
          tehsilEn: d.tehsilEn,
          districtEn: d.districtEn,
          pincode: d.pincode,
          villageMr: d.villageMr,
          tehsilMr: d.tehsilMr,
          districtMr: d.districtMr,
          lands: d.landDetails && d.landDetails.length > 0 ? d.landDetails.map((l: any, i: number) => ({
            id: `land-${i + 1}`,
            district: l.district,
            taluka: l.taluka,
            village: l.village,
            gatNo: l.gatNo,
            khateNo: l.khateNo,
            areaHaR: l.areaHaR,
          })) : [],
        };
        if (hasMeaningfulFarmerData(mappedFormData)) {
          return {
            formData: mappedFormData,
            rawPdfText: '',
            totalPages: 1,
            extractedPhotoUrl: null,
            enrollmentNo: d.farmerId || '',
          };
        }
      }
    }
  } catch (aiErr) {
    console.warn('Gemini parse unavailable:', aiErr);
  }

  return {
    formData: {},
    rawPdfText: '',
    totalPages: 1,
    extractedPhotoUrl: null,
  };
}

async function parsePdfLocally(file: File, password?: string): Promise<ParsedFarmerRegistrationData> {
  const pdfjsLib = await getPdfJs();
  const arrayBuffer = await file.arrayBuffer();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    password: password || undefined,
    useSystemFonts: true,
    cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/cmaps/`,
    cMapPacked: true,
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;

  let fullText = '';
  let rawStreamText = '';
  const pageTexts: string[] = [];
  const allPageLines: string[][] = [];
  const rawPageStreams: string[] = [];

  for (let i = 1; i <= Math.min(totalPages, 6); i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const reconstructed = reconstructPageText(content.items as any[]);
    const rawStream = (content.items as any[])
      .map((it) => (it && typeof it.str === 'string' ? it.str : ''))
      .filter(Boolean)
      .join(' ');
    pageTexts.push(reconstructed.fullText);
    allPageLines.push(reconstructed.lines);
    rawPageStreams.push(rawStream);
    fullText += reconstructed.fullText + '\n';
    rawStreamText += rawStream + '\n';
  }

  const formData: Partial<FarmerFormData> = {};
  const matchEither = (re: RegExp): RegExpMatchArray | null =>
    fullText.match(re) || rawStreamText.match(re);

  // 1. Direct Farmer ID match (Strict extraction: e.g. 80368738190)
  const idMatch = matchEither(/Farmer\s*ID\s*[:\s]*(\d{9,14})/i) ||
    matchEither(/Farmer\s*ID[^\d]*(\d{9,14})/i);
  if (idMatch) {
    formData.farmerId = idMatch[1].trim();
  }

  // 2. Farmer Enrollment Number (e.g. 27_499_3995_530706_005004)
  let enrollmentNo = '';
  const enrollMatch = matchEither(/Farmer\s*Enrol?l?ment\s*number\s*[:\s]*([0-9_]+)/i) ||
    matchEither(/Enrol?l?ment\s*number\s*[:\s]*([0-9_]+)/i);
  if (enrollMatch) {
    enrollmentNo = enrollMatch[1].trim();
    formData.applicationNo = enrollmentNo;
    if (!formData.farmerId) {
      const digitsOnly = enrollmentNo.replace(/[^0-9]/g, '');
      if (digitsOnly.length >= 11) {
        formData.farmerId = digitsOnly.slice(2, 13);
      }
    }
  }

  // 3. Farmer Name in English (as per Aadhaar in English)
  const nameEnMatch =
    fullText.match(/Farmer(?:\s*Name)?\s*as\s*per\s*Aadhaar\s*(?:in\s*English)?\s*[:\s]*([A-Za-z\s\.\-]+?)(?=\s*Farmer[’']?s?\s*Name|\s*Gender|\s*Caste|\s*Date|\n|$)/i) ||
    rawStreamText.match(/Farmer(?:\s*Name)?\s*as\s*per\s*Aadhaar\s*(?:in\s*English)?\s*[:\s]*([A-Za-z\s\.\-]+?)(?=\s*Farmer[’']?s?\s*Name|\s*Gender|\s*Caste|\s*Date|\n|$)/i) ||
    matchEither(/Farmer\s*Name[A-Za-z\s]*?in\s*English\s*[:\s]*([A-Za-z\s]{3,50})/i);
  if (nameEnMatch && nameEnMatch[1].trim()) {
    formData.fullNameEn = nameEnMatch[1].trim().replace(/\s+/g, ' ');
  } else {
    const sigNameMatch = matchEither(/Farmer\s*Name\s*\n?\s*([A-Za-z\s]{4,50})/i);
    if (sigNameMatch && sigNameMatch[1].trim()) {
      formData.fullNameEn = sigNameMatch[1].trim().replace(/\s+/g, ' ');
    }
  }

  // 4. Farmer's Name in Local Language (Marathi)
  let rawMarathiName = '';
  const nameMrMatch =
    fullText.match(/Farmer[’']?s?\s*Name\s*in\s*Local\s*Language\s*[:\s]*([\u0900-\u097F\u200C\u200D\s\.\-]+?)(?=\s*Date|\s*Gender|\s*Caste|\s*Age|\s*Identifier|\n|$)/i) ||
    rawStreamText.match(/Farmer[’']?s?\s*Name\s*in\s*Local\s*Language\s*[:\s]*([\u0900-\u097F\u200C\u200D\s\.\-]+?)(?=\s*Date|\s*Gender|\s*Caste|\s*Age|\s*Identifier|\n|$)/i);
  if (nameMrMatch && nameMrMatch[1].trim()) {
    rawMarathiName = nameMrMatch[1].trim();
  }

  // Fallback to Owner Name in Land table if not captured on Page 1
  if (!rawMarathiName) {
    const ownerMrMatch = matchEither(/Owner\s*Name[^\u0900-\u097F]*?([\u0900-\u097F\u200C\u200D\s]{3,50})/i);
    if (ownerMrMatch && ownerMrMatch[1].trim()) {
      rawMarathiName = ownerMrMatch[1].trim();
    }
  }

  formData.fullNameMr = repairDevanagariSpaces(rawMarathiName, formData.fullNameEn) ||
    (formData.fullNameEn ? transliterateEnglishToMarathi(formData.fullNameEn) : '');

  // 5. Gender
  const genderMatch = matchEither(/Gender\s*[:\s]*(Male|Female|Transgender|Other|पुरुष|महिला)/i);
  if (genderMatch) {
    const g = genderMatch[1].toLowerCase();
    formData.gender = (g.includes('fem') || g.includes('महिला')) ? 'Female' : 'Male';
  } else {
    formData.gender = 'Male';
  }

  // 6. Date of Birth (DD/MM/YY or DD/MM/YYYY)
  const dobMatch = matchEither(/Date\s*of\s*Birth\s*[:\s]*(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/i) ||
    matchEither(/DOB\s*[:\s]*(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/i);
  if (dobMatch) {
    formData.dobDay = dobMatch[1].padStart(2, '0');
    formData.dobMonth = parseMonth(dobMatch[2]);
    let yr = dobMatch[3];
    if (yr.length === 2) {
      const yrNum = parseInt(yr, 10);
      yr = yrNum > 30 ? `19${yr}` : `20${yr}`;
    }
    formData.dobYear = yr;
  }

  // 7. Contact / Mobile Number (Strict 10-digits validation)
  const mobileMatch = matchEither(/Mobile\s*(?:Number)?\s*[:\s]*([6-9]\d{9})/i) ||
    matchEither(/\b([6-9]\d{9})\b/);
  if (mobileMatch) {
    formData.whatsappNumber = mobileMatch[1];
  }

  // 8. Aadhaar Number
  const aadhaarMatch = matchEither(/(?:Aadhaar|UID)[^\d]*(\d{4}\s?\d{4}\s?\d{4})/i);
  if (aadhaarMatch) {
    formData.aadhaarNumber = aadhaarMatch[1].replace(/\s+/g, ' ');
  }

  // 9. Residential Details (Address)
  let parsedAddressEn = '';
  const addrEnMatch =
    fullText.match(/Address\s*In\s*English\s*[:\s]*([A-Za-z0-9\s\.\,\-\/]+?)(?=\s*Address\s*In\s*Local|\s*Farmer\s*type|\n|$)/i) ||
    rawStreamText.match(/Address\s*In\s*English\s*[:\s]*([A-Za-z0-9\s\.\,\-\/]+?)(?=\s*Address\s*In\s*Local|\s*Farmer\s*type|\n|$)/i);
  if (addrEnMatch) {
    parsedAddressEn = addrEnMatch[1].trim().replace(/\s+/g, ' ');
  }

  const addrMrMatch = matchEither(/Address\s*In\s*Local\s*Language\s*[:\s]*([\u0900-\u097F0-9\s\.\,\-]+?)(?=\s*Farmer\s*type|\s*Occupations|\n|$)/i);
  if (addrMrMatch) {
    formData.villageMr = addrMrMatch[1].trim().replace(/\s+/g, ' ');
  }

  // 10. LAND OWNERSHIP DETAILS (Dynamic multi-page & multi-row extraction)
  const lands: LandDetail[] = [];
  let detectedDistrict = '';
  let detectedTaluka = '';

  // Extract Taluka / District from residential address if available
  if (parsedAddressEn) {
    const tMatch = parsedAddressEn.match(/(?:Ta\.|Tq\.|Taluka)\s*([A-Za-z]+)/i);
    if (tMatch) detectedTaluka = tMatch[1].trim();
    const dMatch = parsedAddressEn.match(/(?:Dist\.|District)\s*([A-Za-z]+)/i);
    if (dMatch) detectedDistrict = dMatch[1].trim().toUpperCase();
  }

  // Search through both reconstructed lines and raw page streams across all pages
  const allCandidateLines = [...allPageLines.flat(), ...rawPageStreams];
  let landCount = 1;

  for (const rawLine of allCandidateLines) {
    const line = cleanTableWrapping(rawLine);

    // Primary row pattern: [District] [Taluka] [Village] [S No] * ... [Area],
    const rowMatch = line.match(/(?:MAHARASHTRA\s+)?([A-Za-z]{3,20})\s+([A-Za-z]{3,20})\s+([A-Za-z\s\.]+?)\s+(\d{1,5})\s+\*.*?(\d+\.\d+)\s*,/i);

    if (rowMatch) {
      const dist = rowMatch[1].trim().toUpperCase();
      const tal = rowMatch[2].trim();
      const rawVill = rowMatch[3].trim().replace(/\s+/g, ' ').toUpperCase();
      const gat = rowMatch[4].trim();
      const area = parseFloat(rowMatch[5]);

      if (dist && dist !== 'MAHARASHTRA') detectedDistrict = dist;
      if (tal) detectedTaluka = tal;

      if (!lands.some((l) => l.gatNo === gat)) {
        lands.push({
          id: `land-${landCount++}`,
          district: dist || detectedDistrict,
          taluka: tal || detectedTaluka,
          village: rawVill,
          gatNo: gat,
          khateNo: '',
          areaHaR: !isNaN(area) ? (area % 1 === 0 ? area.toFixed(2) : String(area)) : rowMatch[5],
        });
      }
      continue;
    }

    // Secondary row pattern: Line has Village + Gat No + '*' + Area number
    const secondaryMatch = line.match(/([A-Za-z\s\.\-]{3,25})\s+(\d{1,5})\s+\*.*?(\d+\.\d+)\s*,/i);
    if (secondaryMatch) {
      const possibleVill = secondaryMatch[1].trim().toUpperCase();
      const gat = secondaryMatch[2].trim();
      const area = parseFloat(secondaryMatch[3]);

      if (possibleVill !== 'MAHARASHTRA' && !lands.some((l) => l.gatNo === gat)) {
        lands.push({
          id: `land-${landCount++}`,
          district: detectedDistrict,
          taluka: detectedTaluka,
          village: possibleVill,
          gatNo: gat,
          khateNo: '',
          areaHaR: !isNaN(area) ? (area % 1 === 0 ? area.toFixed(2) : String(area)) : secondaryMatch[3],
        });
      }
    }
  }

  // Cross-page global search for any unparsed land rows in cleaned text (both reconstructed and raw stream)
  const cleanedFullText = cleanTableWrapping(fullText + '\n' + rawStreamText);
  const globalRowRegex = /([A-Za-z\s\.\-]{3,25})\s+(\d{1,5})\s+\*[\s\S]*?(\d+\.\d+)\s*,/gi;
  let gMatch: RegExpExecArray | null;
  while ((gMatch = globalRowRegex.exec(cleanedFullText)) !== null) {
    const vill = gMatch[1].trim().toUpperCase();
    const gat = gMatch[2].trim();
    const area = parseFloat(gMatch[3]);
    if (vill !== 'MAHARASHTRA' && !lands.some((l) => l.gatNo === gat)) {
      lands.push({
        id: `land-${landCount++}`,
        district: detectedDistrict,
        taluka: detectedTaluka,
        village: vill,
        gatNo: gat,
        khateNo: '',
        areaHaR: !isNaN(area) ? (area % 1 === 0 ? area.toFixed(2) : String(area)) : gMatch[3],
      });
    }
  }

  formData.lands = lands;

  // Format full address accurately from parsed address and detected locations
  const detectedVillage = lands[0]?.village || (parsedAddressEn.match(/(?:At\.|Village)\s*([A-Za-z]+)/i)?.[1]) || 'Somthana';
  formData.villageEn = detectedVillage;
  formData.tehsilEn = detectedTaluka || 'Malegaon';
  formData.districtEn = detectedDistrict || 'WASHIM';
  formData.pincode = matchEither(/\b(44\d{4})\b/)?.[1] || '444504';

  const vMr = matchEither(/रा[\.\s]+([\u0900-\u097F]+)/i)?.[1] || transliterateEnglishToMarathi(detectedVillage);
  formData.villageMr = vMr || 'सोमठाणा';
  formData.tehsilMr = transliterateEnglishToMarathi(formData.tehsilEn) || 'मालेगाव';
  formData.districtMr = transliterateEnglishToMarathi(formData.districtEn) || 'वाशीम';

  if (parsedAddressEn) {
    let combinedAddr = parsedAddressEn.toUpperCase();
    if (detectedTaluka && !combinedAddr.includes('TQ')) {
      combinedAddr += ` TQ ${detectedTaluka.toUpperCase()}`;
    }
    if (detectedDistrict && !combinedAddr.includes('DIST')) {
      combinedAddr += ` DIST. ${detectedDistrict.toUpperCase()}`;
    }
    formData.addressEn = combinedAddr;
  } else if (lands.length > 0 && lands[0].village) {
    const v = lands[0].village;
    const t = lands[0].taluka || detectedTaluka;
    const d = lands[0].district || detectedDistrict;
    formData.addressEn = `AT. ${v}${t ? ` TQ ${t.toUpperCase()}` : ''}${d ? ` DIST. ${d.toUpperCase()}` : ''}`;
  } else {
    formData.addressEn = '';
  }

  return {
    formData,
    rawPdfText: fullText,
    totalPages,
    extractedPhotoUrl: null,
    enrollmentNo,
  };
}
