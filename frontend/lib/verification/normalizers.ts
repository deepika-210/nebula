export type PdfFileStatus =
  | "ok"
  | "empty"
  | "invalid_magic_bytes"
  | "encrypted"
  | "corrupted";

export interface PdfBufferCheckResult {
  valid: boolean;
  status: PdfFileStatus;
  detectedFormat: string | null;
  pdfVersion: string | null;
  message: string | null;
}

export interface NormalizedNumber {
  value: number | null;
  currency: string | null;
  isCredit: boolean;
  raw: string;
}

export interface NormalizedDate {
  valid: boolean;
  iso: string | null;
  timestamp: number | null;
  ambiguous: boolean;
  ambiguousHint: string | null;
  reason: string | null;
  raw: string;
}

const CURRENCY_PATTERNS: Array<{ regex: RegExp; symbol: string }> = [
  { regex: /₹|\bINR\b|\bRs\.?\b/i, symbol: "INR " },
  { regex: /\bUSD\b|\$/i, symbol: "$" },
  { regex: /€|\bEUR\b/i, symbol: "€" },
  { regex: /£|\bGBP\b/i, symbol: "£" },
  { regex: /¥|\bJPY\b/i, symbol: "¥" },
  { regex: /\bCAD\b/i, symbol: "CAD " },
  { regex: /\bAUD\b/i, symbol: "AUD " },
  { regex: /\bSGD\b/i, symbol: "SGD " },
  { regex: /\bAED\b/i, symbol: "AED " },
];

export function extractCurrencySymbol(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = String(raw);
  for (const entry of CURRENCY_PATTERNS) {
    if (entry.regex.test(text)) return entry.symbol;
  }
  return null;
}

/**
 * Safely parses US ("1,250.50"), EU ("1.250,50"), Indian ("1,25,000.50"),
 * space-grouped ("1 250,50"), currency-prefixed ("₹1,250", "$ 99.50"),
 * and accounting negative/credit formats ("(500.00)", "-500.00", "500.00 CR").
 */
export function parseNormalizedNumber(raw: unknown): NormalizedNumber {
  if (typeof raw === "number") {
    return {
      value: Number.isFinite(raw) ? raw : null,
      currency: null,
      isCredit: raw < 0,
      raw: String(raw),
    };
  }

  if (raw === null || raw === undefined) {
    return { value: null, currency: null, isCredit: false, raw: "" };
  }

  const original = String(raw).trim();
  if (!original || /^(null|undefined|n\/a|none|-|—|–)$/i.test(original)) {
    return { value: null, currency: null, isCredit: false, raw: original };
  }

  const currency = extractCurrencySymbol(original);

  // Detect accounting negatives & CR/DR markers
  const isParenNegative = /^\s*\(.*\)\s*$/.test(original) || /\([0-9.,\s]+\)/.test(original);
  const isTrailingMinus = /\d\s*-\s*$/.test(original);
  const isLeadingMinus = /(?:^|[^0-9A-Za-z])-\s*(?:[₹$€£]|INR|USD|EUR|GBP|Rs\.?)?\s*\d/i.test(
    original
  );
  const isCreditMarker = /\bCR\.?\b/i.test(original);
  const isNegative = isParenNegative || isTrailingMinus || isLeadingMinus || isCreditMarker;

  // Strip currency codes/symbols, DR/CR markers, parens, and extract numeric token
  const stripped = original
    .replace(/\b(INR|USD|EUR|GBP|JPY|CAD|AUD|SGD|AED|Rs\.?|CR\.?|DR\.?)\b/gi, "")
    .replace(/[₹$€£¥()]/g, "")
    .trim();

  const tokenMatch = stripped.match(/[0-9][0-9.,\s\u00A0']*/);
  if (!tokenMatch) {
    return { value: null, currency, isCredit: isCreditMarker, raw: original };
  }

  let numStr = tokenMatch[0].replace(/[\s\u00A0']/g, "");
  // Remove trailing punctuation accidentally captured
  numStr = numStr.replace(/[.,]+$/, "");
  if (!numStr) {
    return { value: null, currency, isCredit: isCreditMarker, raw: original };
  }

  const hasDot = numStr.includes(".");
  const hasComma = numStr.includes(",");

  if (hasDot && hasComma) {
    const lastDot = numStr.lastIndexOf(".");
    const lastComma = numStr.lastIndexOf(",");
    if (lastComma > lastDot) {
      // EU format: 1.250,50 -> decimal is comma
      numStr = numStr.replaceAll(".", "").replaceAll(",", ".");
    } else {
      // US/IN format: 1,250.50 or 1,25,000.50 -> decimal is dot
      numStr = numStr.replaceAll(",", "");
    }
  } else if (hasComma && !hasDot) {
    const parts = numStr.split(",");
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      // EU decimal comma: 1250,50 or 99,5
      numStr = `${parts[0]}.${parts[1]}`;
    } else if (parts.every((p, i) => (i === 0 ? p.length <= 3 : p.length === 3 || p.length === 2))) {
      // Thousands separator: 1,250 or 1,25,000
      numStr = numStr.replaceAll(",", "");
    } else {
      numStr = numStr.replaceAll(",", ".");
    }
  } else if (hasDot && !hasComma) {
    const parts = numStr.split(".");
    if (parts.length > 2) {
      // EU thousands dots: 1.250.000
      const lastPart = parts[parts.length - 1];
      if (lastPart.length <= 2) {
        numStr = `${parts.slice(0, -1).join("")}.${lastPart}`;
      } else {
        numStr = parts.join("");
      }
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].length >= 1 && parts[0].length <= 3) {
      // Ambiguous like "1.250" — keep as decimal only if leading part is "0", otherwise treat as thousands separator if integer expected?
      // Preserve standard decimal interpretation unless multiple dots exist, avoiding false distortion of prices like 0.125 or 1.250 kg.
      numStr = `${parts[0]}.${parts[1]}`;
    }
  }

  const parsed = Number(numStr);
  if (!Number.isFinite(parsed)) {
    return { value: null, currency, isCredit: isCreditMarker, raw: original };
  }

  const signed = isNegative ? -Math.abs(parsed) : parsed;
  return {
    value: signed,
    currency,
    isCredit: isCreditMarker,
    raw: original,
  };
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2150) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Safely normalizes YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY,
 * and named month dates. Rejects impossible dates (e.g. 2026-02-30, 32/13/2026)
 * and flags ambiguous numeric dates (e.g. 03/05/2026).
 */
export function parseAndValidateDate(raw: string | null | undefined): NormalizedDate {
  const original = (raw ?? "").trim();
  if (!original) {
    return {
      valid: false,
      iso: null,
      timestamp: null,
      ambiguous: false,
      ambiguousHint: null,
      reason: "Date is empty.",
      raw: original,
    };
  }

  // Strip optional trailing time part (e.g. "2026-12-17 14:30:00" or "T14:30:00Z")
  const datePart = original
    .replace(/[T\s]+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?(?:Z|[+-]\d{2}:?\d{2})?$/i, "")
    .trim();

  // 1. YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  const ymd = datePart.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return {
        valid: false,
        iso: null,
        timestamp: null,
        ambiguous: false,
        ambiguousHint: null,
        reason: `Impossible calendar date "${datePart}" (year=${year}, month=${month}, day=${day}).`,
        raw: original,
      };
    }
    return {
      valid: true,
      iso: toIsoDate(year, month, day),
      timestamp: Date.UTC(year, month - 1, day),
      ambiguous: false,
      ambiguousHint: null,
      reason: null,
      raw: original,
    };
  }

  // 2. Numeric D/M/YYYY or M/D/YYYY (also 2-digit year)
  const dmy = datePart.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    const rawYear = Number(dmy[3]);
    const year = dmy[3].length === 2 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;

    if (a > 12 && b > 12) {
      return {
        valid: false,
        iso: null,
        timestamp: null,
        ambiguous: false,
        ambiguousHint: null,
        reason: `Impossible calendar date "${datePart}": both day and month exceed 12.`,
        raw: original,
      };
    }

    if (a > 12 && b <= 12) {
      // Unambiguous DD/MM/YYYY
      if (!isValidCalendarDate(year, b, a)) {
        return {
          valid: false,
          iso: null,
          timestamp: null,
          ambiguous: false,
          ambiguousHint: null,
          reason: `Impossible calendar date "${datePart}" (DD/MM/YYYY).`,
          raw: original,
        };
      }
      return {
        valid: true,
        iso: toIsoDate(year, b, a),
        timestamp: Date.UTC(year, b - 1, a),
        ambiguous: false,
        ambiguousHint: null,
        reason: null,
        raw: original,
      };
    }

    if (b > 12 && a <= 12) {
      // Unambiguous MM/DD/YYYY
      if (!isValidCalendarDate(year, a, b)) {
        return {
          valid: false,
          iso: null,
          timestamp: null,
          ambiguous: false,
          ambiguousHint: null,
          reason: `Impossible calendar date "${datePart}" (MM/DD/YYYY).`,
          raw: original,
        };
      }
      return {
        valid: true,
        iso: toIsoDate(year, a, b),
        timestamp: Date.UTC(year, a - 1, b),
        ambiguous: false,
        ambiguousHint: null,
        reason: null,
        raw: original,
      };
    }

    // Both a and b are in 0..12
    const validAsDMY = isValidCalendarDate(year, b, a);
    const validAsMDY = isValidCalendarDate(year, a, b);
    if (!validAsDMY && !validAsMDY) {
      return {
        valid: false,
        iso: null,
        timestamp: null,
        ambiguous: false,
        ambiguousHint: null,
        reason: `Impossible calendar date "${datePart}".`,
        raw: original,
      };
    }

    const ambiguous = a !== b && validAsDMY && validAsMDY;
    const preferredMonth = validAsDMY ? b : a;
    const preferredDay = validAsDMY ? a : b;
    return {
      valid: true,
      iso: toIsoDate(year, preferredMonth, preferredDay),
      timestamp: Date.UTC(year, preferredMonth - 1, preferredDay),
      ambiguous,
      ambiguousHint: ambiguous
        ? `Could be ${toIsoDate(year, b, a)} (DD/MM) or ${toIsoDate(year, a, b)} (MM/DD)`
        : null,
      reason: null,
      raw: original,
    };
  }

  // 3. Named month: "17 Dec 2026" or "17-Dec-2026"
  const dMonY = datePart.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s,./-]+([A-Za-z]+)[\s,./-]+(\d{2}|\d{4})$/i);
  if (dMonY) {
    const day = Number(dMonY[1]);
    const month = MONTH_MAP[dMonY[2].toLowerCase()];
    const rawYear = Number(dMonY[3]);
    const year = dMonY[3].length === 2 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;
    if (!month) {
      return {
        valid: false,
        iso: null,
        timestamp: null,
        ambiguous: false,
        ambiguousHint: null,
        reason: `Unrecognized month name "${dMonY[2]}" in "${datePart}".`,
        raw: original,
      };
    }
    if (!isValidCalendarDate(year, month, day)) {
      return {
        valid: false,
        iso: null,
        timestamp: null,
        ambiguous: false,
        ambiguousHint: null,
        reason: `Impossible calendar date "${datePart}".`,
        raw: original,
      };
    }
    return {
      valid: true,
      iso: toIsoDate(year, month, day),
      timestamp: Date.UTC(year, month - 1, day),
      ambiguous: false,
      ambiguousHint: null,
      reason: null,
      raw: original,
    };
  }

  // 4. Named month: "Dec 17, 2026"
  const monDY = datePart.match(/^([A-Za-z]+)[\s,./-]+(\d{1,2})(?:st|nd|rd|th)?[\s,./-]+(\d{2}|\d{4})$/i);
  if (monDY) {
    const month = MONTH_MAP[monDY[1].toLowerCase()];
    const day = Number(monDY[2]);
    const rawYear = Number(monDY[3]);
    const year = monDY[3].length === 2 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;
    if (!month || !isValidCalendarDate(year, month, day)) {
      return {
        valid: false,
        iso: null,
        timestamp: null,
        ambiguous: false,
        ambiguousHint: null,
        reason: `Impossible calendar date "${datePart}".`,
        raw: original,
      };
    }
    return {
      valid: true,
      iso: toIsoDate(year, month, day),
      timestamp: Date.UTC(year, month - 1, day),
      ambiguous: false,
      ambiguousHint: null,
      reason: null,
      raw: original,
    };
  }

  return {
    valid: false,
    iso: null,
    timestamp: null,
    ambiguous: false,
    ambiguousHint: null,
    reason: `Unrecognized date format "${original}".`,
    raw: original,
  };
}

const SMALL_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const SCALE_WORDS: Record<string, number> = {
  hundred: 100,
  thousand: 1_000,
  lakh: 100_000,
  lac: 100_000,
  lakhs: 100_000,
  lacs: 100_000,
  million: 1_000_000,
  crore: 10_000_000,
  crores: 10_000_000,
  billion: 1_000_000_000,
};

/**
 * Parses English / Indian-style currency amounts in words (e.g.
 * "Ten Thousand Only", "One Lakh Twenty Five Thousand Five Hundred",
 * "Nine thousand five hundred and 50/100").
 * Returns null if the string cannot be reliably parsed as a numeric amount.
 */
export function parseAmountInWords(raw: string | null | undefined): number | null {
  if (!raw) return null;
  let cleaned = raw
    .toLowerCase()
    .replace(/\b(rupees?|dollars?|euros?|pounds?|inr|usd|eur|gbp|rs\.?|only|exact|sum of|amount in words|total in words|in words)\b/g, " ")
    .replace(/[-:,;()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  // Handle cents/paise fraction like "and 50/100"
  let fraction = 0;
  const fracMatch = cleaned.match(/\b(\d{1,2})\s*\/\s*100\b/);
  if (fracMatch) {
    fraction = Number(fracMatch[1]) / 100;
    cleaned = cleaned.replace(fracMatch[0], " ");
  }

  // Handle trailing "and X paise/cents"
  const subUnitMatch = cleaned.match(/\b([a-z\s]+)\s+(paise|paisa|cents?)\b/);
  if (subUnitMatch) {
    const subVal = parseAmountInWords(subUnitMatch[1]);
    if (subVal !== null && subVal >= 0 && subVal < 100) {
      fraction = subVal / 100;
      cleaned = cleaned.replace(subUnitMatch[0], " ");
    }
  }

  const tokens = cleaned
    .split(/\s+/)
    .filter((t) => t && t !== "and" && t !== "&");

  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  let recognizedCount = 0;

  for (const token of tokens) {
    if (token in SMALL_WORDS) {
      current += SMALL_WORDS[token];
      recognizedCount += 1;
    } else if (token === "hundred") {
      current = (current === 0 ? 1 : current) * 100;
      recognizedCount += 1;
    } else if (token in SCALE_WORDS) {
      const scale = SCALE_WORDS[token];
      total += (current === 0 ? 1 : current) * scale;
      current = 0;
      recognizedCount += 1;
    } else if (/^\d+$/.test(token)) {
      current += Number(token);
      recognizedCount += 1;
    }
  }

  if (recognizedCount === 0) return null;
  const result = total + current + fraction;
  return result > 0 ? Number(result.toFixed(2)) : null;
}

function detectNonPdfFormat(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "JPEG image (.jpg)";
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "PNG image (.png)";
  }
  if (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04
  ) {
    return "ZIP / Office document (.docx/.xlsx/.zip)";
  }
  if (buf.length >= 6) {
    const ascii6 = buf.subarray(0, 6).toString("ascii");
    if (ascii6 === "GIF87a" || ascii6 === "GIF89a") return "GIF image (.gif)";
  }
  if (buf.length >= 12) {
    const riff = buf.subarray(0, 4).toString("ascii");
    const webp = buf.subarray(8, 12).toString("ascii");
    if (riff === "RIFF" && webp === "WEBP") return "WebP image (.webp)";
  }
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return "BMP image (.bmp)";
  }
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) {
    return "Windows executable (.exe)";
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "RIFF") {
    return "RIFF media file (.wav/.avi)";
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "ID3\x03") {
    return "MP3 audio (.mp3)";
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "OggS") {
    return "OGG audio (.ogg)";
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "fLaC") {
    return "FLAC audio (.flac)";
  }
  // Plain text / HTML / JSON masquerading as PDF
  const headText = buf.subarray(0, Math.min(buf.length, 64)).toString("utf8").trim();
  if (headText.startsWith("{") || headText.startsWith("[")) return "JSON text";
  if (/^<!doctype html|^<html/i.test(headText)) return "HTML document";
  return null;
}

/**
 * Performs fast binary-level safety & integrity checks on a PDF Buffer
 * before sending it to the Gemini multimodal API.
 */
export function detectPdfBufferIssues(
  buf: Buffer,
  fileName: string
): PdfBufferCheckResult {
  if (!buf || buf.length === 0) {
    return {
      valid: false,
      status: "empty",
      detectedFormat: null,
      pdfVersion: null,
      message: `The uploaded file "${fileName}" is empty (0 bytes). Please upload a valid PDF document.`,
    };
  }

  // Per PDF spec, %PDF- header must appear within the first 1024 bytes
  const headerSlice = buf.subarray(0, Math.min(buf.length, 1024)).toString("latin1");
  const magicIdx = headerSlice.indexOf("%PDF-");

  if (magicIdx === -1) {
    const detectedFormat = detectNonPdfFormat(buf);
    return {
      valid: false,
      status: "invalid_magic_bytes",
      detectedFormat,
      pdfVersion: null,
      message: detectedFormat
        ? `Invalid PDF header: "${fileName}" does not contain the %PDF- signature. It appears to be a ${detectedFormat} renamed to .pdf.`
        : `Invalid PDF header: "${fileName}" does not start with the %PDF- magic bytes. It may be corrupted or have a mismatched file extension.`,
    };
  }

  const versionMatch = headerSlice.slice(magicIdx).match(/^%PDF-(\d+\.\d+)/);
  const pdfVersion = versionMatch ? versionMatch[1] : null;

  // Scan binary as latin1 for structural markers
  const fullLatin1 = buf.toString("latin1");

  // Detect PDF encryption dictionary references cleanly (avoid plain words inside text)
  const hasEncryptRef =
    /\/Encrypt\s+\d+\s+\d+\s+R\b/.test(fullLatin1) ||
    /\/Encrypt\s*<<[\s\S]{0,400}\/Filter\s*\//.test(fullLatin1);

  if (hasEncryptRef) {
    return {
      valid: false,
      status: "encrypted",
      detectedFormat: "Encrypted PDF",
      pdfVersion,
      message: `Password-protected / encrypted PDF detected ("${fileName}"). Remove the password lock before uploading so NEXORA can extract and verify its content.`,
    };
  }

  // Basic structural corruption checks
  const tailSlice = buf.subarray(Math.max(0, buf.length - 4096)).toString("latin1");
  const hasEof = tailSlice.includes("%%EOF");
  const hasPdfObjects =
    /\d+\s+\d+\s+obj\b/.test(fullLatin1) && fullLatin1.includes("endobj");
  const hasXrefOrStream =
    fullLatin1.includes("xref") || fullLatin1.includes("/XRef") || fullLatin1.includes("startxref");

  if (buf.length < 32 || !hasPdfObjects) {
    return {
      valid: false,
      status: "corrupted",
      detectedFormat: "Corrupted PDF",
      pdfVersion,
      message: `Corrupted PDF structure in "${fileName}": missing valid PDF object definitions. Please re-export or repair the PDF and try again.`,
    };
  }

  if (!hasEof || !hasXrefOrStream) {
    return {
      valid: false,
      status: "corrupted",
      detectedFormat: "Truncated / Corrupted PDF",
      pdfVersion,
      message: `Truncated or corrupted PDF "${fileName}": missing end-of-file (%%EOF) or cross-reference table.`,
    };
  }

  return {
    valid: true,
    status: "ok",
    detectedFormat: `PDF ${pdfVersion ?? "document"}`,
    pdfVersion,
    message: null,
  };
}
