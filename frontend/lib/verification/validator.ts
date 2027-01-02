import { parseAndValidateDate } from "@/lib/verification/normalizers";

export type ValidationRuleCode =
  | "SCHEMA_REQUIRED_FIELD"
  | "TYPE_NON_NEGATIVE_AMOUNT"
  | "TYPE_VALID_QUANTITY"
  | "MATH_ITEM_SUM_MISMATCH"
  | "MATH_SUBTOTAL_TAX_TOTAL"
  | "MATH_QTY_UNIT_PRICE"
  | "MATH_PAYMENT_CHANGE"
  | "LOGIC_INVALID_DATE"
  | "LOGIC_ISSUE_AFTER_DUE";

export interface ValidationRuleFailure {
  rule: ValidationRuleCode;
  field: string;
  expected: string | null;
  found: string | null;
  message: string;
  page?: number;
  line_number?: number;
  source_text?: string;
}

export interface MissingFieldNotice {
  field: string;
  reason: string;
  page?: number;
  line_number?: number;
}

export interface ValidatorLineItem {
  item: string;
  qty: number;
  unit_price?: number | null;
  amount: number;
  page?: number;
  line_number?: number;
  source_text?: string;
}

export interface ValidatorInput {
  fields: Record<string, string | number | null | undefined>;
  requiredFields?: string[];
  missingReasons?: Record<string, string>;
  lineItems?: ValidatorLineItem[];
  subtotal?: number | null;
  tax?: number | null;
  discount?: number | null;
  total?: number | null;
  amountPaid?: number | null;
  change?: number | null;
  issueDate?: string | null;
  dueDate?: string | null;
  fieldLocations?: Record<
    string,
    { page?: number; line_number?: number; source_text?: string }
  >;
  isDocument?: boolean;
}

export interface ValidationResult {
  status: "PASSED" | "FAILED";
  failed_rules: ValidationRuleFailure[];
  missing_fields: MissingFieldNotice[];
  sanitized_fields: Record<string, string | number | null>;
}

function fmt(n: number): string {
  return Number.isInteger(n)
    ? n.toLocaleString("en-US")
    : n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}

function isBlankValue(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === "number") return !Number.isFinite(val);
  if (typeof val === "string") {
    const t = val.trim();
    return !t || /^(null|undefined|n\/a|none|-+|—+|–+|_+|\.{3,}|\[blank\]|\[missing\])$/i.test(t);
  }
  return false;
}

/**
 * Independent deterministic Week 2 validator.
 * Never trusts or asks the LLM to grade itself:
 * 1. Schema & type checks (required fields present, amounts are non-negative finite numbers).
 * 2. Mathematical rules (sum of line items == total / subtotal, subtotal + tax - discount == total, qty * unit_price == amount, paid - total == change).
 * 3. Logical rules (valid calendar dates, issue_date <= due_date).
 * 4. Preserves missing/unreadable fields as null with explicit reasons (never invents values).
 */
export function validateDocument(input: ValidatorInput): ValidationResult {
  const failedRules: ValidationRuleFailure[] = [];
  const missingFields: MissingFieldNotice[] = [];
  const sanitizedFields: Record<string, string | number | null> = {};
  const locs = input.fieldLocations ?? {};
  const missingReasons = input.missingReasons ?? {};

  // 1a. Sanitize all fields (convert blank/unreadable markers strictly to null)
  for (const [key, rawVal] of Object.entries(input.fields)) {
    if (isBlankValue(rawVal)) {
      sanitizedFields[key] = null;
      const reason =
        missingReasons[key] || "Field is blank, missing, or unreadable.";
      missingFields.push({
        field: key,
        reason,
        page: locs[key]?.page,
        line_number: locs[key]?.line_number,
      });
    } else if (typeof rawVal === "number") {
      sanitizedFields[key] = Number.isFinite(rawVal) ? rawVal : null;
    } else {
      sanitizedFields[key] = String(rawVal).trim();
    }
  }

  // 1b. Required field checks (when specified)
  for (const reqField of input.requiredFields ?? []) {
    const val = sanitizedFields[reqField];
    if (val === null || val === undefined) {
      const reason =
        missingReasons[reqField] ||
        `Required field "${reqField}" is missing or unreadable.`;
      failedRules.push({
        rule: "SCHEMA_REQUIRED_FIELD",
        field: reqField,
        expected: "Non-empty value",
        found: null,
        message: reason,
        page: locs[reqField]?.page,
        line_number: locs[reqField]?.line_number,
        source_text: locs[reqField]?.source_text,
      });
      if (!missingFields.some((m) => m.field === reqField)) {
        missingFields.push({
          field: reqField,
          reason,
          page: locs[reqField]?.page,
          line_number: locs[reqField]?.line_number,
        });
      }
    }
  }

  // 1c. Type checks: non-negative finite amounts
  const amountChecks: Array<{ label: string; value: number | null | undefined }> = [
    { label: "subtotal", value: input.subtotal },
    { label: "tax", value: input.tax },
    { label: "discount", value: input.discount },
    { label: "total", value: input.total },
    { label: "amount_paid", value: input.amountPaid },
    { label: "change", value: input.change },
  ];

  for (const chk of amountChecks) {
    if (chk.value === null || chk.value === undefined) continue;
    if (!Number.isFinite(chk.value) || chk.value < 0) {
      failedRules.push({
        rule: "TYPE_NON_NEGATIVE_AMOUNT",
        field: chk.label,
        expected: "Non-negative finite number (>= 0)",
        found: String(chk.value),
        message: `Amount field "${chk.label}" must be a non-negative number (found ${chk.value}).`,
        page: locs[chk.label]?.page,
        line_number: locs[chk.label]?.line_number,
        source_text: locs[chk.label]?.source_text,
      });
    }
  }

  const lineItems = input.lineItems ?? [];
  for (const item of lineItems) {
    if (!Number.isFinite(item.qty) || item.qty <= 0) {
      failedRules.push({
        rule: "TYPE_VALID_QUANTITY",
        field: item.item,
        expected: "Positive number (> 0)",
        found: String(item.qty),
        message: `Line item "${item.item}" has invalid quantity (${item.qty}).`,
        page: item.page,
        line_number: item.line_number,
        source_text: item.source_text,
      });
    }
    if (!Number.isFinite(item.amount) || item.amount < 0) {
      failedRules.push({
        rule: "TYPE_NON_NEGATIVE_AMOUNT",
        field: item.item,
        expected: "Non-negative amount (>= 0)",
        found: String(item.amount),
        message: `Line item "${item.item}" has negative or invalid amount (${item.amount}).`,
        page: item.page,
        line_number: item.line_number,
        source_text: item.source_text,
      });
    }
    if (
      item.unit_price !== null &&
      item.unit_price !== undefined &&
      Number.isFinite(item.unit_price) &&
      item.unit_price >= 0 &&
      Number.isFinite(item.qty) &&
      item.qty > 0
    ) {
      const expectedLine = Number((item.qty * item.unit_price).toFixed(2));
      if (Math.abs(expectedLine - item.amount) > 0.05) {
        failedRules.push({
          rule: "MATH_QTY_UNIT_PRICE",
          field: item.item,
          expected: fmt(expectedLine),
          found: fmt(item.amount),
          message: `Line item "${item.item}": qty (${item.qty}) × unit price (${fmt(item.unit_price)}) = ${fmt(expectedLine)}, does not match ${fmt(item.amount)}.`,
          page: item.page,
          line_number: item.line_number,
          source_text: item.source_text,
        });
      }
    }
  }

  // 2. Mathematical rules (only run on document/receipt records when numeric fields exist)
  if (input.isDocument !== false) {
    const subtotalVal =
      typeof input.subtotal === "number" && Number.isFinite(input.subtotal)
        ? input.subtotal
        : null;
    const taxVal =
      typeof input.tax === "number" && Number.isFinite(input.tax)
        ? input.tax
        : null;
    const discountVal =
      typeof input.discount === "number" && Number.isFinite(input.discount)
        ? input.discount
        : 0;
    const totalVal =
      typeof input.total === "number" && Number.isFinite(input.total)
        ? input.total
        : null;

    const hasItems = lineItems.length > 0;
    const itemsSum = hasItems
      ? Number(
          lineItems
            .reduce((sum, it) => sum + (Number.isFinite(it.amount) ? it.amount : 0), 0)
            .toFixed(2)
        )
      : null;

    if (itemsSum !== null && subtotalVal !== null) {
      if (Math.abs(itemsSum - subtotalVal) > 0.05) {
        failedRules.push({
          rule: "MATH_ITEM_SUM_MISMATCH",
          field: "subtotal",
          expected: fmt(itemsSum),
          found: fmt(subtotalVal),
          message: `Subtotal ${fmt(subtotalVal)} does not match line-item sum ${fmt(itemsSum)}.`,
          page: locs.subtotal?.page,
          line_number: locs.subtotal?.line_number,
          source_text: locs.subtotal?.source_text,
        });
      }
    }

    if (totalVal !== null) {
      if (subtotalVal !== null && (taxVal !== null || discountVal > 0)) {
        const expectedTotal = Number(
          (subtotalVal + (taxVal ?? 0) - discountVal).toFixed(2)
        );
        if (Math.abs(expectedTotal - totalVal) > 0.05) {
          failedRules.push({
            rule: "MATH_SUBTOTAL_TAX_TOTAL",
            field: "total",
            expected: fmt(expectedTotal),
            found: fmt(totalVal),
            message: `Total ${fmt(totalVal)} does not match subtotal (${fmt(subtotalVal)})${taxVal !== null ? ` + tax (${fmt(taxVal)})` : ""}${discountVal > 0 ? ` - discount (${fmt(discountVal)})` : ""} = ${fmt(expectedTotal)}.`,
            page: locs.total?.page,
            line_number: locs.total?.line_number,
            source_text: locs.total?.source_text,
          });
        }
      } else if (itemsSum !== null) {
        const expectedFromItems = Number(
          (itemsSum + (taxVal ?? 0) - discountVal).toFixed(2)
        );
        if (
          Math.abs(itemsSum - totalVal) > 0.05 &&
          Math.abs(expectedFromItems - totalVal) > 0.05
        ) {
          const expectedDisplay =
            taxVal !== null || discountVal > 0 ? expectedFromItems : itemsSum;
          failedRules.push({
            rule: "MATH_ITEM_SUM_MISMATCH",
            field: "total",
            expected: fmt(expectedDisplay),
            found: fmt(totalVal),
            message: `Total ${fmt(totalVal)} does not match fee/item sum ${fmt(expectedDisplay)}.`,
            page: locs.total?.page,
            line_number: locs.total?.line_number,
            source_text: locs.total?.source_text,
          });
        }
      }
    }

    // Payment check: amount_paid - total == change
    if (
      typeof input.amountPaid === "number" &&
      Number.isFinite(input.amountPaid) &&
      typeof input.change === "number" &&
      Number.isFinite(input.change) &&
      totalVal !== null
    ) {
      const expectedChange = Number((input.amountPaid - totalVal).toFixed(2));
      if (Math.abs(expectedChange - input.change) > 0.05) {
        failedRules.push({
          rule: "MATH_PAYMENT_CHANGE",
          field: "change",
          expected: fmt(expectedChange),
          found: fmt(input.change),
          message: `Change ${fmt(input.change)} does not match paid (${fmt(input.amountPaid)}) - total (${fmt(totalVal)}) = ${fmt(expectedChange)}.`,
          page: locs.change?.page,
          line_number: locs.change?.line_number,
          source_text: locs.change?.source_text,
        });
      }
    }
  }

  // 3. Logical date rules (valid calendar dates + issue_date <= due_date)
  const issueRaw = input.issueDate?.trim() || null;
  const dueRaw = input.dueDate?.trim() || null;

  const parsedIssue = issueRaw ? parseAndValidateDate(issueRaw) : null;
  const parsedDue = dueRaw ? parseAndValidateDate(dueRaw) : null;

  if (parsedIssue && !parsedIssue.valid) {
    failedRules.push({
      rule: "LOGIC_INVALID_DATE",
      field: "issue_date",
      expected: "Valid calendar date (YYYY-MM-DD / DD/MM/YYYY)",
      found: issueRaw,
      message:
        parsedIssue.reason ||
        `Invalid issue_date "${issueRaw}".`,
      page: locs.issue_date?.page,
      line_number: locs.issue_date?.line_number,
      source_text: locs.issue_date?.source_text,
    });
  }

  if (parsedDue && !parsedDue.valid) {
    failedRules.push({
      rule: "LOGIC_INVALID_DATE",
      field: "due_date",
      expected: "Valid calendar date (YYYY-MM-DD / DD/MM/YYYY)",
      found: dueRaw,
      message: parsedDue.reason || `Invalid due_date "${dueRaw}".`,
      page: locs.due_date?.page,
      line_number: locs.due_date?.line_number,
      source_text: locs.due_date?.source_text,
    });
  }

  if (
    parsedIssue?.valid &&
    parsedDue?.valid &&
    parsedIssue.timestamp !== null &&
    parsedDue.timestamp !== null &&
    parsedIssue.timestamp > parsedDue.timestamp
  ) {
    failedRules.push({
      rule: "LOGIC_ISSUE_AFTER_DUE",
      field: "issue_date",
      expected: `<= due_date (${dueRaw})`,
      found: issueRaw,
      message: `Issue date (${issueRaw}) cannot be after due date (${dueRaw}).`,
      page: locs.issue_date?.page,
      line_number: locs.issue_date?.line_number,
      source_text: locs.issue_date?.source_text,
    });
  }

  return {
    status: failedRules.length === 0 ? "PASSED" : "FAILED",
    failed_rules: failedRules,
    missing_fields: missingFields,
    sanitized_fields: sanitizedFields,
  };
}
