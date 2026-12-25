"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Code2,
  Copy,
  Check,
  Download,
  FileCode2,
  FileText,
  Info,
  Table2,
} from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";
import { triggerFileDownload } from "@/lib/compareData";

function formatValue(val: number | null, currency?: string | null): string {
  if (val === null || !Number.isFinite(val)) return "—";
  if (!currency) return val.toFixed(2);
  return `${currency}${val.toFixed(2)}`;
}

export function ComparePdfTab({ record }: { record: DbRecord }) {
  const [viewMode, setViewMode] = useState<"structured" | "json" | "markdown">(
    "structured"
  );
  const [copied, setCopied] = useState(false);

  const lineItems = Array.isArray(record.lineItems) ? record.lineItems : [];
  const extracted = (record.extractedJson ?? {}) as Record<string, unknown>;

  const hasStructuredFields =
    Boolean(record.merchant) ||
    Boolean(record.date) ||
    Boolean(record.billNo) ||
    record.subtotal !== null ||
    record.tax !== null ||
    record.total !== null ||
    lineItems.length > 0;

  const isFailedOrUnreadable =
    record.status === "Failed" ||
    extracted.status === "error" ||
    extracted.status === "unreadable";

  const errorMessage =
    typeof extracted.errorMessage === "string" && extracted.errorMessage.trim()
      ? extracted.errorMessage.trim()
      : null;

  const metadataEntries: Array<{ label: string; value: string }> = [];
  if (record.billNo) metadataEntries.push({ label: "Invoice / Bill #", value: record.billNo });
  if (record.merchant) metadataEntries.push({ label: "Vendor / Merchant", value: record.merchant });
  if (record.date) metadataEntries.push({ label: "Date", value: record.date });
  if (record.total !== null) {
    metadataEntries.push({
      label: "Total",
      value: formatValue(record.total, record.currency),
    });
  }

  const compressionInfo =
    typeof extracted.original_size_mb === "number" &&
    typeof extracted.compressed_size_mb === "number"
      ? {
          originalFile:
            typeof extracted.original_file === "string"
              ? extracted.original_file
              : null,
          originalSizeMB: extracted.original_size_mb,
          compressedSizeMB: extracted.compressed_size_mb,
          reductionPercent:
            typeof extracted.reduction_percent === "number"
              ? extracted.reduction_percent
              : null,
        }
      : null;

  const jsonPayload = JSON.stringify(
    Object.keys(extracted).length > 0
      ? extracted
      : {
          id: record.id,
          fileName: record.fileName,
          status: record.status,
          mimeType: record.mimeType,
          sizeLabel: record.sizeLabel,
          merchant: record.merchant,
          date: record.date,
          billNo: record.billNo,
          lineItems,
          subtotal: record.subtotal,
          tax: record.tax,
          total: record.total,
          summary: record.summary,
          accuracy: record.accuracy,
        },
    null,
    2
  );

  const markdownPayload = [
    `# ${record.fileName}`,
    "",
    `- **Type:** ${record.contentType}`,
    `- **Size:** ${record.sizeLabel}`,
    `- **Status:** ${record.status}`,
    `- **Summary:** ${record.summary}`,
    "",
    ...(metadataEntries.length > 0
      ? [
          "## Extracted Metadata",
          ...metadataEntries.map((m) => `- **${m.label}:** ${m.value}`),
          "",
        ]
      : []),
    ...(lineItems.length > 0
      ? [
          "## Line Items",
          "| # | Description | Qty | Price | Confidence |",
          "|---|---|---|---|---|",
          ...lineItems.map(
            (item, idx) =>
              `| ${idx + 1} | ${item.item} | ${item.qty} | ${formatValue(item.price, record.currency)} | ${item.confidence}% |`
          ),
          "",
        ]
      : ["_No extracted line items stored for this document._"]),
  ].join("\n");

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
    if (lineItems.length === 0) return;
    const header = ["#", "Description", "Qty", "Price", "Confidence (%)"];
    const rows = lineItems.map((i, idx) => [
      String(idx + 1),
      i.item,
      String(i.qty),
      String(i.price),
      String(i.confidence),
    ]);
    const csv = [header, ...rows]
      .map((line) =>
        line.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")
      )
      .join("\n");
    triggerFileDownload(
      csv,
      `${record.fileName.replace(/\.[^.]+$/, "")}_items.csv`,
      "text/csv;charset=utf-8;"
    );
  };

  return (
    <div className="space-y-6">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
        {record.contentType} &bull; {record.sizeLabel} &bull; {record.pipelineType}
      </p>

      {isFailedOrUnreadable && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/80 px-5 py-4 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <div>
            <p className="font-bold">Document Extraction Failed or Unreadable</p>
            <p className="mt-0.5 leading-relaxed">
              {errorMessage || record.summary}
            </p>
          </div>
        </div>
      )}

      {/* Split View: Left Stored File Details / Right Real Extracted Data */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left Pane: Real Stored File Details */}
        <section className="nebula-card-grid flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="text-[11px] font-bold tracking-wider text-slate-600 uppercase dark:text-slate-300">
              Stored Document Details
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {record.sizeLabel}
            </span>
          </div>

          <div className="flex flex-1 flex-col justify-center gap-4 bg-slate-50/50 p-6 dark:bg-slate-950/40">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                    {record.fileName}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    MIME: {record.mimeType} &bull; Status: {record.status}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                <p className="leading-relaxed">{record.summary}</p>
                {compressionInfo && (
                  <div className="mt-3 grid grid-cols-2 gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 dark:border-emerald-500/25 dark:bg-emerald-950/20">
                    <div>
                      <p className="text-[10px] font-semibold tracking-wide text-emerald-700 uppercase dark:text-emerald-400">
                        Original Size
                      </p>
                      <p className="mt-0.5 font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {compressionInfo.originalSizeMB} MB
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold tracking-wide text-emerald-700 uppercase dark:text-emerald-400">
                        Compressed Size
                      </p>
                      <p className="mt-0.5 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        {compressionInfo.compressedSizeMB} MB
                        {compressionInfo.reductionPercent !== null
                          ? ` (-${compressionInfo.reductionPercent}%)`
                          : ""}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {!hasStructuredFields && (
              <div className="flex items-start gap-2 rounded-xl border border-blue-200/80 bg-blue-50/70 px-3.5 py-2.5 text-[11.5px] text-blue-800 dark:border-blue-500/30 dark:bg-blue-950/25 dark:text-blue-200">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {errorMessage ||
                    "No raw document text preview or OCR extraction was stored for this record."}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Right Pane: Real Extracted Data */}
        <section className="nebula-card-grid flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="text-[11px] font-bold tracking-wider text-slate-600 uppercase dark:text-slate-300">
              Extracted Structured Data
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

          <div className="flex flex-1 flex-col justify-between p-5">
            {viewMode === "structured" ? (
              hasStructuredFields ? (
                <div className="space-y-4">
                  {metadataEntries.length > 0 && (
                    <div className="grid grid-cols-2 gap-2.5">
                      {metadataEntries.map((meta) => (
                        <div
                          key={meta.label}
                          className="rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-800/60"
                        >
                          <p className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                            {meta.label}
                          </p>
                          <p className="mt-0.5 truncate text-xs font-bold text-slate-900 dark:text-white">
                            {meta.value}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {lineItems.length > 0 ? (
                    <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-700">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50/70 text-[10.5px] font-semibold text-slate-500 uppercase dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
                          <tr>
                            <th className="px-3 py-2">Item</th>
                            <th className="px-2 py-2 text-right">Qty</th>
                            <th className="px-2 py-2 text-right">Price</th>
                            <th className="px-3 py-2 text-right">Conf.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                          {lineItems.map((item, idx) => (
                            <tr key={`${item.item}-${idx}`}>
                              <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                                {item.item}
                              </td>
                              <td className="px-2 py-2 text-right text-slate-600 dark:text-slate-300">
                                {item.qty}
                              </td>
                              <td className="px-2 py-2 text-right font-mono text-slate-800 dark:text-slate-200">
                                {formatValue(item.price, record.currency)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                                {item.confidence}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/30 dark:text-slate-400">
                      No line items were extracted for this document.
                    </p>
                  )}

                  {(record.subtotal !== null ||
                    record.tax !== null ||
                    record.total !== null) && (
                    <div className="flex flex-wrap items-center justify-end gap-4 border-t border-slate-200/80 pt-3 text-xs dark:border-slate-800">
                      {record.subtotal !== null && (
                        <span className="text-slate-600 dark:text-slate-300">
                          Subtotal:{" "}
                          <strong className="font-mono text-slate-900 dark:text-white">
                            {formatValue(record.subtotal, record.currency)}
                          </strong>
                        </span>
                      )}
                      {record.tax !== null && (
                        <span className="text-slate-600 dark:text-slate-300">
                          Tax:{" "}
                          <strong className="font-mono text-slate-900 dark:text-white">
                            {formatValue(record.tax, record.currency)}
                          </strong>
                        </span>
                      )}
                      {record.total !== null && (
                        <span className="text-slate-800 dark:text-white">
                          Total:{" "}
                          <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                            {formatValue(record.total, record.currency)}
                          </strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-10 text-center dark:border-slate-700 dark:bg-slate-800/30">
                  <FileText className="h-7 w-7 text-slate-400" />
                  <p className="mt-2.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                    No Extracted Document Content
                  </p>
                  <p className="mt-1 max-w-sm text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {errorMessage ||
                      "Only real database metadata is displayed here—never placeholder invoices. Switch to JSON to inspect the exact stored payload."}
                  </p>
                </div>
              )
            ) : (
              <pre className="max-h-80 overflow-auto rounded-xl border border-slate-200/80 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-100 dark:border-slate-700">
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
                disabled={lineItems.length === 0}
                onClick={handleExportCsv}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
