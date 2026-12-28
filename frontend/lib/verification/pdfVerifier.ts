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
}

export interface PdfLineItem {
  item: string;
  qty: number;
  amount: number;
  confidence: number;
  line_number: number;
  page: number;
  source_text?: string;
}

export type PdfIssueType =
  | "missing_field"
  | "math_mismatch"
  | "date_conflict"
  | "unreadable_line"
  | "low_confidence";

export interface PdfVerificationIssue {
  type: PdfIssueType;
  field: string;
  expected: string | null;
  found: string | null;
  message: string;
  page: number;
  line_number: number;
  source_text: string;
}

export interface PdfExtractionInput {
  raw_lines: PdfRawLine[];
  structured_fields: PdfStructuredField[];
  line_items: PdfLineItem[];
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
  validation_status: "PASSED" | "FAILED";
  issues: PdfVerificationIssue[];
}

function parseNumeric(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replace(/[^0-9.-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseDateValue(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Handle DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    // If first part > 12 it is unambiguously day-first; otherwise prefer DD/MM for receipts/fees
    const day = a > 12 ? a : b > 12 ? b : a;
    const month = a > 12 ? b : b > 12 ? a : b;
    const ms = Date.UTC(year, month - 1, day);
    if (!Number.isNaN(ms)) return ms;
  }

  // Handle YYYY-MM-DD
  const ymdMatch = trimmed.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (ymdMatch) {
    const ms = Date.UTC(
      Number(ymdMatch[1]),
      Number(ymdMatch[2]) - 1,
      Number(ymdMatch[3])
    );
    if (!Number.isNaN(ms)) return ms;
  }

  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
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
    const weirdCount = (nonSpace.match(/[^a-zA-Z0-9.,:/\-()$₹€£%&@#+=_'"]/g) ?? [])
      .length;
    if (weirdCount / nonSpace.length > 0.35) return true;
  }
  return false;
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/**
 * Dynamic Week 2 verification engine for extracted PDF documents.
 * Runs deterministic checks directly on extracted lines, fields, and item amounts:
 * 1. Missing/blank required fields (value === null or empty).
 * 2. Math mismatches (sum of line items != Total, Subtotal + Tax != Total, Cash - Total != Change).
 * 3. Logical date conflicts (Issue/Invoice/Bill Date > Due/Expiry Date).
 * 4. Garbled, unreadable, or low-confidence lines/fields.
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
    const key = `${issue.type}|${issue.page}|${issue.line_number}|${issue.field.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    issues.push(issue);
  };

  // 1. Missing / null / blank fields actually printed with an empty value (e.g., "Roll Number: ")
  for (const field of fields) {
    const isBlank =
      field.value === null ||
      field.value === undefined ||
      String(field.value).trim() === "" ||
      /^(null|n\/a|none|-|—)$/i.test(String(field.value).trim());

    const source =
      field.source_text?.trim() ||
      findLineText(rawLines, field.page, field.line_number, `${field.label}:`);

    if (isBlank) {
      pushIssue({
        type: "missing_field",
        field: field.label,
        expected: "Non-empty value",
        found: "(blank / missing)",
        message: `Field "${field.label}" is present in the document but its value is blank or missing.`,
        page: field.page,
        line_number: field.line_number,
        source_text: source,
      });
      continue;
    }

    // 4a. Low-confidence extracted field
    if (field.confidence > 0 && field.confidence < 70) {
      pushIssue({
        type: "low_confidence",
        field: field.label,
        expected: "≥ 70% confidence",
        found: `${field.confidence}%`,
        message: `Field "${field.label}" has low extraction confidence (${field.confidence}%) and should be reviewed.`,
        page: field.page,
        line_number: field.line_number,
        source_text: source,
      });
    }
  }

  // 2. Math mismatches
  const findFieldByRegex = (regex: RegExp) =>
    fields.find((f) => regex.test(f.label) && f.value !== null);

  const totalField = findFieldByRegex(
    /^(grand total|total amount|total payable|total due|total fees?|total sales|net total|total)$/i
  );
  const subtotalField = findFieldByRegex(/^(sub\s*total|subtotal)$/i);
  const taxField = findFieldByRegex(/^(tax|gst|vat|sales tax)$/i);
  const discountField = findFieldByRegex(/^(discount|concession|waiver)$/i);
  const cashPaidField = findFieldByRegex(
    /^(cash paid|amount paid|cash tendered|cash|paid)$/i
  );
  const changeField = findFieldByRegex(/^(change|balance returned|change due)$/i);

  const totalVal =
    input.total ?? (totalField ? parseNumeric(totalField.value) : null);
  const subtotalVal =
    input.subtotal ?? (subtotalField ? parseNumeric(subtotalField.value) : null);
  const taxVal = input.tax ?? (taxField ? parseNumeric(taxField.value) : null);
  const discountVal = discountField ? parseNumeric(discountField.value) : 0;

  // 2a. Sum of line items vs printed Total (or Subtotal)
  if (items.length > 0 && totalVal !== null) {
    const itemsSum = items.reduce((sum, it) => sum + (it.amount || 0), 0);
    const expectedFromItems =
      itemsSum + (taxVal ?? 0) - (discountVal ?? 0);
    const directDiff = Math.abs(itemsSum - totalVal);
    const adjustedDiff = Math.abs(expectedFromItems - totalVal);

    if (directDiff > 0.05 && adjustedDiff > 0.05) {
      const targetPage = totalField?.page ?? items[0].page;
      const targetLine = totalField?.line_number ?? items[items.length - 1].line_number;
      const source =
        totalField?.source_text?.trim() ||
        findLineText(rawLines, targetPage, targetLine, `Total: ${fmtNum(totalVal)}`);
      pushIssue({
        type: "math_mismatch",
        field: totalField?.label ?? "Total",
        expected: fmtNum(
          taxVal !== null || (discountVal ?? 0) > 0
            ? expectedFromItems
            : itemsSum
        ),
        found: fmtNum(totalVal),
        message: `Sum of ${items.length} itemized row(s) (${fmtNum(itemsSum)}${taxVal ? ` + tax ${fmtNum(taxVal)}` : ""}${discountVal ? ` - discount ${fmtNum(discountVal)}` : ""}) does not match printed Total (${fmtNum(totalVal)}).`,
        page: targetPage,
        line_number: targetLine,
        source_text: source,
      });
    }
  } else if (subtotalVal !== null && taxVal !== null && totalVal !== null) {
    // 2b. Subtotal + Tax (- Discount) vs Total
    const expected = subtotalVal + taxVal - (discountVal ?? 0);
    if (Math.abs(expected - totalVal) > 0.05) {
      const targetPage = totalField?.page ?? subtotalField?.page ?? 1;
      const targetLine = totalField?.line_number ?? subtotalField?.line_number ?? 1;
      const source =
        totalField?.source_text?.trim() ||
        findLineText(rawLines, targetPage, targetLine, `Total: ${fmtNum(totalVal)}`);
      pushIssue({
        type: "math_mismatch",
        field: totalField?.label ?? "Total",
        expected: fmtNum(expected),
        found: fmtNum(totalVal),
        message: `Subtotal (${fmtNum(subtotalVal)}) + Tax (${fmtNum(taxVal)})${discountVal ? ` - Discount (${fmtNum(discountVal)})` : ""} = ${fmtNum(expected)}, which does not match printed Total (${fmtNum(totalVal)}).`,
        page: targetPage,
        line_number: targetLine,
        source_text: source,
      });
    }
  }

  // 2c. Cash Paid - Total vs Change
  if (cashPaidField && changeField && totalVal !== null) {
    const cashVal = parseNumeric(cashPaidField.value);
    const changeVal = parseNumeric(changeField.value);
    if (cashVal !== null && changeVal !== null) {
      const expectedChange = cashVal - totalVal;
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
          message: `Paid (${fmtNum(cashVal)}) - Total (${fmtNum(totalVal)}) = ${fmtNum(expectedChange)}, which does not match printed ${changeField.label} (${fmtNum(changeVal)}).`,
          page: changeField.page,
          line_number: changeField.line_number,
          source_text: source,
        });
      }
    }
  }

  // 3. Logical / Date conflicts (Issue Date > Due Date)
  const issueDateField = findFieldByRegex(
    /^(issue date|invoice date|receipt date|bill date|date issued|date)$/i
  );
  const dueDateField = findFieldByRegex(
    /^(due date|payment due|last date|expiry date|valid until|deadline)$/i
  );
  if (issueDateField && dueDateField) {
    const issueMs = parseDateValue(issueDateField.value);
    const dueMs = parseDateValue(dueDateField.value);
    if (issueMs !== null && dueMs !== null && issueMs > dueMs) {
      const issueSrc =
        issueDateField.source_text?.trim() ||
        findLineText(
          rawLines,
          issueDateField.page,
          issueDateField.line_number,
          `${issueDateField.label}: ${issueDateField.value}`
        );
      const dueSrc =
        dueDateField.source_text?.trim() ||
        findLineText(
          rawLines,
          dueDateField.page,
          dueDateField.line_number,
          `${dueDateField.label}: ${dueDateField.value}`
        );

      pushIssue({
        type: "date_conflict",
        field: issueDateField.label,
        expected: `On or before ${dueDateField.label} (${dueDateField.value})`,
        found: String(issueDateField.value),
        message: `${issueDateField.label} (${issueDateField.value}) is later than ${dueDateField.label} (${dueDateField.value}).`,
        page: issueDateField.page,
        line_number: issueDateField.line_number,
        source_text: issueSrc,
      });

      pushIssue({
        type: "date_conflict",
        field: dueDateField.label,
        expected: `On or after ${issueDateField.label} (${issueDateField.value})`,
        found: String(dueDateField.value),
        message: `${dueDateField.label} (${dueDateField.value}) precedes ${issueDateField.label} (${issueDateField.value}).`,
        page: dueDateField.page,
        line_number: dueDateField.line_number,
        source_text: dueSrc,
      });
    }
  }

  // 4b. Unreadable / garbled lines reported by Gemini or detected deterministically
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
      });
    }
  }

  // 4c. Low-confidence line items
  for (const item of items) {
    if (item.confidence > 0 && item.confidence < 70) {
      const source =
        item.source_text?.trim() ||
        findLineText(rawLines, item.page, item.line_number, item.item);
      pushIssue({
        type: "low_confidence",
        field: item.item,
        expected: "≥ 70% confidence",
        found: `${item.confidence}%`,
        message: `Line item "${item.item}" has low OCR confidence (${item.confidence}%).`,
        page: item.page,
        line_number: item.line_number,
        source_text: source,
      });
    }
  }

  const rawText = rawLines
    .map((l) => `[P${l.page}:L${l.line_number}] ${l.text}`)
    .join("\n");

  const validationStatus: "PASSED" | "FAILED" =
    issues.length === 0 ? "PASSED" : "FAILED";

  return {
    raw_text: rawText,
    raw_lines: rawLines,
    structured_fields: fields,
    line_items: items,
    merchant: input.merchant,
    date: input.date,
    billNo: input.billNo,
    currency: input.currency,
    subtotal: input.subtotal,
    tax: input.tax,
    total: input.total,
    summary: input.summary,
    accuracy: input.accuracy,
    page_count: input.page_count,
    validation_status: validationStatus,
    issues,
  };
}
