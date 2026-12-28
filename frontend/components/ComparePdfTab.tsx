"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileDown,
  FileText,
  FileUp,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Table2,
} from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";
import { triggerFileDownload } from "@/lib/compareData";
import { exportCorrectedPdf } from "@/lib/exportCorrectedPdf";
import {
  getIssueResolutionStatus,
  type PdfIssueType,
  type PdfLineItem,
  type PdfNormalizedSummary,
  type PdfPageMeta,
  type PdfRawLine,
  type PdfStructuredField,
  type PdfVerificationIssue,
} from "@/lib/verification/pdfVerifier";

function formatAmount(
  val: number | null | undefined,
  currency?: string | null
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const formatted = val.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(val) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (!currency) return formatted;
  return `${currency}${formatted}`;
}

function getIssueMeta(type: PdfIssueType) {
  switch (type) {
    case "file_error":
      return {
        label: "File Error",
        rowClass:
          "border-l-4 border-l-rose-700 bg-rose-50 dark:bg-rose-950/45",
        badgeClass:
          "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/45 dark:bg-rose-500/20 dark:text-rose-200",
        cardClass:
          "border-rose-300 bg-rose-50/90 dark:border-rose-500/40 dark:bg-rose-950/35",
      };
    case "missing_field":
      return {
        label: "Missing Field",
        rowClass:
          "border-l-4 border-l-rose-500 bg-rose-50/90 dark:bg-rose-950/35",
        badgeClass:
          "border-rose-200 bg-rose-100 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-300",
        cardClass:
          "border-rose-200 bg-rose-50/70 dark:border-rose-500/30 dark:bg-rose-950/25",
      };
    case "math_mismatch":
      return {
        label: "Math Mismatch",
        rowClass:
          "border-l-4 border-l-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30",
        badgeClass:
          "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-200",
        cardClass:
          "border-rose-300 bg-rose-50/80 dark:border-rose-500/35 dark:bg-rose-950/30",
      };
    case "duplicate_item":
      return {
        label: "Duplicate Item",
        rowClass:
          "border-l-4 border-l-purple-500 bg-purple-50/85 dark:bg-purple-950/30",
        badgeClass:
          "border-purple-300 bg-purple-100 text-purple-800 dark:border-purple-500/40 dark:bg-purple-500/20 dark:text-purple-200",
        cardClass:
          "border-purple-300 bg-purple-50/70 dark:border-purple-500/30 dark:bg-purple-950/25",
      };
    case "cross_page_conflict":
      return {
        label: "Cross-Page Conflict",
        rowClass:
          "border-l-4 border-l-rose-600 bg-rose-50/90 dark:bg-rose-950/40",
        badgeClass:
          "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-200",
        cardClass:
          "border-rose-300 bg-rose-50/80 dark:border-rose-500/35 dark:bg-rose-950/30",
      };
    case "amount_words_mismatch":
      return {
        label: "Words vs. Number",
        rowClass:
          "border-l-4 border-l-rose-500 bg-rose-50/85 dark:bg-rose-950/35",
        badgeClass:
          "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-200",
        cardClass:
          "border-rose-300 bg-rose-50/75 dark:border-rose-500/35 dark:bg-rose-950/30",
      };
    case "invalid_date":
      return {
        label: "Invalid Date",
        rowClass:
          "border-l-4 border-l-rose-500 bg-rose-50/85 dark:bg-rose-950/35",
        badgeClass:
          "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-200",
        cardClass:
          "border-rose-300 bg-rose-50/75 dark:border-rose-500/35 dark:bg-rose-950/30",
      };
    case "ambiguous_date":
      return {
        label: "Ambiguous Date",
        rowClass:
          "border-l-4 border-l-amber-500 bg-amber-50/85 dark:bg-amber-950/30",
        badgeClass:
          "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200",
        cardClass:
          "border-amber-300 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-950/25",
      };
    case "date_conflict":
      return {
        label: "Date Conflict",
        rowClass:
          "border-l-4 border-l-amber-500 bg-amber-50/90 dark:bg-amber-950/35",
        badgeClass:
          "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200",
        cardClass:
          "border-amber-300 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-950/25",
      };
    case "unreadable_line":
      return {
        label: "Unreadable / Disturbed",
        rowClass:
          "border-l-4 border-l-orange-500 bg-orange-50/90 dark:bg-orange-950/35",
        badgeClass:
          "border-orange-300 bg-orange-100 text-orange-800 dark:border-orange-500/40 dark:bg-orange-500/20 dark:text-orange-200",
        cardClass:
          "border-orange-300 bg-orange-50/70 dark:border-orange-500/30 dark:bg-orange-950/25",
      };
    default:
      return {
        label: "Low Confidence",
        rowClass:
          "border-l-4 border-l-amber-400 bg-amber-50/75 dark:bg-amber-950/25",
        badgeClass:
          "border-amber-200 bg-amber-100 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
        cardClass:
          "border-amber-200 bg-amber-50/60 dark:border-amber-500/25 dark:bg-amber-950/20",
      };
  }
}

function getPageClassBadge(type: PdfPageMeta["type"]) {
  switch (type) {
    case "blank":
      return "border-slate-300 bg-slate-100 text-slate-600";
    case "separator":
      return "border-indigo-200 bg-indigo-50 text-indigo-700";
    case "terms_and_conditions":
      return "border-amber-200 bg-amber-50 text-amber-700";
    case "non_document":
      return "border-orange-200 bg-orange-50 text-orange-700";
    default:
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }
}

export function ComparePdfTab({
  record,
  onRecordUpdated,
}: {
  record: DbRecord;
  onRecordUpdated?: (updated: DbRecord) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lineRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [viewMode, setViewMode] = useState<"structured" | "json" | "markdown">(
    "structured"
  );
  const [copied, setCopied] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [focusedLineKey, setFocusedLineKey] = useState<string | null>(null);

  const extracted = (record.extractedJson ?? {}) as Record<string, unknown>;
  const rawLines = Array.isArray(extracted.raw_lines)
    ? (extracted.raw_lines as PdfRawLine[])
    : [];
  const structuredFields = Array.isArray(extracted.structured_fields)
    ? (extracted.structured_fields as PdfStructuredField[])
    : [];
  const pdfLineItems: PdfLineItem[] = Array.isArray(extracted.line_items)
    ? (extracted.line_items as PdfLineItem[])
    : record.lineItems.map((it, idx) => ({
        item: it.item,
        qty: it.qty,
        amount: it.price,
        confidence: it.confidence,
        line_number: idx + 1,
        page: 1,
      }));
  const pageMetadata = Array.isArray(extracted.page_metadata)
    ? (extracted.page_metadata as PdfPageMeta[])
    : [];
  const normalizedSummary = (extracted.normalized_summary ??
    null) as PdfNormalizedSummary | null;
  const issues = Array.isArray(extracted.issues)
    ? (extracted.issues as PdfVerificationIssue[])
    : [];
  const validationStatus: "PASSED" | "FAILED" | null =
    extracted.validation_status === "PASSED" ||
    extracted.validation_status === "FAILED"
      ? extracted.validation_status
      : null;

  const fileStatus =
    typeof extracted.file_status === "string" ? extracted.file_status : "ok";
  const fileError =
    typeof extracted.file_error === "string" && extracted.file_error.trim()
      ? extracted.file_error.trim()
      : null;
  const currency = normalizedSummary?.currency ?? record.currency ?? null;

  const hasLiveExtraction =
    rawLines.length > 0 ||
    structuredFields.length > 0 ||
    pdfLineItems.length > 0 ||
    validationStatus !== null;

  const isFailedOrUnreadable =
    record.status === "Failed" ||
    fileStatus !== "ok" ||
    extracted.status === "error" ||
    extracted.status === "unreadable";

  const errorMessage =
    fileError ||
    (typeof extracted.errorMessage === "string" && extracted.errorMessage.trim()
      ? extracted.errorMessage.trim()
      : null);

  // Build financial summary chips dynamically (never show empty/null values)
  const financialCards: Array<{ label: string; value: string }> = [];
  if (normalizedSummary) {
    if (normalizedSummary.subtotal !== null) {
      financialCards.push({
        label: "Subtotal",
        value: formatAmount(normalizedSummary.subtotal, currency),
      });
    }
    if (normalizedSummary.tax !== null) {
      financialCards.push({
        label: "Tax",
        value: formatAmount(normalizedSummary.tax, currency),
      });
    }
    if (normalizedSummary.discount !== null) {
      financialCards.push({
        label: "Discount",
        value: `-${formatAmount(normalizedSummary.discount, currency)}`,
      });
    }
    if (normalizedSummary.grand_total !== null) {
      financialCards.push({
        label: "Grand Total",
        value: formatAmount(normalizedSummary.grand_total, currency),
      });
    }
    if (normalizedSummary.amount_paid !== null) {
      financialCards.push({
        label: "Amount Paid",
        value: formatAmount(normalizedSummary.amount_paid, currency),
      });
    }
    if (normalizedSummary.change_or_balance !== null) {
      financialCards.push({
        label: "Change / Balance",
        value: formatAmount(normalizedSummary.change_or_balance, currency),
      });
    }
  } else {
    if (record.subtotal !== null) {
      financialCards.push({
        label: "Subtotal",
        value: formatAmount(record.subtotal, currency),
      });
    }
    if (record.tax !== null) {
      financialCards.push({
        label: "Tax",
        value: formatAmount(record.tax, currency),
      });
    }
    if (record.total !== null) {
      financialCards.push({
        label: "Total",
        value: formatAmount(record.total, currency),
      });
    }
  }

  // Group issues by "page:line_number" for instant line-level highlighting
  const issuesByLine = new Map<string, PdfVerificationIssue[]>();
  for (const issue of issues) {
    const key = `${issue.page}:${issue.line_number}`;
    const existing = issuesByLine.get(key) ?? [];
    existing.push(issue);
    issuesByLine.set(key, existing);
  }

  // Include all pages from rawLines and pageMetadata (so blank/separator pages are visible too!)
  const pageSet = new Set<number>();
  for (const l of rawLines) pageSet.add(l.page);
  for (const pm of pageMetadata) pageSet.add(pm.page);
  const pages = Array.from(pageSet).sort((a, b) => a - b);

  const pageMetaByNum = new Map<number, PdfPageMeta>();
  for (const pm of pageMetadata) {
    pageMetaByNum.set(pm.page, pm);
  }

  const jumpToLine = (page: number, lineNumber: number) => {
    const key = `${page}:${lineNumber}`;
    setFocusedLineKey(key);
    const el = lineRefs.current.get(key);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    window.setTimeout(() => {
      setFocusedLineKey((curr) => (curr === key ? null : curr));
    }, 2400);
  };

  const runLivePdfAnalysis = async (file: File) => {
    if (analyzing) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("recordId", record.id);

      const res = await fetch("/api/analyze-pdf", {
        method: "POST",
        body: formData,
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        record?: DbRecord | null;
      };
      if (body.record && onRecordUpdated) {
        onRecordUpdated(body.record);
      }
      if (!res.ok) {
        throw new Error(
          body.error || `PDF analysis failed (HTTP ${res.status}).`
        );
      }
      if (!body.record) {
        window.location.reload();
      }
    } catch (err) {
      setAnalyzeError(
        err instanceof Error ? err.message : "Failed to extract PDF content."
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void runLivePdfAnalysis(file);
    }
    event.target.value = "";
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void runLivePdfAnalysis(file);
    }
  };

  const jsonPayload = JSON.stringify(
    Object.keys(extracted).length > 0
      ? extracted
      : {
          id: record.id,
          fileName: record.fileName,
          status: record.status,
          mimeType: record.mimeType,
          sizeLabel: record.sizeLabel,
          summary: record.summary,
          raw_text: "",
          structured_fields: [],
          line_items: [],
          page_metadata: [],
          validation_status: null,
          issues: [],
        },
    null,
    2
  );

  const markdownPayload = [
    `# ${record.fileName}`,
    "",
    `- **Type:** ${record.contentType}`,
    `- **Size:** ${record.sizeLabel}`,
    validationStatus ? `- **Week 2 Validation:** ${validationStatus}` : null,
    fileStatus !== "ok" ? `- **File Guardrail:** ${fileStatus}` : null,
    `- **Summary:** ${record.summary}`,
    "",
    ...(structuredFields.length > 0
      ? [
          "## Extracted Fields",
          ...structuredFields.map(
            (f) =>
              `- **${f.label}** *(P${f.page}:L${f.line_number}, ${f.confidence}%)*: ${f.value ?? `_(missing${f.missing_reason ? `: ${f.missing_reason}` : ""})_`}`
          ),
          "",
        ]
      : []),
    ...(pdfLineItems.length > 0
      ? [
          "## Merged Line Items",
          "| # | Item | Qty | Unit Price | Amount | Line | Conf. |",
          "|---|---|---|---|---|---|---|",
          ...pdfLineItems.map(
            (it, idx) =>
              `| ${idx + 1} | ${it.item} | ${it.qty} | ${it.unit_price !== undefined && it.unit_price !== null ? formatAmount(it.unit_price, currency) : "—"} | ${formatAmount(it.amount, currency)} | P${it.page}:L${it.line_number} | ${it.confidence}% |`
          ),
          "",
        ]
      : []),
    ...(issues.length > 0
      ? [
          "## Verification Issues",
          ...issues.map(
            (iss) =>
              `- **[${iss.type}] [${getIssueResolutionStatus(iss)}] P${iss.page}:L${iss.line_number} (${iss.field}):** ${iss.message} *(Expected: ${iss.expected ?? "—"} | Found: ${iss.found ?? "—"})*`
          ),
        ]
      : []),
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonPayload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleExportCsv = () => {
    if (pdfLineItems.length === 0 && structuredFields.length === 0) return;

    const csv =
      pdfLineItems.length > 0
        ? [
            [
              "#",
              "Item",
              "Qty",
              "Unit Price",
              "Amount",
              "Page",
              "Line",
              "Merged From Pages",
              "Confidence (%)",
            ],
            ...pdfLineItems.map((i, idx) => [
              String(idx + 1),
              i.item,
              String(i.qty),
              i.unit_price !== undefined && i.unit_price !== null
                ? String(i.unit_price)
                : "",
              String(i.amount),
              String(i.page),
              String(i.line_number),
              i.merged_from_pages?.join("-") ?? "",
              String(i.confidence),
            ]),
          ]
        : [
            ["Label", "Value", "Page", "Line", "Confidence (%)"],
            ...structuredFields.map((f) => [
              f.label,
              f.value ?? "",
              String(f.page),
              String(f.line_number),
              String(f.confidence),
            ]),
          ];

    const text = csv
      .map((row) =>
        row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")
      )
      .join("\n");

    triggerFileDownload(
      text,
      `${record.fileName.replace(/\.[^.]+$/, "")}_extracted.csv`,
      "text/csv;charset=utf-8;"
    );
  };

  const autoCorrectedCount = issues.filter(
    (i) => getIssueResolutionStatus(i) === "Auto-Corrected"
  ).length;
  const manualReviewCount = issues.length - autoCorrectedCount;

  return (
    <div className="space-y-6">
      {/* Status & Pipeline Metadata Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>
            {record.contentType} &bull; {record.sizeLabel}
          </span>
          {hasLiveExtraction && fileStatus === "ok" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300">
              <CheckCircle2 className="h-3 w-3" />
              Live Gemini PDF Extraction
            </span>
          )}
          {validationStatus === "PASSED" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              Validation: PASSED
            </span>
          )}
          {validationStatus === "FAILED" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              Validation: FAILED ({issues.length}{" "}
              {issues.length === 1 ? "issue" : "issues"})
            </span>
          )}
          {autoCorrectedCount > 0 && (
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
              {autoCorrectedCount} Auto-Corrected
            </span>
          )}
          {manualReviewCount > 0 && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800">
              {manualReviewCount} Manual Review
            </span>
          )}
        </div>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            disabled={analyzing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-60 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
          >
            {analyzing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Extracting &amp; Verifying PDF...
              </>
            ) : (
              <>
                <FileUp className="h-3.5 w-3.5" />
                {hasLiveExtraction
                  ? "Re-run PDF Extraction"
                  : "Extract & Verify PDF"}
              </>
            )}
          </button>
        </div>
      </div>

      {analyzeError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span>{analyzeError}</span>
        </div>
      )}

      {isFailedOrUnreadable && rawLines.length === 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 px-5 py-4 text-xs text-rose-900 dark:border-rose-500/30 dark:bg-rose-950/35 dark:text-rose-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="space-y-1">
            <p className="font-bold">
              {fileStatus === "encrypted"
                ? "Encrypted / Password-Protected PDF Detected"
                : fileStatus === "invalid_magic_bytes"
                  ? "Invalid PDF Signature (Mismatched Extension)"
                  : fileStatus === "empty"
                    ? "Empty PDF File (0 Bytes)"
                    : fileStatus === "corrupted"
                      ? "Corrupted or Truncated PDF Detected"
                      : "Document Extraction Failed or Unreadable"}
            </p>
            <p className="leading-relaxed">
              {errorMessage || record.summary}
            </p>
          </div>
        </div>
      )}

      {/* Before vs. After Split View */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* LEFT PANEL: Before / Raw Line-by-Line PDF Text with Pinpointed Highlights */}
        <section className="nebula-card-grid flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="text-[11px] font-bold tracking-wider text-slate-600 uppercase dark:text-slate-300">
              Before: Raw Document (Line-by-Line)
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {pages.length > 0
                ? `${pages.length}p · ${rawLines.length} lines`
                : record.sizeLabel}
            </span>
          </div>

          <div className="flex-1 bg-slate-50/60 p-4 dark:bg-slate-950/40">
            {pages.length > 0 && rawLines.length > 0 ? (
              <div className="max-h-[540px] space-y-4 overflow-y-auto pr-1">
                {pages.map((pageNum) => {
                  const pageLines = rawLines
                    .filter((l) => l.page === pageNum)
                    .sort((a, b) => a.line_number - b.line_number);
                  const meta = pageMetaByNum.get(pageNum);

                  return (
                    <div
                      key={pageNum}
                      className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs dark:border-slate-700 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-1.5 text-[10.5px] font-bold tracking-wide text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>Page {pageNum}</span>
                          {meta && meta.type !== "document" && (
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[9.5px] font-semibold normal-case ${getPageClassBadge(meta.type)}`}
                            >
                              {meta.type.replaceAll("_", " ")}
                            </span>
                          )}
                          {meta?.orientation === "landscape" && (
                            <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[9.5px] font-semibold text-sky-700 normal-case">
                              landscape
                            </span>
                          )}
                        </div>
                        <span>{pageLines.length} lines</span>
                      </div>

                      {pageLines.length === 0 ? (
                        <div className="px-3 py-4 text-center text-[11px] text-slate-400 italic">
                          {meta?.notes ||
                            "Blank or separator page — no text content detected."}
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {pageLines.map((line) => {
                            const key = `${line.page}:${line.line_number}`;
                            const lineIssues = issuesByLine.get(key) ?? [];
                            const hasIssues = lineIssues.length > 0;
                            const primaryIssue = lineIssues[0];
                            const issueMeta = primaryIssue
                              ? getIssueMeta(primaryIssue.type)
                              : null;
                            const isFocused = focusedLineKey === key;

                            return (
                              <div
                                key={key}
                                ref={(el) => {
                                  if (el) lineRefs.current.set(key, el);
                                  else lineRefs.current.delete(key);
                                }}
                                className={`px-3 py-2 text-xs transition-all ${
                                  hasIssues && issueMeta
                                    ? issueMeta.rowClass
                                    : "hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                                } ${isFocused ? "ring-2 ring-inset ring-blue-500" : ""}`}
                              >
                                <div className="flex items-start gap-2.5">
                                  <span className="w-7 shrink-0 select-none font-mono text-[10.5px] font-semibold text-slate-400 dark:text-slate-500">
                                    L{line.line_number}
                                  </span>
                                  <span
                                    className={`flex-1 break-words font-mono text-[11.5px] leading-relaxed ${
                                      hasIssues
                                        ? "font-semibold text-slate-900 dark:text-white"
                                        : "text-slate-700 dark:text-slate-200"
                                    }`}
                                  >
                                    {line.text}
                                  </span>
                                </div>

                                {hasIssues && (
                                  <div className="mt-1.5 ml-9 flex flex-wrap gap-1.5">
                                    {lineIssues.map((iss, idx) => {
                                      const meta = getIssueMeta(iss.type);
                                      return (
                                        <span
                                          key={`${key}-${idx}`}
                                          title={iss.message}
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                                        >
                                          <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                                          {meta.label}: {iss.field}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Upload / Re-analyze dropzone for metadata-only or failed PDFs */
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`flex min-h-[320px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                  isDragging
                    ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/30"
                    : "border-slate-300 bg-white/90 hover:border-blue-400 hover:bg-blue-50/30 dark:border-slate-700 dark:bg-slate-900/80"
                }`}
              >
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
                  {analyzing ? (
                    <Loader2 className="h-6 w-6 animate-spin" />
                  ) : (
                    <FileText className="h-6 w-6" />
                  )}
                </div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {analyzing
                    ? "Running Gemini PDF Extraction & Week 2 Verification..."
                    : isFailedOrUnreadable
                      ? `Upload a repaired/unlocked copy of "${record.fileName}"`
                      : `Drop or select "${record.fileName}" to run live verification`}
                </p>
                <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Checks PDF magic bytes, encryption, corruption, multi-page
                  tables, US/EU currency math, date validity, and line-level
                  disturbances directly via Gemini PDF API.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: After / Extracted & Verified Data + Pinpointed Issues */}
        <section className="nebula-card-grid flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="text-[11px] font-bold tracking-wider text-slate-600 uppercase dark:text-slate-300">
              After: Extracted &amp; Verified Data
            </span>

            <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode("structured")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                  viewMode === "structured"
                    ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <Table2 className="h-3 w-3" />
                Tables
              </button>
              <button
                type="button"
                onClick={() => setViewMode("json")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                  viewMode === "json"
                    ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <Code2 className="h-3 w-3" />
                JSON
              </button>
              <button
                type="button"
                onClick={() => setViewMode("markdown")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                  viewMode === "markdown"
                    ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <FileCode2 className="h-3 w-3" />
                Markdown
              </button>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
            {viewMode === "structured" ? (
              hasLiveExtraction || issues.length > 0 ? (
                <div className="max-h-[500px] space-y-4 overflow-y-auto pr-1">
                  {/* Dynamic Currency & Totals Summary */}
                  {financialCards.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                        Normalized Totals Summary
                      </h4>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {financialCards.map((fc) => (
                          <div
                            key={fc.label}
                            className="rounded-xl border border-slate-200/80 bg-white/95 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/70"
                          >
                            <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                              {fc.label}
                            </p>
                            <p className="mt-0.5 font-mono text-xs font-bold text-slate-900 dark:text-white">
                              {fc.value}
                            </p>
                          </div>
                        ))}
                      </div>
                      {normalizedSummary?.amount_in_words && (
                        <p className="mt-1.5 rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
                          <span className="font-semibold">Amount in Words:</span>{" "}
                          {normalizedSummary.amount_in_words}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Dynamic Structured Fields */}
                  {structuredFields.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                        Extracted Fields ({structuredFields.length})
                      </h4>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {structuredFields.map((field, idx) => {
                          const isMissing =
                            field.value === null ||
                            field.value.trim() === "";
                          return (
                            <button
                              key={`${field.label}-${field.page}-${field.line_number}-${idx}`}
                              type="button"
                              onClick={() =>
                                jumpToLine(field.page, field.line_number)
                              }
                              className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors ${
                                isMissing
                                  ? "border-rose-300 bg-rose-50/75 hover:bg-rose-100/70 dark:border-rose-500/40 dark:bg-rose-950/25"
                                  : "border-slate-200/80 bg-white/90 hover:border-blue-300 dark:border-slate-700 dark:bg-slate-800/60"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                                  {field.label}
                                </span>
                                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                  P{field.page}:L{field.line_number}
                                </span>
                              </div>
                              <p
                                className={`mt-0.5 break-words text-xs font-bold ${
                                  isMissing
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-slate-900 dark:text-white"
                                }`}
                              >
                                {isMissing ? "Missing / Blank" : field.value}
                              </p>
                              {isMissing && field.missing_reason && (
                                <p className="mt-0.5 text-[10px] text-rose-600 dark:text-rose-300">
                                  {field.missing_reason}
                                </p>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Merged Multi-Page Line Items Table */}
                  {pdfLineItems.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                        Merged Line Items ({pdfLineItems.length})
                      </h4>
                      <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-700">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50/70 text-[10.5px] font-semibold text-slate-500 uppercase dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
                            <tr>
                              <th className="px-3 py-2">Item</th>
                              <th className="px-2 py-2 text-right">Qty</th>
                              <th className="px-2 py-2 text-right">Unit</th>
                              <th className="px-2 py-2 text-right">Amount</th>
                              <th className="px-2 py-2 text-right">Ref</th>
                              <th className="px-3 py-2 text-right">Conf.</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                            {pdfLineItems.map((item, idx) => (
                              <tr
                                key={`${item.item}-${idx}`}
                                onClick={() =>
                                  jumpToLine(item.page, item.line_number)
                                }
                                className="cursor-pointer hover:bg-blue-50/40 dark:hover:bg-slate-800/50"
                              >
                                <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                                  <span>{item.item}</span>
                                  {item.merged_from_pages &&
                                    item.merged_from_pages.length > 1 && (
                                      <span className="ml-1.5 inline-flex rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-indigo-700">
                                        p{item.merged_from_pages.join("-")}
                                      </span>
                                    )}
                                </td>
                                <td className="px-2 py-2 text-right text-slate-600 dark:text-slate-300">
                                  {item.qty}
                                </td>
                                <td className="px-2 py-2 text-right font-mono text-slate-600 dark:text-slate-300">
                                  {item.unit_price !== undefined &&
                                  item.unit_price !== null
                                    ? formatAmount(item.unit_price, currency)
                                    : "—"}
                                </td>
                                <td className="px-2 py-2 text-right font-mono text-slate-800 dark:text-slate-200">
                                  {formatAmount(item.amount, currency)}
                                </td>
                                <td className="px-2 py-2 text-right font-mono text-[10.5px] text-slate-500">
                                  P{item.page}:L{item.line_number}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right font-mono font-semibold ${
                                    item.confidence > 0 && item.confidence < 75
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-emerald-600 dark:text-emerald-400"
                                  }`}
                                >
                                  {item.confidence}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Week 2 Issues & Conflicts Pinpoint */}
                  <div>
                    <h4 className="mb-2 flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                      {issues.length > 0 ? (
                        <>
                          <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
                          Issues &amp; Conflicts Pinpoint ({issues.length})
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                          Verification Checks Passed
                        </>
                      )}
                    </h4>

                    {issues.length === 0 ? (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/25 dark:text-emerald-300">
                        All automated Week 2 checks passed — no blank required
                        fields, math mismatches, duplicates, date conflicts, or
                        unreadable lines detected.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {issues.map((issue, idx) => {
                          const meta = getIssueMeta(issue.type);
                          const resStatus = getIssueResolutionStatus(issue);
                          const isAuto = resStatus === "Auto-Corrected";

                          return (
                            <div
                              key={`${issue.type}-${issue.page}-${issue.line_number}-${idx}`}
                              className={`rounded-xl border p-3 text-xs ${meta.cardClass}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex flex-wrap items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                                  <span
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                                  >
                                    {meta.label}
                                  </span>
                                  <span>{issue.field}</span>
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${
                                      isAuto
                                        ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                                        : "border-amber-300 bg-amber-100 text-amber-800"
                                    }`}
                                  >
                                    {resStatus}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      jumpToLine(issue.page, issue.line_number)
                                    }
                                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-600 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-400"
                                  >
                                    P{issue.page}:L{issue.line_number}
                                  </button>
                                </div>
                              </div>

                              <p className="mt-1.5 leading-relaxed text-slate-700 dark:text-slate-200">
                                {issue.message}
                              </p>

                              {issue.source_text && (
                                <p className="mt-1.5 rounded-md bg-white/80 px-2.5 py-1 font-mono text-[10.5px] text-slate-700 dark:bg-slate-900/70 dark:text-slate-300">
                                  {issue.source_text}
                                </p>
                              )}

                              {(issue.expected !== null ||
                                issue.found !== null) && (
                                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10.5px]">
                                  <span>
                                    <span className="text-slate-500">
                                      Expected:
                                    </span>{" "}
                                    <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                                      {issue.expected ?? "—"}
                                    </strong>
                                  </span>
                                  <span>
                                    <span className="text-slate-500">
                                      Found:
                                    </span>{" "}
                                    <strong className="font-mono text-rose-700 dark:text-rose-300">
                                      {issue.found ?? "—"}
                                    </strong>
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-10 text-center dark:border-slate-700 dark:bg-slate-800/30">
                  <FileText className="h-7 w-7 text-slate-400" />
                  <p className="mt-2.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                    Ready for Live PDF Extraction
                  </p>
                  <p className="mt-1 max-w-sm text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                    Drop or select the PDF in the left panel to extract real
                    line-by-line content and run Week 2 verification checks. No
                    placeholder data is shown.
                  </p>
                </div>
              )
            ) : (
              <pre className="max-h-[480px] overflow-auto rounded-xl border border-slate-200/80 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-100 dark:border-slate-700">
                {viewMode === "json" ? jsonPayload : markdownPayload}
              </pre>
            )}

            {/* Action Bar */}
            <div className="focus-group-subtle mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copied JSON
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy JSON
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    jsonPayload,
                    `${record.fileName.replace(/\.[^.]+$/, "")}.json`,
                    "application/json"
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Download className="h-3.5 w-3.5" />
                Download JSON
              </button>
              <button
                type="button"
                disabled={
                  pdfLineItems.length === 0 && structuredFields.length === 0
                }
                onClick={handleExportCsv}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={!hasLiveExtraction && issues.length === 0}
                onClick={() => exportCorrectedPdf(record)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45 dark:border-emerald-500/40"
              >
                <FileDown className="h-3.5 w-3.5" />
                Download Corrected PDF
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
