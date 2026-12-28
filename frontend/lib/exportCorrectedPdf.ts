import { jsPDF } from "jspdf";
import type { DbRecord } from "@/lib/recordTypes";
import {
  getIssueResolutionStatus,
  type PdfLineItem,
  type PdfNormalizedSummary,
  type PdfPageMeta,
  type PdfStructuredField,
  type PdfVerificationIssue,
} from "@/lib/verification/pdfVerifier";

function formatMoney(
  val: number | null | undefined,
  currency?: string | null
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "-";
  const formatted = val.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(val) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  const safeCurrency = currency
    ? currency
        .replaceAll("₹", "INR ")
        .replaceAll("€", "EUR ")
        .replaceAll("£", "GBP ")
        .replaceAll("¥", "JPY ")
    : "";
  return safeCurrency ? `${safeCurrency}${formatted}` : formatted;
}

function safePdfText(text: string): string {
  return String(text ?? "")
    .replaceAll("₹", "INR ")
    .replaceAll("€", "EUR ")
    .replaceAll("£", "GBP ")
    .replaceAll("¥", "JPY ")
    .replaceAll("—", "-")
    .replaceAll("–", "-")
    .replaceAll("≥", ">=")
    .replaceAll("≤", "<=")
    .replaceAll("≠", "!=")
    .replaceAll("×", "x")
    .replaceAll("•", "*")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "?");
}

function isAutoCorrectable(issue: PdfVerificationIssue): boolean {
  return getIssueResolutionStatus(issue) === "Auto-Corrected";
}

function formatIssueType(type: PdfVerificationIssue["type"]): string {
  return type.replaceAll("_", " ").toUpperCase();
}

export function exportCorrectedPdf(record: DbRecord): void {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = pageHeight - 16;
  let y = 14;

  const extracted = (record.extractedJson ?? {}) as Record<string, unknown>;
  const structuredFields = Array.isArray(extracted.structured_fields)
    ? (extracted.structured_fields as PdfStructuredField[])
    : [];
  const lineItems: PdfLineItem[] = Array.isArray(extracted.line_items)
    ? (extracted.line_items as PdfLineItem[])
    : record.lineItems.map((it, idx) => ({
        item: it.item,
        qty: it.qty,
        amount: it.price,
        confidence: it.confidence,
        line_number: idx + 1,
        page: 1,
      }));
  const issues = Array.isArray(extracted.issues)
    ? (extracted.issues as PdfVerificationIssue[])
    : [];
  const pageMetadata = Array.isArray(extracted.page_metadata)
    ? (extracted.page_metadata as PdfPageMeta[])
    : [];
  const normalizedSummary = (extracted.normalized_summary ??
    null) as PdfNormalizedSummary | null;

  const pageCount =
    typeof extracted.page_count === "number" && extracted.page_count > 0
      ? extracted.page_count
      : Math.max(
          1,
          ...structuredFields.map((f) => f.page),
          ...lineItems.map((i) => i.page)
        );

  const originalStatus =
    extracted.validation_status === "PASSED" ||
    extracted.validation_status === "FAILED"
      ? extracted.validation_status
      : issues.length === 0
        ? "PASSED"
        : "FAILED";

  const hasAutoCorrections = issues.some(isAutoCorrectable);
  const needsManualReview = issues.some((i) => !isAutoCorrectable(i));

  const updatedStatusLabel =
    issues.length === 0
      ? "PASSED"
      : needsManualReview && hasAutoCorrections
        ? "PARTIALLY CORRECTED - NEEDS MANUAL REVIEW"
        : hasAutoCorrections
          ? "AUTO-CORRECTED"
          : "NEEDS MANUAL REVIEW";

  const extractionSource =
    typeof extracted.model === "string"
      ? `${record.pipelineType} (${extracted.model})`
      : record.pipelineType;

  const currency = normalizedSummary?.currency ?? record.currency ?? null;
  const generatedAt = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";

  const ensureSpace = (neededMm: number, onNewPage?: () => void) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 14;
      if (onNewPage) onNewPage();
    }
  };

  // --- HEADER BAND ---
  doc.setFillColor(15, 23, 42); // slate-900
  doc.roundedRect(margin, y, contentWidth, 30, 3, 3, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  doc.text("NEXORA - Verified & Corrected Document", margin + 5, y + 8);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(203, 213, 225);
  doc.text(
    safePdfText(`File: ${record.fileName}  |  Pages: ${pageCount}  |  Generated: ${generatedAt}`),
    margin + 5,
    y + 14.5
  );
  doc.text(safePdfText(`Source: ${extractionSource}`), margin + 5, y + 19.5);

  const badgeColor: [number, number, number] =
    issues.length === 0
      ? [16, 185, 129]
      : hasAutoCorrections && !needsManualReview
        ? [5, 150, 105]
        : [225, 29, 72];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(badgeColor[0], badgeColor[1], badgeColor[2]);
  doc.text(
    safePdfText(`Original: ${originalStatus}   |   Status: ${updatedStatusLabel}`),
    margin + 5,
    y + 25.5
  );

  y += 36;

  // --- EXECUTIVE SUMMARY ---
  if (record.summary) {
    const summaryLines = doc.splitTextToSize(
      safePdfText(record.summary),
      contentWidth - 8
    );
    const boxH = summaryLines.length * 4.2 + 7;
    ensureSpace(boxH + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(margin, y, contentWidth, boxH, 2, 2, "FD");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.6);
    doc.setTextColor(51, 65, 85);
    doc.text(summaryLines, margin + 4, y + 5);
    y += boxH + 5;
  }

  // --- NORMALIZED FINANCIAL SUMMARY ---
  const summaryRows: Array<{ label: string; value: string; corrected?: boolean }> = [];
  if (normalizedSummary) {
    if (normalizedSummary.subtotal !== null) {
      summaryRows.push({
        label: "Subtotal",
        value: formatMoney(normalizedSummary.subtotal, currency),
      });
    }
    if (normalizedSummary.tax !== null) {
      summaryRows.push({
        label: "Tax",
        value: formatMoney(normalizedSummary.tax, currency),
      });
    }
    if (normalizedSummary.discount !== null) {
      summaryRows.push({
        label: "Discount",
        value: `-${formatMoney(normalizedSummary.discount, currency)}`,
      });
    }
    if (normalizedSummary.grand_total !== null) {
      const totalFix = issues.find(
        (i) =>
          isAutoCorrectable(i) &&
          /^(grand\s*total|total\s*amount|total\s*payable|total\s*due|total\s*fees?|total\s*sales|net\s*total|total)$/i.test(
            i.field.trim()
          )
      );
      summaryRows.push({
        label: "Grand Total",
        value:
          totalFix && totalFix.expected
            ? `${totalFix.expected} [Auto-Corrected from ${totalFix.found ?? formatMoney(normalizedSummary.grand_total, currency)}]`
            : formatMoney(normalizedSummary.grand_total, currency),
        corrected: Boolean(totalFix),
      });
    }
    if (normalizedSummary.amount_paid !== null) {
      summaryRows.push({
        label: "Amount Paid",
        value: formatMoney(normalizedSummary.amount_paid, currency),
      });
    }
    if (normalizedSummary.change_or_balance !== null) {
      summaryRows.push({
        label: "Change / Balance",
        value: formatMoney(normalizedSummary.change_or_balance, currency),
      });
    }
  }

  if (summaryRows.length > 0) {
    ensureSpace(16);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text("Normalized Financial Summary", margin, y);
    y += 3.5;

    const colW = contentWidth / 3;
    const rowsNeeded = Math.ceil(summaryRows.length / 3);
    const boxH = rowsNeeded * 12 + 4;
    ensureSpace(boxH + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, y, contentWidth, boxH, 2, 2, "FD");

    summaryRows.forEach((cell, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const cx = margin + 4 + col * colW;
      const cy = y + 6 + row * 12;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(100, 116, 139);
      doc.text(safePdfText(cell.label.toUpperCase()), cx, cy);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(cell.corrected ? 7.8 : 9.2);
      doc.setTextColor(
        cell.corrected ? 5 : 15,
        cell.corrected ? 150 : 23,
        cell.corrected ? 105 : 42
      );
      const valLines = doc.splitTextToSize(safePdfText(cell.value), colW - 6);
      doc.text(valLines[0] ?? "", cx, cy + 4.5);
    });

    y += boxH + 6;
  }

  // Helper matchers
  const findMathIssueForField = (field: PdfStructuredField) =>
    issues.find(
      (i) =>
        isAutoCorrectable(i) &&
        ((i.page === field.page && i.line_number === field.line_number) ||
          i.field.trim().toLowerCase() === field.label.trim().toLowerCase())
    );

  const findReviewIssuesForField = (field: PdfStructuredField) =>
    issues.filter(
      (i) =>
        !isAutoCorrectable(i) &&
        i.type !== "missing_field" &&
        ((i.page === field.page && i.line_number === field.line_number) ||
          i.field.trim().toLowerCase() === field.label.trim().toLowerCase())
    );

  const displayedMathIssues = new Set<PdfVerificationIssue>();

  // --- CORRECTED STRUCTURED FIELDS TABLE ---
  if (structuredFields.length > 0) {
    const colLabel = margin + 2;
    const colRef = margin + 54;
    const colConf = margin + 72;
    const colValue = margin + 86;
    const valueWidth = pageWidth - margin - colValue - 2;

    const drawFieldsHeader = () => {
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.rect(margin, y, contentWidth, 6.8, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.8);
      doc.setTextColor(51, 65, 85);
      doc.text("Field", colLabel, y + 4.5);
      doc.text("Ref", colRef, y + 4.5);
      doc.text("Conf.", colConf, y + 4.5);
      doc.text("Verified / Corrected Value", colValue, y + 4.5);
      y += 6.8;
    };

    ensureSpace(18);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `Corrected Structured Fields (${structuredFields.length})`,
      margin,
      y
    );
    y += 3;
    drawFieldsHeader();

    structuredFields.forEach((field, idx) => {
      const isMissing =
        field.value === null ||
        field.value === undefined ||
        String(field.value).trim() === "";
      const mathIssue = findMathIssueForField(field);
      const reviewIssues = findReviewIssuesForField(field);

      let displayValue: string;
      let valColor: [number, number, number] = [15, 23, 42];
      let noteText: string | null = null;

      if (isMissing) {
        displayValue = "[MISSING - Manual Input Required]";
        valColor = [190, 18, 60];
        if (field.missing_reason) {
          noteText = `Reason: ${field.missing_reason}`;
        }
      } else if (mathIssue && mathIssue.expected) {
        displayedMathIssues.add(mathIssue);
        displayValue = `${mathIssue.expected} [Auto-Corrected from ${field.value}]`;
        valColor = [5, 150, 105];
      } else {
        displayValue = String(field.value);
      }

      if (reviewIssues.length > 0 && !isMissing) {
        const reasons = reviewIssues
          .map((ri) => `[NEEDS MANUAL REVIEW] ${ri.message}`)
          .join(" | ");
        noteText = noteText ? `${noteText} | ${reasons}` : reasons;
      }

      const labelLines = doc.splitTextToSize(safePdfText(field.label), 50);
      const valLines = doc.splitTextToSize(safePdfText(displayValue), valueWidth);
      const noteLines = noteText
        ? doc.splitTextToSize(safePdfText(noteText), valueWidth)
        : [];
      const rowH =
        Math.max(labelLines.length * 4, valLines.length * 4) +
        (noteLines.length > 0 ? noteLines.length * 3.5 + 1 : 0) +
        3;

      ensureSpace(rowH, drawFieldsHeader);

      if (isMissing) {
        doc.setFillColor(255, 241, 242);
        doc.rect(margin, y, contentWidth, rowH, "F");
      } else if (mathIssue) {
        doc.setFillColor(236, 253, 245);
        doc.rect(margin, y, contentWidth, rowH, "F");
      } else if (reviewIssues.length > 0) {
        doc.setFillColor(255, 251, 235);
        doc.rect(margin, y, contentWidth, rowH, "F");
      } else if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, contentWidth, rowH, "F");
      }

      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y + rowH, pageWidth - margin, y + rowH);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(labelLines, colLabel, y + 4.3);

      doc.setFont("courier", "normal");
      doc.setFontSize(7.4);
      doc.setTextColor(100, 116, 139);
      doc.text(`P${field.page}:L${field.line_number}`, colRef, y + 4.3);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.6);
      doc.setTextColor(
        field.confidence > 0 && field.confidence < 75 ? 180 : 15,
        field.confidence > 0 && field.confidence < 75 ? 83 : 118,
        field.confidence > 0 && field.confidence < 75 ? 9 : 110
      );
      doc.text(`${field.confidence}%`, colConf, y + 4.3);

      doc.setFont("helvetica", isMissing || Boolean(mathIssue) ? "bold" : "normal");
      doc.setFontSize(8.1);
      doc.setTextColor(valColor[0], valColor[1], valColor[2]);
      doc.text(valLines, colValue, y + 4.3);

      if (noteLines.length > 0) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(7.1);
        doc.setTextColor(isMissing ? 159 : 180, isMissing ? 18 : 83, isMissing ? 57 : 9);
        doc.text(noteLines, colValue, y + 4.3 + valLines.length * 4);
      }

      y += rowH;
    });

    y += 6;
  }

  // --- MERGED LINE ITEMS TABLE ---
  if (lineItems.length > 0) {
    const colIdx = margin + 2;
    const colDesc = margin + 9;
    const colQty = pageWidth - margin - 72;
    const colUnit = pageWidth - margin - 52;
    const colAmt = pageWidth - margin - 30;
    const colRef = pageWidth - margin - 14;
    const colConf = pageWidth - margin - 2;
    const descWidth = contentWidth - 82;

    const drawItemsHeader = () => {
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.rect(margin, y, contentWidth, 6.8, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.8);
      doc.setTextColor(51, 65, 85);
      doc.text("#", colIdx, y + 4.5);
      doc.text("Description", colDesc, y + 4.5);
      doc.text("Qty", colQty, y + 4.5, { align: "right" });
      doc.text("Unit", colUnit, y + 4.5, { align: "right" });
      doc.text("Amount", colAmt, y + 4.5, { align: "right" });
      doc.text("Ref", colRef, y + 4.5, { align: "right" });
      doc.text("Conf.", colConf, y + 4.5, { align: "right" });
      y += 6.8;
    };

    ensureSpace(18);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`Merged Line Items (${lineItems.length})`, margin, y);
    y += 3;
    drawItemsHeader();

    lineItems.forEach((item, idx) => {
      const mergedSuffix =
        item.merged_from_pages && item.merged_from_pages.length > 1
          ? ` [merged p${item.merged_from_pages.join("-")}]`
          : "";
      const itemMathFix = issues.find(
        (i) =>
          isAutoCorrectable(i) &&
          i.page === item.page &&
          i.line_number === item.line_number &&
          i.field.toLowerCase().includes(item.item.toLowerCase().slice(0, 12))
      );
      if (itemMathFix) displayedMathIssues.add(itemMathFix);

      const descLines = doc.splitTextToSize(
        safePdfText(`${item.item}${mergedSuffix}`),
        descWidth
      );
      const fixLine =
        itemMathFix && itemMathFix.expected
          ? `[Auto-Corrected: ${itemMathFix.expected} from ${itemMathFix.found ?? formatMoney(item.amount, currency)}]`
          : null;
      const rowH = descLines.length * 4 + (fixLine ? 3.8 : 0) + 3;

      ensureSpace(rowH, drawItemsHeader);

      if (itemMathFix) {
        doc.setFillColor(236, 253, 245);
        doc.rect(margin, y, contentWidth, rowH, "F");
      } else if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, contentWidth, rowH, "F");
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y + rowH, pageWidth - margin, y + rowH);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.9);
      doc.setTextColor(30, 41, 59);
      doc.text(String(idx + 1), colIdx, y + 4.3);
      doc.text(descLines, colDesc, y + 4.3);
      doc.text(String(item.qty), colQty, y + 4.3, { align: "right" });
      doc.text(
        item.unit_price !== undefined && item.unit_price !== null
          ? safePdfText(formatMoney(item.unit_price, currency))
          : "-",
        colUnit,
        y + 4.3,
        { align: "right" }
      );
      doc.text(
        safePdfText(formatMoney(item.amount, currency)),
        colAmt,
        y + 4.3,
        { align: "right" }
      );
      doc.setFont("courier", "normal");
      doc.setFontSize(7.2);
      doc.text(`P${item.page}:L${item.line_number}`, colRef, y + 4.3, {
        align: "right",
      });
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.6);
      doc.setTextColor(
        item.confidence > 0 && item.confidence < 75 ? 180 : 5,
        item.confidence > 0 && item.confidence < 75 ? 83 : 150,
        item.confidence > 0 && item.confidence < 75 ? 9 : 105
      );
      doc.text(`${item.confidence}%`, colConf, y + 4.3, { align: "right" });

      if (fixLine) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.2);
        doc.setTextColor(5, 150, 105);
        doc.text(
          safePdfText(fixLine),
          colDesc,
          y + 4.3 + descLines.length * 4
        );
      }

      y += rowH;
    });

    const remainingMath = issues.filter(
      (i) => isAutoCorrectable(i) && !displayedMathIssues.has(i)
    );
    for (const mi of remainingMath) {
      ensureSpace(7);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(5, 150, 105);
      doc.text(
        safePdfText(
          `${mi.field}: ${mi.expected} [Auto-Corrected from ${mi.found ?? "printed value"}]`
        ),
        pageWidth - margin,
        y + 4.5,
        { align: "right" }
      );
      y += 6.5;
    }

    y += 5;
  }

  // --- PAGE CLASSIFICATION METADATA (if multi-page or non-document pages tagged) ---
  const hasNotablePages = pageMetadata.some(
    (p) => p.type !== "document" || p.orientation === "landscape" || Boolean(p.notes)
  );
  if (hasNotablePages) {
    ensureSpace(16);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text("Page Classification Metadata", margin, y);
    y += 4;

    for (const pm of pageMetadata) {
      const text = `Page ${pm.page}: ${pm.type.replaceAll("_", " ").toUpperCase()} (${pm.orientation ?? "portrait"})${pm.notes ? ` - ${pm.notes}` : ""}`;
      const lines = doc.splitTextToSize(safePdfText(text), contentWidth - 4);
      ensureSpace(lines.length * 3.8 + 2);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.9);
      doc.setTextColor(71, 85, 105);
      doc.text(lines, margin + 2, y);
      y += lines.length * 3.8 + 1.5;
    }
    y += 4;
  }

  // --- VERIFICATION & AUDIT TRAIL ---
  ensureSpace(16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Verification & Audit Trail (${issues.length} issue${issues.length === 1 ? "" : "s"})`,
    margin,
    y
  );
  y += 2.5;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);
  y += 4.5;

  if (issues.length === 0) {
    ensureSpace(10);
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(167, 243, 208);
    doc.roundedRect(margin, y, contentWidth, 10, 2, 2, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.8);
    doc.setTextColor(4, 120, 87);
    doc.text(
      "All automated Week 2 verification checks passed. No issues detected.",
      margin + 4,
      y + 6.2
    );
    y += 14;
  } else {
    for (const issue of issues) {
      const autoCorrected = isAutoCorrectable(issue);
      const statusLabel = autoCorrected
        ? "Auto-Corrected"
        : "Needs Manual Review";

      const msgLines = doc.splitTextToSize(
        safePdfText(issue.message),
        contentWidth - 8
      );
      const srcLines = issue.source_text
        ? doc.splitTextToSize(
            safePdfText(`Source: ${issue.source_text}`),
            contentWidth - 8
          )
        : [];
      const efLines = doc.splitTextToSize(
        safePdfText(
          `Expected: ${issue.expected ?? "-"}   |   Found: ${issue.found ?? "-"}`
        ),
        contentWidth - 8
      );
      const boxHeight =
        8 + msgLines.length * 3.8 + srcLines.length * 3.5 + efLines.length * 3.6 + 4;

      ensureSpace(boxHeight + 3);

      doc.setFillColor(
        autoCorrected ? 236 : 255,
        autoCorrected ? 253 : 241,
        autoCorrected ? 245 : 242
      );
      doc.setDrawColor(
        autoCorrected ? 167 : 254,
        autoCorrected ? 243 : 205,
        autoCorrected ? 208 : 211
      );
      doc.roundedRect(margin, y, contentWidth, boxHeight, 2, 2, "FD");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.1);
      doc.setTextColor(15, 23, 42);
      doc.text(
        safePdfText(
          `[${formatIssueType(issue.type)}] ${issue.field}  (Page ${issue.page}, Line ${issue.line_number})`
        ),
        margin + 3.5,
        y + 4.8
      );

      doc.setTextColor(
        autoCorrected ? 5 : 190,
        autoCorrected ? 150 : 18,
        autoCorrected ? 105 : 60
      );
      doc.text(statusLabel, pageWidth - margin - 3.5, y + 4.8, {
        align: "right",
      });

      let iy = y + 9;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(51, 65, 85);
      doc.text(msgLines, margin + 3.5, iy);
      iy += msgLines.length * 3.8;

      if (srcLines.length > 0) {
        doc.setFont("courier", "normal");
        doc.setFontSize(7.2);
        doc.setTextColor(71, 85, 105);
        doc.text(srcLines, margin + 3.5, iy);
        iy += srcLines.length * 3.5;
      }

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(efLines, margin + 3.5, iy + 0.8);

      y += boxHeight + 3;
    }
  }

  // --- FOOTER ON EVERY PAGE ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `NEXORA - Turn Any Input into Intelligence  |  ${generatedAt}`,
      margin,
      pageHeight - 7.5
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 7.5, {
      align: "right",
    });
  }

  const baseName = record.fileName
    .replace(/\.pdf$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_");
  doc.save(`corrected_${baseName}.pdf`);
}
