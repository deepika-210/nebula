import {
  extractCurrencySymbol,
  parseAmountInWords,
  parseAndValidateDate,
  parseNormalizedNumber,
  type PdfFileStatus,
} from "@/lib/verification/normalizers";

export interface PdfRawLine {
  page: number;
  line_number: number;
  text: string;
}

export interface PdfStructuredField {
  label: string;
  value: string | null;
  line_number: number;
  page: number;
  confidence: number;
  source_text?: string;
  missing_reason?: string | null;
}

export interface PdfLineItem {
  item: string;
  qty: number;
  unit_price?: number | null;
  amount: number;
  raw_amount?: string | null;
  confidence: number;
  line_number: number;
  page: number;
  merged_from_pages?: number[];
  source_text?: string;
}

export type PdfPageClassification =
  | "document"
  | "blank"
  | "separator"
  | "terms_and_conditions"
  | "non_document";

export interface PdfPageMeta {
  page: number;
  type: PdfPageClassification;
  orientation?: "portrait" | "landscape";
  notes?: string;
}

export type PdfIssueType =
  | "missing_field"
  | "math_mismatch"
  | "duplicate_item"
  | "cross_page_conflict"
  | "amount_words_mismatch"
  | "date_conflict"
  | "invalid_date"
  | "ambiguous_date"
  | "unreadable_line"
  | "low_confidence"
  | "file_error";

export type PdfResolutionStatus = "Auto-Corrected" | "Needs Manual Review";

export interface PdfVerificationIssue {
  type: PdfIssueType;
  field: string;
  expected: string | null;
  found: string | null;
  message: string;
  page: number;
  line_number: number;
  source_text: string;
  resolution_status?: PdfResolutionStatus;
}

export interface PdfNormalizedSummary {
  currency: string | null;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  grand_total: number | null;
  amount_paid: number | null;
  change_or_balance: number | null;
  amount_in_words: string | null;
  amount_in_words_numeric: number | null;
}

export interface PdfExtractionInput {
  raw_lines: PdfRawLine[];
  structured_fields: PdfStructuredField[];
  line_items: PdfLineItem[];
  page_metadata?: PdfPageMeta[];
  amount_in_words?: string | null;
  doc_type?: string | null;
  merchant: string | null;
  date: string | null;
  billNo: string | null;
  currency: string | null;
  subtotal: number | null;
  tax: number | null;
  discount?: number | null;
  total: number | null;
  summary: string;
  accuracy: number;
  page_count: number;
  file_status?: PdfFileStatus;
  file_error?: string | null;
  unreadable_lines?: Array<{
    page: number;
    line_number: number;
    text: string;
    reason?: string;
  }>;
}

export interface PdfVerificationResult {
  raw_text: string;
  raw_lines: PdfRawLine[];
  structured_fields: PdfStructuredField[];
  line_items: PdfLineItem[];
  page_metadata: PdfPageMeta[];
  normalized_summary: PdfNormalizedSummary;
  doc_type: string | null;
  merchant: string | null;
  date: string | null;
  billNo: string | null;
  currency: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  summary: string;
  accuracy: number;
  page_count: number;
  file_status: PdfFileStatus;
  file_error: string | null;
  validation_status: "PASSED" | "FAILED";
  issues: PdfVerificationIssue[];
}

export const LOW_CONFIDENCE_THRESHOLD = 75;

export function getIssueResolutionStatus(
  issue: PdfVerificationIssue
): PdfResolutionStatus {
  if (
    issue.resolution_status === "Auto-Corrected" ||
    issue.resolution_status === "Needs Manual Review"
  ) {
    return issue.resolution_status;
  }
  if (
    issue.type === "math_mismatch" &&
    issue.expected !== null &&
    issue.expected.trim().length > 0
  ) {
    return "Auto-Corrected";
  }
  return "Needs Manual Review";
}

function findLineText(
  rawLines: PdfRawLine[],
  page: number,
  lineNumber: number,
  fallback: string
): string {
  const exact = rawLines.find(
    (l) => l.page === page && l.line_number === lineNumber
  );
  if (exact) return exact.text;
  const byLine = rawLines.find((l) => l.line_number === lineNumber);
  if (byLine) return byLine.text;
  return fallback;
}

function isGarbledText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.includes("\uFFFD")) return true;
  if (/\?{3,}|#{3,}|~{3,}|\*{3,}/.test(trimmed)) return true;
  const nonSpace = trimmed.replace(/\s+/g, "");
  if (nonSpace.length >= 6) {
    const weirdCount = (
      nonSpace.match(/[^a-zA-Z0-9.,:/\-()$₹€£¥%&@#+=_'";\[\]{}]/g) ?? []
    ).length;
    if (weirdCount / nonSpace.length > 0.35) return true;
  }
  return false;
}

function fmtNum(n: number): string {
  return Number.isInteger(n)
    ? n.toLocaleString("en-US")
    : n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}

function normalizeItemKey(item: string): string {
  return item
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const DATE_LABEL_REGEX =
  /\b(date|due|expiry|valid\s+until|deadline|check[\s-]?in|check[\s-]?out|start\s+date|end\s+date|issued|billed|invoice\s+dt|receipt\s+dt)\b/i;

const ISSUE_DATE_REGEX =
  /^(issue\s*date|invoice\s*date|receipt\s*date|bill\s*date|date\s*issued|date\s*of\s*issue|transaction\s*date|payment\s*date|date)$/i;

const DUE_DATE_REGEX =
  /^(due\s*date|payment\s*due|last\s*date|expiry\s*date|valid\s*until|deadline)$/i;

const CHECKIN_DATE_REGEX = /^(check[\s-]?in(\s*date)?|arrival(\s*date)?|start\s*date|from\s*date|period\s*from)$/i;
const CHECKOUT_DATE_REGEX = /^(check[\s-]?out(\s*date)?|departure(\s*date)?|end\s*date|to\s*date|period\s*to)$/i;

const TOTAL_LABEL_REGEX =
  /^(grand\s*total|total\s*amount|total\s*payable|total\s*due|total\s*fees?|total\s*sales|net\s*total|amount\s*payable|net\s*payable|total)$/i;
const SUBTOTAL_LABEL_REGEX = /^(sub\s*-?\s*total|taxable\s*amount|base\s*total)$/i;
const TAX_LABEL_REGEX = /^(tax|total\s*tax|gst|cgst\+sgst|vat|sales\s*tax)$/i;
const DISCOUNT_LABEL_REGEX = /^(discount|concession|waiver|less\s*discount|promo\s*discount)$/i;
const PAID_LABEL_REGEX =
  /^(cash\s*paid|amount\s*paid|total\s*paid|cash\s*tendered|tendered|paid\s*amount|cash|paid)$/i;
const CHANGE_LABEL_REGEX = /^(change|balance\s*returned|change\s*due|cash\s*back)$/i;
const BALANCE_DUE_LABEL_REGEX = /^(balance\s*due|remaining\s*balance|amount\s*due|due\s*balance)$/i;
const AMOUNT_WORDS_LABEL_REGEX = /^(amount\s*in\s*words|total\s*in\s*words|sum\s*in\s*words|rupees\s*in\s*words|in\s*words)$/i;

/**
 * Dynamic Week 2 verification engine for extracted PDF documents.
 * Applies US/EU/currency/credit number normalization and safe calendar date
 * validation before executing deterministic checks:
 * 1. Missing/blank required fields (with anti-hallucination reasons).
 * 2. Low-confidence fields & line items (< 75%).
 * 3. Math checks (qty * unit_price, sum(line_items) vs subtotal, subtotal + tax - discount vs total, paid - total vs change/balance).
 * 4. Cross-field & duplicate checks (duplicate line items, conflicting totals across pages, numeric vs amount-in-words).
 * 5. Logic & date checks (impossible dates, ambiguous dates, Issue > Due, Check-in > Check-out, invalid future dates).
 * 6. Unreadable/garbled lines.
 */
export function verifyPdfExtraction(
  input: PdfExtractionInput
): PdfVerificationResult {
  const rawLines = input.raw_lines;
  const fields = input.structured_fields;
  const items = input.line_items;
  const issues: PdfVerificationIssue[] = [];
  const seenKeys = new Set<string>();

  const pushIssue = (issue: PdfVerificationIssue) => {
    const key = `${issue.type}|${issue.page}|${issue.line_number}|${issue.field.toLowerCase()}|${issue.found ?? ""}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    issues.push(issue);
  };

  // Detect currency across explicit currency, totals, fields, and line items
  let detectedCurrency =
    extractCurrencySymbol(input.currency) ||
    (input.currency?.trim() ? input.currency.trim() : null);

  if (!detectedCurrency) {
    for (const f of fields) {
      const c = extractCurrencySymbol(f.value) || extractCurrencySymbol(f.source_text);
      if (c) {
        detectedCurrency = c;
        break;
      }
    }
  }
  if (!detectedCurrency) {
    for (const it of items) {
      const c = extractCurrencySymbol(it.raw_amount) || extractCurrencySymbol(it.source_text);
      if (c) {
        detectedCurrency = c;
        break;
      }
    }
  }

  // 1. Missing / blank fields & low-confidence fields (< 75%)
  for (const field of fields) {
    const valStr = field.value === null || field.value === undefined ? "" : String(field.value).trim();
    const isBlank =
      !valStr ||
      /^(null|n\/a|none|-+|—+|–+|_+|\.{3,}|\[blank\]|\[missing\])$/i.test(valStr);

    const source =
      field.source_text?.trim() ||
      findLineText(rawLines, field.page, field.line_number, `${field.label}:`);

    if (isBlank) {
      const reasonSuffix = field.missing_reason?.trim()
        ? ` Reason: ${field.missing_reason.trim()}.`
        : "";
      pushIssue({
        type: "missing_field",
        field: field.label,
        expected: "Non-empty value",
        found: valStr || "(blank / missing)",
        message: `Field "${field.label}" is present in the document but its value is blank, illegible, or missing.${reasonSuffix}`,
        page: field.page,
        line_number: field.line_number,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
      continue;
    }

    if (field.confidence > 0 && field.confidence < LOW_CONFIDENCE_THRESHOLD) {
      pushIssue({
        type: "low_confidence",
        field: field.label,
        expected: `>= ${LOW_CONFIDENCE_THRESHOLD}% confidence`,
        found: `${field.confidence}%`,
        message: `Field "${field.label}" has low extraction confidence (${field.confidence}%) and requires manual verification.`,
        page: field.page,
        line_number: field.line_number,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
    }
  }

  const findFieldByRegex = (regex: RegExp) =>
    fields.find((f) => regex.test(f.label.trim()) && f.value !== null && f.value.trim() !== "");

  const findAllFieldsByRegex = (regex: RegExp) =>
    fields.filter((f) => regex.test(f.label.trim()) && f.value !== null && f.value.trim() !== "");

  const totalField = findFieldByRegex(TOTAL_LABEL_REGEX);
  const subtotalField = findFieldByRegex(SUBTOTAL_LABEL_REGEX);
  const taxField = findFieldByRegex(TAX_LABEL_REGEX);
  const discountField = findFieldByRegex(DISCOUNT_LABEL_REGEX);
  const paidField = findFieldByRegex(PAID_LABEL_REGEX);
  const changeField = findFieldByRegex(CHANGE_LABEL_REGEX);
  const balanceDueField = findFieldByRegex(BALANCE_DUE_LABEL_REGEX);
  const amountWordsField = findFieldByRegex(AMOUNT_WORDS_LABEL_REGEX);

  const totalVal =
    input.total !== null && input.total !== undefined
      ? input.total
      : totalField
        ? parseNormalizedNumber(totalField.value).value
        : null;
  const subtotalVal =
    input.subtotal !== null && input.subtotal !== undefined
      ? input.subtotal
      : subtotalField
        ? parseNormalizedNumber(subtotalField.value).value
        : null;

  // Sum multiple tax lines (e.g. CGST + SGST) if no single combined tax was provided
  const taxFields = findAllFieldsByRegex(/^(tax|total\s*tax|gst|cgst|sgst|igst|vat|sales\s*tax)$/i);
  const combinedTaxFromFields =
    taxFields.length > 1
      ? taxFields.reduce(
          (sum, f) => sum + (parseNormalizedNumber(f.value).value ?? 0),
          0
        )
      : taxField
        ? parseNormalizedNumber(taxField.value).value
        : null;
  const taxVal =
    input.tax !== null && input.tax !== undefined
      ? input.tax
      : combinedTaxFromFields;

  const discountVal =
    input.discount !== null && input.discount !== undefined
      ? Math.abs(input.discount)
      : discountField
        ? Math.abs(parseNormalizedNumber(discountField.value).value ?? 0)
        : 0;

  const paidVal = paidField ? parseNormalizedNumber(paidField.value).value : null;
  const changeVal = changeField ? parseNormalizedNumber(changeField.value).value : null;
  const balanceDueVal = balanceDueField
    ? parseNormalizedNumber(balanceDueField.value).value
    : null;

  // 2a. Line-item math check: qty * unit_price != line_total
  for (const item of items) {
    if (
      typeof item.unit_price === "number" &&
      Number.isFinite(item.unit_price) &&
      typeof item.qty === "number" &&
      Number.isFinite(item.qty) &&
      item.qty > 0
    ) {
      const expectedLineTotal = Number((item.qty * item.unit_price).toFixed(2));
      if (Math.abs(expectedLineTotal - item.amount) > 0.05) {
        const source =
          item.source_text?.trim() ||
          findLineText(rawLines, item.page, item.line_number, item.item);
        pushIssue({
          type: "math_mismatch",
          field: `Line Item: ${item.item}`,
          expected: fmtNum(expectedLineTotal),
          found: fmtNum(item.amount),
          message: `Qty (${item.qty}) x Unit Price (${fmtNum(item.unit_price)}) = ${fmtNum(expectedLineTotal)}, which does not match line total (${fmtNum(item.amount)}).`,
          page: item.page,
          line_number: item.line_number,
          source_text: source,
          resolution_status: "Auto-Corrected",
        });
      }
    }
  }

  // 2b. sum(line_items) != subtotal (when both exist)
  const itemsSum =
    items.length > 0
      ? Number(items.reduce((sum, it) => sum + (it.amount || 0), 0).toFixed(2))
      : null;

  if (itemsSum !== null && subtotalVal !== null) {
    if (Math.abs(itemsSum - subtotalVal) > 0.05) {
      const targetPage = subtotalField?.page ?? items[0].page;
      const targetLine = subtotalField?.line_number ?? items[items.length - 1].line_number;
      const source =
        subtotalField?.source_text?.trim() ||
        findLineText(
          rawLines,
          targetPage,
          targetLine,
          `Subtotal: ${fmtNum(subtotalVal)}`
        );
      pushIssue({
        type: "math_mismatch",
        field: subtotalField?.label ?? "Subtotal",
        expected: fmtNum(itemsSum),
        found: fmtNum(subtotalVal),
        message: `Sum of ${items.length} line item(s) (${fmtNum(itemsSum)}) does not match printed Subtotal (${fmtNum(subtotalVal)}).`,
        page: targetPage,
        line_number: targetLine,
        source_text: source,
        resolution_status: "Auto-Corrected",
      });
    }
  }

  // 2c. subtotal + tax - discount != grand_total (or sum(line_items) + tax - discount != grand_total)
  if (totalVal !== null) {
    if (subtotalVal !== null && (taxVal !== null || discountVal > 0)) {
      const expectedTotal = Number(
        (subtotalVal + (taxVal ?? 0) - discountVal).toFixed(2)
      );
      if (Math.abs(expectedTotal - totalVal) > 0.05) {
        const targetPage = totalField?.page ?? subtotalField?.page ?? 1;
        const targetLine =
          totalField?.line_number ?? subtotalField?.line_number ?? 1;
        const source =
          totalField?.source_text?.trim() ||
          findLineText(
            rawLines,
            targetPage,
            targetLine,
            `Total: ${fmtNum(totalVal)}`
          );
        pushIssue({
          type: "math_mismatch",
          field: totalField?.label ?? "Total",
          expected: fmtNum(expectedTotal),
          found: fmtNum(totalVal),
          message: `Subtotal (${fmtNum(subtotalVal)})${taxVal !== null ? ` + Tax (${fmtNum(taxVal)})` : ""}${discountVal > 0 ? ` - Discount (${fmtNum(discountVal)})` : ""} = ${fmtNum(expectedTotal)}, which does not match printed Total (${fmtNum(totalVal)}).`,
          page: targetPage,
          line_number: targetLine,
          source_text: source,
          resolution_status: "Auto-Corrected",
        });
      }
    } else if (itemsSum !== null) {
      const expectedFromItems = Number(
        (itemsSum + (taxVal ?? 0) - discountVal).toFixed(2)
      );
      const directDiff = Math.abs(itemsSum - totalVal);
      const adjustedDiff = Math.abs(expectedFromItems - totalVal);
      if (directDiff > 0.05 && adjustedDiff > 0.05) {
        const targetPage = totalField?.page ?? items[0].page;
        const targetLine =
          totalField?.line_number ?? items[items.length - 1].line_number;
        const source =
          totalField?.source_text?.trim() ||
          findLineText(
            rawLines,
            targetPage,
            targetLine,
            `Total: ${fmtNum(totalVal)}`
          );
        pushIssue({
          type: "math_mismatch",
          field: totalField?.label ?? "Total",
          expected: fmtNum(
            taxVal !== null || discountVal > 0 ? expectedFromItems : itemsSum
          ),
          found: fmtNum(totalVal),
          message: `Sum of ${items.length} itemized row(s) (${fmtNum(itemsSum)}${taxVal !== null ? ` + Tax ${fmtNum(taxVal)}` : ""}${discountVal > 0 ? ` - Discount ${fmtNum(discountVal)}` : ""}) does not match printed Total (${fmtNum(totalVal)}).`,
          page: targetPage,
          line_number: targetLine,
          source_text: source,
          resolution_status: "Auto-Corrected",
        });
      }
    }
  }

  // 2d. amount_paid - grand_total != change / balance_due
  if (paidVal !== null && totalVal !== null) {
    if (changeVal !== null && changeField) {
      const expectedChange = Number((paidVal - totalVal).toFixed(2));
      if (Math.abs(expectedChange - changeVal) > 0.05) {
        const source =
          changeField.source_text?.trim() ||
          findLineText(
            rawLines,
            changeField.page,
            changeField.line_number,
            `${changeField.label}: ${changeField.value}`
          );
        pushIssue({
          type: "math_mismatch",
          field: changeField.label,
          expected: fmtNum(expectedChange),
          found: fmtNum(changeVal),
          message: `Amount Paid (${fmtNum(paidVal)}) - Total (${fmtNum(totalVal)}) = ${fmtNum(expectedChange)}, which does not match printed ${changeField.label} (${fmtNum(changeVal)}).`,
          page: changeField.page,
          line_number: changeField.line_number,
          source_text: source,
          resolution_status: "Auto-Corrected",
        });
      }
    }
    if (balanceDueVal !== null && balanceDueField) {
      const expectedBalance = Number(Math.max(0, totalVal - paidVal).toFixed(2));
      if (Math.abs(expectedBalance - balanceDueVal) > 0.05) {
        const source =
          balanceDueField.source_text?.trim() ||
          findLineText(
            rawLines,
            balanceDueField.page,
            balanceDueField.line_number,
            `${balanceDueField.label}: ${balanceDueField.value}`
          );
        pushIssue({
          type: "math_mismatch",
          field: balanceDueField.label,
          expected: fmtNum(expectedBalance),
          found: fmtNum(balanceDueVal),
          message: `Total (${fmtNum(totalVal)}) - Amount Paid (${fmtNum(paidVal)}) = ${fmtNum(expectedBalance)}, which does not match printed ${balanceDueField.label} (${fmtNum(balanceDueVal)}).`,
          page: balanceDueField.page,
          line_number: balanceDueField.line_number,
          source_text: source,
          resolution_status: "Auto-Corrected",
        });
      }
    }
  }

  // 3a. Duplicate line items check
  const seenItems = new Map<string, PdfLineItem>();
  for (const item of items) {
    const sig = `${normalizeItemKey(item.item)}|${item.qty}|${item.amount.toFixed(2)}`;
    const prev = seenItems.get(sig);
    if (prev) {
      const source =
        item.source_text?.trim() ||
        findLineText(rawLines, item.page, item.line_number, item.item);
      pushIssue({
        type: "duplicate_item",
        field: item.item,
        expected: "Unique line item",
        found: `Duplicate of P${prev.page}:L${prev.line_number} (${fmtNum(item.amount)})`,
        message: `Possible duplicate line item "${item.item}" (qty ${item.qty}, amount ${fmtNum(item.amount)}) matches entry on Page ${prev.page}, Line ${prev.line_number}.`,
        page: item.page,
        line_number: item.line_number,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
    } else {
      seenItems.set(sig, item);
    }
  }

  // 3b. Conflicting Subtotal / Total values across pages (or repeated labels)
  const totalsGroups: Array<{ name: string; regex: RegExp }> = [
    { name: "Subtotal", regex: SUBTOTAL_LABEL_REGEX },
    { name: "Grand Total / Total", regex: TOTAL_LABEL_REGEX },
  ];
  for (const group of totalsGroups) {
    const matches = findAllFieldsByRegex(group.regex)
      .map((f) => ({ field: f, num: parseNormalizedNumber(f.value).value }))
      .filter((x): x is { field: PdfStructuredField; num: number } => x.num !== null);

    if (matches.length >= 2) {
      const first = matches[0];
      for (const other of matches.slice(1)) {
        if (Math.abs(other.num - first.num) > 0.05) {
          const source =
            other.field.source_text?.trim() ||
            findLineText(
              rawLines,
              other.field.page,
              other.field.line_number,
              `${other.field.label}: ${other.field.value}`
            );
          pushIssue({
            type: "cross_page_conflict",
            field: other.field.label,
            expected: `Consistent ${group.name} (${fmtNum(first.num)} on P${first.field.page}:L${first.field.line_number})`,
            found: `${fmtNum(other.num)} (P${other.field.page}:L${other.field.line_number})`,
            message: `Conflicting ${group.name} values: ${fmtNum(first.num)} (Page ${first.field.page}, Line ${first.field.line_number}) vs. ${fmtNum(other.num)} (Page ${other.field.page}, Line ${other.field.line_number}).`,
            page: other.field.page,
            line_number: other.field.line_number,
            source_text: source,
            resolution_status: "Needs Manual Review",
          });
        }
      }
    }
  }

  // 3c. Numeric Total vs. Amount in Words cross-check
  const amountWordsStr =
    (input.amount_in_words && input.amount_in_words.trim()) ||
    amountWordsField?.value ||
    null;
  const amountWordsNum = parseAmountInWords(amountWordsStr);

  if (amountWordsStr && amountWordsNum !== null && totalVal !== null) {
    if (Math.abs(amountWordsNum - totalVal) > 0.05) {
      const targetPage = amountWordsField?.page ?? totalField?.page ?? 1;
      const targetLine = amountWordsField?.line_number ?? totalField?.line_number ?? 1;
      const source =
        amountWordsField?.source_text?.trim() ||
        findLineText(rawLines, targetPage, targetLine, amountWordsStr);
      pushIssue({
        type: "amount_words_mismatch",
        field: amountWordsField?.label ?? "Amount in Words",
        expected: fmtNum(amountWordsNum),
        found: fmtNum(totalVal),
        message: `Numeric Total (${fmtNum(totalVal)}) conflicts with amount written in words ("${amountWordsStr}" = ${fmtNum(amountWordsNum)}).`,
        page: targetPage,
        line_number: targetLine,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
    }
  }

  // 4. Date validation (impossible dates, ambiguous dates, Issue > Due, Check-in > Check-out, invalid future dates)
  const nowUtc = Date.now();
  const maxAllowedFutureMs = nowUtc + 24 * 60 * 60 * 1000; // allow 1-day timezone buffer

  for (const field of fields) {
    if (!field.value || !field.value.trim()) continue;
    if (!DATE_LABEL_REGEX.test(field.label)) continue;

    const normDate = parseAndValidateDate(field.value);
    const source =
      field.source_text?.trim() ||
      findLineText(
        rawLines,
        field.page,
        field.line_number,
        `${field.label}: ${field.value}`
      );

    if (!normDate.valid) {
      pushIssue({
        type: "invalid_date",
        field: field.label,
        expected: "Valid calendar date (YYYY-MM-DD / DD/MM/YYYY)",
        found: field.value,
        message: normDate.reason || `Invalid date "${field.value}" in field "${field.label}".`,
        page: field.page,
        line_number: field.line_number,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
      continue;
    }

    if (normDate.ambiguous) {
      pushIssue({
        type: "ambiguous_date",
        field: field.label,
        expected: "Unambiguous date format (e.g. YYYY-MM-DD or DD-MMM-YYYY)",
        found: field.value,
        message: `Ambiguous date "${field.value}" in "${field.label}": ${normDate.ambiguousHint}.`,
        page: field.page,
        line_number: field.line_number,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
    }

    // Issue/Receipt/Transaction/Payment dates should not be in the future
    if (
      ISSUE_DATE_REGEX.test(field.label.trim()) &&
      normDate.timestamp !== null &&
      normDate.timestamp > maxAllowedFutureMs
    ) {
      pushIssue({
        type: "date_conflict",
        field: field.label,
        expected: "On or before today's date",
        found: normDate.iso ?? field.value,
        message: `${field.label} (${field.value}) is set in the future and should be verified.`,
        page: field.page,
        line_number: field.line_number,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
    }
  }

  // Pairwise date ordering checks
  const datePairs: Array<{ startRegex: RegExp; endRegex: RegExp }> = [
    { startRegex: ISSUE_DATE_REGEX, endRegex: DUE_DATE_REGEX },
    { startRegex: CHECKIN_DATE_REGEX, endRegex: CHECKOUT_DATE_REGEX },
  ];

  for (const pair of datePairs) {
    const startField = findFieldByRegex(pair.startRegex);
    const endField = findFieldByRegex(pair.endRegex);
    if (!startField || !endField) continue;

    const startDate = parseAndValidateDate(startField.value);
    const endDate = parseAndValidateDate(endField.value);
    if (
      startDate.valid &&
      endDate.valid &&
      startDate.timestamp !== null &&
      endDate.timestamp !== null &&
      startDate.timestamp > endDate.timestamp
    ) {
      const startSrc =
        startField.source_text?.trim() ||
        findLineText(
          rawLines,
          startField.page,
          startField.line_number,
          `${startField.label}: ${startField.value}`
        );
      const endSrc =
        endField.source_text?.trim() ||
        findLineText(
          rawLines,
          endField.page,
          endField.line_number,
          `${endField.label}: ${endField.value}`
        );

      pushIssue({
        type: "date_conflict",
        field: startField.label,
        expected: `On or before ${endField.label} (${endField.value})`,
        found: String(startField.value),
        message: `${startField.label} (${startField.value}) is later than ${endField.label} (${endField.value}).`,
        page: startField.page,
        line_number: startField.line_number,
        source_text: startSrc,
        resolution_status: "Needs Manual Review",
      });

      pushIssue({
        type: "date_conflict",
        field: endField.label,
        expected: `On or after ${startField.label} (${startField.value})`,
        found: String(endField.value),
        message: `${endField.label} (${endField.value}) precedes ${startField.label} (${startField.value}).`,
        page: endField.page,
        line_number: endField.line_number,
        source_text: endSrc,
        resolution_status: "Needs Manual Review",
      });
    }
  }

  // 5. Unreadable / garbled lines (reported by Gemini or detected deterministically)
  for (const flagged of input.unreadable_lines ?? []) {
    const source =
      flagged.text?.trim() ||
      findLineText(rawLines, flagged.page, flagged.line_number, "");
    if (!source) continue;
    pushIssue({
      type: "unreadable_line",
      field: `Line ${flagged.line_number}`,
      expected: "Clear, legible text",
      found: source.slice(0, 80),
      message:
        flagged.reason?.trim() ||
        `Garbled or unreadable text detected on page ${flagged.page}, line ${flagged.line_number}.`,
      page: flagged.page,
      line_number: flagged.line_number,
      source_text: source,
      resolution_status: "Needs Manual Review",
    });
  }

  for (const line of rawLines) {
    if (isGarbledText(line.text)) {
      pushIssue({
        type: "unreadable_line",
        field: `Line ${line.line_number}`,
        expected: "Clear, legible text",
        found: line.text.slice(0, 80),
        message: `Potential disturbance or corrupted characters detected on page ${line.page}, line ${line.line_number}.`,
        page: line.page,
        line_number: line.line_number,
        source_text: line.text,
        resolution_status: "Needs Manual Review",
      });
    }
  }

  // 6. Low-confidence line items (< 75%)
  for (const item of items) {
    if (item.confidence > 0 && item.confidence < LOW_CONFIDENCE_THRESHOLD) {
      const source =
        item.source_text?.trim() ||
        findLineText(rawLines, item.page, item.line_number, item.item);
      pushIssue({
        type: "low_confidence",
        field: item.item,
        expected: `>= ${LOW_CONFIDENCE_THRESHOLD}% confidence`,
        found: `${item.confidence}%`,
        message: `Line item "${item.item}" has low OCR confidence (${item.confidence}%) and should be reviewed.`,
        page: item.page,
        line_number: item.line_number,
        source_text: source,
        resolution_status: "Needs Manual Review",
      });
    }
  }

  // Build normalized page metadata (ensuring every page number has an entry)
  const metaByPage = new Map<number, PdfPageMeta>();
  for (const pm of input.page_metadata ?? []) {
    if (pm.page >= 1) {
      metaByPage.set(pm.page, pm);
    }
  }
  const allPageCount = Math.max(1, input.page_count);
  for (let p = 1; p <= allPageCount; p += 1) {
    if (!metaByPage.has(p)) {
      const hasLines = rawLines.some((l) => l.page === p);
      metaByPage.set(p, {
        page: p,
        type: hasLines ? "document" : "blank",
        orientation: "portrait",
        notes: hasLines ? undefined : "No text detected on this page.",
      });
    }
  }
  const pageMetadata = Array.from(metaByPage.values()).sort(
    (a, b) => a.page - b.page
  );

  const rawText = rawLines
    .map((l) => `[P${l.page}:L${l.line_number}] ${l.text}`)
    .join("\n");

  const validationStatus: "PASSED" | "FAILED" =
    input.file_status && input.file_status !== "ok"
      ? "FAILED"
      : issues.length === 0
        ? "PASSED"
        : "FAILED";

  return {
    raw_text: rawText,
    raw_lines: rawLines,
    structured_fields: fields,
    line_items: items,
    page_metadata: pageMetadata,
    normalized_summary: {
      currency: detectedCurrency,
      subtotal: subtotalVal,
      tax: taxVal,
      discount: discountVal > 0 ? discountVal : null,
      grand_total: totalVal,
      amount_paid: paidVal,
      change_or_balance: changeVal ?? balanceDueVal,
      amount_in_words: amountWordsStr,
      amount_in_words_numeric: amountWordsNum,
    },
    doc_type: input.doc_type ?? null,
    merchant: input.merchant,
    date: input.date,
    billNo: input.billNo,
    currency: detectedCurrency,
    subtotal: subtotalVal,
    tax: taxVal,
    total: totalVal,
    summary: input.summary,
    accuracy: input.accuracy,
    page_count: allPageCount,
    file_status: input.file_status ?? "ok",
    file_error: input.file_error ?? null,
    validation_status: validationStatus,
    issues,
  };
}
