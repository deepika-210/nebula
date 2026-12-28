import { jsPDF } from "jspdf";
import type { DbRecord } from "@/lib/recordTypes";
import type {
  PdfLineItem,
  PdfStructuredField,
  PdfVerificationIssue,
} from "@/lib/verification/pdfVerifier";

function formatMoney(val: number | null | undefined, currency?: string | null): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const formatted = Number.isInteger(val) ? String(val) : val.toFixed(2);
  // jsPDF standard Helvetica only supports ASCII/Latin-1 safely; keep ₹ readable as INR
  const safeCurrency = currency
    ? currency.replaceAll("₹", "INR ").replaceAll("€", "EUR ").replaceAll("£", "GBP ")
    : "";
  return safeCurrency ? `${safeCurrency}${formatted}` : formatted;
}

function safePdfText(text: string): string {
  return String(text ?? "")
    .replaceAll("₹", "INR ")
    .replaceAll("—", "-")
    .replaceAll("–", "-")
    .replaceAll("≥", ">=")
    .replaceAll("≠", "!=")
    .replaceAll("•", "*")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "?");
}

function isAutoCorrectable(issue: PdfVerificationIssue): boolean {
  return (
    issue.type === "math_mismatch" &&
    issue.expected !== null &&
    issue.expected.trim().length > 0
  );
}

export function exportCorrectedPdf(record: DbRecord): void {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;
  let y = 16;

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

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      doc.addPage();
      y = 16;
    }
  };

  // --- HEADER ---
  doc.setFillColor(15, 23, 42); // slate-900
  doc.roundedRect(margin, y, contentWidth, 26, 3, 3, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text("NEXORA - Verified & Corrected Document", margin + 5, y + 8.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(safePdfText(`File: ${record.fileName}`), margin + 5, y + 14.5);
  doc.text(safePdfText(`Source: ${extractionSource}`), margin + 5, y + 19.5);
  doc.text(
    safePdfText(
      `Original: ${originalStatus}  |  Updated: ${updatedStatusLabel}`
    ),
    margin + 5,
    y + 24
  );

  y += 33;

  // --- SUMMARY LINE ---
  if (record.summary) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    const summaryLines = doc.splitTextToSize(
      safePdfText(record.summary),
      contentWidth
    );
    ensureSpace(summaryLines.length * 4.5 + 4);
    doc.text(summaryLines, margin, y);
    y += summaryLines.length * 4.5 + 4;
  }

  // Helper to match math or date issues onto a field
  const findMathIssueForField = (field: PdfStructuredField) =>
    issues.find(
      (i) =>
        isAutoCorrectable(i) &&
        ((i.page === field.page && i.line_number === field.line_number) ||
          i.field.trim().toLowerCase() === field.label.trim().toLowerCase())
    );

  const findDateConflictsForField = (field: PdfStructuredField) =>
    issues.filter(
      (i) =>
        i.type === "date_conflict" &&
        ((i.page === field.page && i.line_number === field.line_number) ||
          i.field.trim().toLowerCase() === field.label.trim().toLowerCase())
    );

  // Track which math issues were already displayed inline with structured_fields
  const displayedMathIssues = new Set<PdfVerificationIssue>();

  // --- CORRECTED STRUCTURED FIELDS ---
  if (structuredFields.length > 0) {
    ensureSpace(12);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text("Corrected Document Fields", margin, y);
    y += 2;
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageWidth - margin, y);
    y += 5;

    for (const field of structuredFields) {
      const isMissing =
        field.value === null ||
        field.value === undefined ||
        String(field.value).trim() === "";
      const mathIssue = findMathIssueForField(field);
      const dateConflicts = findDateConflictsForField(field);

      let displayValue: string;
      let valueColor: [number, number, number] = [15, 23, 42];

      if (isMissing) {
        displayValue = "[MISSING - Manual Input Required]";
        valueColor = [190, 18, 60]; // rose-700
      } else if (mathIssue && mathIssue.expected) {
        displayedMathIssues.add(mathIssue);
        displayValue = `${mathIssue.expected} (Corrected from ${field.value})`;
        valueColor = [5, 150, 105]; // emerald-600
      } else {
        displayValue = String(field.value);
      }

      const labelText = safePdfText(
        `${field.label} (P${field.page}:L${field.line_number}):`
      );
      const valLines = doc.splitTextToSize(
        safePdfText(displayValue),
        contentWidth - 68
      );
      const conflictNoteHeight = dateConflicts.length > 0 ? 5.5 * dateConflicts.length : 0;
      const rowHeight = Math.max(6, valLines.length * 4.5) + conflictNoteHeight + 1.5;

      ensureSpace(rowHeight + 2);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.8);
      doc.setTextColor(71, 85, 105);
      doc.text(labelText, margin, y);

      doc.setFont("helvetica", isMissing || Boolean(mathIssue) ? "bold" : "normal");
      doc.setTextColor(valueColor[0], valueColor[1], valueColor[2]);
      doc.text(valLines, margin + 68, y);

      let rowY = y + Math.max(4.5, valLines.length * 4.5);

      for (const conflict of dateConflicts) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(8);
        doc.setTextColor(180, 83, 9); // amber-700
        const noteLines = doc.splitTextToSize(
          safePdfText(`Conflict (manual review): ${conflict.message}`),
          contentWidth - 68
        );
        doc.text(noteLines, margin + 68, rowY);
        rowY += noteLines.length * 4;
      }

      y = Math.max(rowY + 1.8, y + rowHeight);
    }

    y += 3;
  }

  // --- LINE ITEMS TABLE ---
  if (lineItems.length > 0) {
    ensureSpace(18);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text("Extracted Line Items", margin, y);
    y += 5;

    // Table header
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y - 3.5, contentWidth, 7, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text("#", margin + 2, y + 1);
    doc.text("Item", margin + 10, y + 1);
    doc.text("Qty", pageWidth - margin - 62, y + 1, { align: "right" });
    doc.text("Amount", pageWidth - margin - 36, y + 1, { align: "right" });
    doc.text("Line", pageWidth - margin - 18, y + 1, { align: "right" });
    doc.text("Conf.", pageWidth - margin - 2, y + 1, { align: "right" });
    y += 7;

    lineItems.forEach((item, idx) => {
      const nameLines = doc.splitTextToSize(safePdfText(item.item), contentWidth - 82);
      const rowH = Math.max(5.5, nameLines.length * 4.2) + 1.5;
      ensureSpace(rowH);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(30, 41, 59);
      doc.text(String(idx + 1), margin + 2, y);
      doc.text(nameLines, margin + 10, y);
      doc.text(String(item.qty), pageWidth - margin - 62, y, { align: "right" });
      doc.text(
        safePdfText(formatMoney(item.amount, record.currency)),
        pageWidth - margin - 36,
        y,
        { align: "right" }
      );
      doc.text(`P${item.page}:L${item.line_number}`, pageWidth - margin - 18, y, {
        align: "right",
      });
      doc.text(`${item.confidence}%`, pageWidth - margin - 2, y, {
        align: "right",
      });

      y += rowH;
      doc.setDrawColor(241, 245, 249);
      doc.line(margin, y - 1.5, pageWidth - margin, y - 1.5);
    });

    // Show any remaining auto-corrected math total not already printed in structured_fields
    const remainingMath = issues.filter(
      (i) => isAutoCorrectable(i) && !displayedMathIssues.has(i)
    );
    for (const mi of remainingMath) {
      ensureSpace(8);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(5, 150, 105);
      doc.text(
        safePdfText(
          `${mi.field}: ${mi.expected} (Corrected from ${mi.found ?? "printed value"})`
        ),
        pageWidth - margin,
        y + 3,
        { align: "right" }
      );
      y += 7;
    }

    y += 4;
  }

  // --- VERIFICATION & AUDIT SUMMARY ---
  ensureSpace(16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(`Verification & Audit Summary (${issues.length} issue${issues.length === 1 ? "" : "s"})`, margin, y);
  y += 2;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 5;

  if (issues.length === 0) {
    ensureSpace(10);
    doc.setFillColor(236, 253, 245);
    doc.roundedRect(margin, y - 2, contentWidth, 10, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(4, 120, 87);
    doc.text(
      "All automated Week 2 verification checks passed. No issues detected.",
      margin + 4,
      y + 4.2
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
      const boxHeight =
        11 + msgLines.length * 4 + srcLines.length * 3.8 + 5;

      ensureSpace(boxHeight + 3);

      doc.setFillColor(autoCorrected ? 236 : 255, autoCorrected ? 253 : 241, autoCorrected ? 245 : 242);
      doc.setDrawColor(autoCorrected ? 167 : 254, autoCorrected ? 243 : 205, autoCorrected ? 208 : 211);
      doc.roundedRect(margin, y - 2, contentWidth, boxHeight, 2, 2, "FD");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.8);
      doc.setTextColor(15, 23, 42);
      doc.text(
        safePdfText(
          `[${issue.type.toUpperCase()}] ${issue.field}  (Page ${issue.page}, Line ${issue.line_number})`
        ),
        margin + 3.5,
        y + 3
      );

      doc.setTextColor(autoCorrected ? 5 : 190, autoCorrected ? 150 : 18, autoCorrected ? 105 : 60);
      doc.text(statusLabel, pageWidth - margin - 3.5, y + 3, { align: "right" });

      let iy = y + 7.5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.2);
      doc.setTextColor(51, 65, 85);
      doc.text(msgLines, margin + 3.5, iy);
      iy += msgLines.length * 4;

      if (srcLines.length > 0) {
        doc.setFont("courier", "normal");
        doc.setFontSize(7.6);
        doc.setTextColor(71, 85, 105);
        doc.text(srcLines, margin + 3.5, iy);
        iy += srcLines.length * 3.8;
      }

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.9);
      doc.setTextColor(71, 85, 105);
      doc.text(
        safePdfText(
          `Expected: ${issue.expected ?? "-"}   |   Found: ${issue.found ?? "-"}`
        ),
        margin + 3.5,
        iy + 1
      );

      y += boxHeight + 3;
    }
  }

  // Footer page numbers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Generated by NEXORA (Turn Any Input into Intelligence)  |  Page ${p} of ${totalPages}`,
      pageWidth / 2,
      pageHeight - 8,
      { align: "center" }
    );
  }

  const baseName = record.fileName.replace(/\.pdf$/i, "").replace(/[^a-zA-Z0-9._-]+/g, "_");
  doc.save(`corrected_${baseName}.pdf`);
}
