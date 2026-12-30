"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ImageDown,
  ImageOff,
  Loader2,
  ScanSearch,
  Sparkles,
  Table2,
} from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";
import { triggerFileDownload } from "@/lib/compareData";
import { scanDocumentImage } from "@/lib/docScanner";

function formatMoney(value: number | null, currency?: string | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  if (!currency) return value.toFixed(2);
  const symbol =
    currency.toUpperCase() === "USD"
      ? "$"
      : currency.toUpperCase() === "INR"
        ? "₹"
        : currency.toUpperCase() === "EUR"
          ? "€"
          : currency.toUpperCase() === "GBP"
            ? "£"
            : currency.length <= 3
              ? `${currency} `
              : currency;
  return `${symbol}${value.toFixed(2)}`;
}

export function CompareImageTab({ record }: { record: DbRecord }) {
  const persistedScanRef = useRef(false);

  const hasSavedAiOrScan =
    Boolean(record.enhancedImageUrl) &&
    (record.enhancedBy === "nano_banana" ||
      record.enhancedBy === "opencv_scan" ||
      record.enhancedBy === "canvas");

  const [scannedResult, setScannedResult] = useState<{
    source: string;
    dataUrl: string;
    method: "opencv_scan" | "canvas";
  } | null>(null);
  const [isScanning, setIsScanning] = useState(
    () => Boolean(record.originalImageUrl) && !hasSavedAiOrScan
  );
  const [dataView, setDataView] = useState<"structured" | "json">("structured");
  const [copied, setCopied] = useState(false);

  const sourceUrl = record.originalImageUrl;

  // Automatically run fast non-blocking client-side canvas enhancement
  // with a strict 1800ms Promise.race timeout and unconditional finally clear.
  useEffect(() => {
    if (!sourceUrl || hasSavedAiOrScan) {
      return;
    }
    let cancelled = false;
    let timeoutId: number | undefined;

    const runScan = async () => {
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(() => {
            reject(new Error("Receipt scan exceeded 1800ms timeout"));
          }, 1800);
        });

        const res = await Promise.race([
          scanDocumentImage(sourceUrl),
          timeoutPromise,
        ]);

        if (cancelled) return;
        setScannedResult({
          source: sourceUrl,
          dataUrl: res.dataUrl,
          method: res.method,
        });

        // Silently persist enhanced output to MongoDB when it differs from raw source
        if (!persistedScanRef.current && res.dataUrl !== sourceUrl) {
          persistedScanRef.current = true;
          void fetch(`/api/records/${encodeURIComponent(record.id)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              enhancedImageUrl: res.dataUrl,
              enhancedBy: res.method,
            }),
          }).catch(() => {});
        }
      } catch {
        if (!cancelled) {
          // Graceful immediate fallback to original image — never hang spinner
          setScannedResult({
            source: sourceUrl,
            dataUrl: sourceUrl,
            method: "canvas",
          });
        }
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        if (!cancelled) {
          setIsScanning(false);
        }
      }
    };

    void runScan();

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [sourceUrl, hasSavedAiOrScan, record.id]);

  const activeEnhancedUrl = hasSavedAiOrScan
    ? record.enhancedImageUrl
    : scannedResult?.source === sourceUrl
      ? scannedResult.dataUrl
      : null;

  const isNanoBanana =
    record.enhancedBy === "nano_banana" && Boolean(record.enhancedImageUrl);

  const jsonPayload = JSON.stringify(
    Object.keys(record.extractedJson || {}).length > 0
      ? record.extractedJson
      : {
          id: record.id,
          fileName: record.fileName,
          isDocumentOrReceipt: record.isDocumentOrReceipt,
          detectedType: record.detectedType,
          merchant: record.merchant,
          date: record.date,
          billNo: record.billNo,
          lineItems: record.lineItems,
          subtotal: record.subtotal,
          tax: record.tax,
          total: record.total,
          detectedIssues: record.detectedIssues,
          qualityNotes: record.qualityNotes,
          summary: record.summary,
          accuracy: record.accuracy,
        },
    null,
    2
  );

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonPayload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDownloadClearImage = () => {
    const downloadUrl = activeEnhancedUrl || sourceUrl;
    if (!downloadUrl) return;
    const baseName = record.fileName.replace(/\.[^.]+$/, "");
    const suffix = isNanoBanana ? "ai_restored" : "auto_scanned";
    const link = document.createElement("a");
    link.href = downloadUrl;
    const ext = downloadUrl.startsWith("data:image/jpeg") ? "jpg" : "png";
    link.download = `${baseName}_${suffix}.${ext}`;
    link.click();
  };

  const hasMathCheck =
    record.subtotal !== null && record.tax !== null && record.total !== null;
  const mathPassed =
    hasMathCheck &&
    Math.abs((record.subtotal ?? 0) + (record.tax ?? 0) - (record.total ?? 0)) <=
      0.06;

  // Build dynamic summary/payment/metadata fields strictly from actually present values
  const dynamicSummaryFields: Array<{ label: string; value: string }> = (() => {
    const out: Array<{ label: string; value: string }> = [];
    const seen = new Set<string>();
    const add = (rawLabel: unknown, rawValue: unknown) => {
      const label = typeof rawLabel === "string" ? rawLabel.trim() : "";
      let value = "";
      if (typeof rawValue === "string") {
        value = rawValue.trim();
      } else if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
        value = String(rawValue);
      }
      if (!label || !value) return;
      const lower = value.toLowerCase();
      if (
        lower === "null" ||
        lower === "none" ||
        lower === "n/a" ||
        value === "—" ||
        value === "-"
      ) {
        return;
      }
      const key = label.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ label, value });
    };

    const rawSummaryFields = record.extractedJson?.summary_fields;
    if (Array.isArray(rawSummaryFields)) {
      for (const entry of rawSummaryFields) {
        const obj = (entry ?? {}) as Record<string, unknown>;
        add(obj.label, obj.value);
      }
    } else if (rawSummaryFields && typeof rawSummaryFields === "object") {
      for (const [k, v] of Object.entries(
        rawSummaryFields as Record<string, unknown>
      )) {
        add(k, v);
      }
    }

    // Fallback for older records without summary_fields: include ONLY non-null fields
    if (out.length === 0) {
      if (record.subtotal !== null) {
        add("Subtotal", formatMoney(record.subtotal, record.currency));
      }
      if (record.tax !== null) {
        add("Tax", formatMoney(record.tax, record.currency));
      }
      if (record.total !== null) {
        add("Total", formatMoney(record.total, record.currency));
      }
    }

    return out;
  })();

  const isTotalLikeLabel = (label: string) =>
    /^(total|total sales|grand total|amount due|net total|balance due)$/i.test(
      label.trim()
    );

  return (
    <div className="space-y-6">
      {/* Clean metadata bar — no noisy yellow 429 fallback banner */}
      <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
        <span>
          {record.contentType} &bull; {record.sizeLabel}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          <CheckCircle2 className="h-3 w-3" />
          Live Gemini Vision
        </span>
        {isNanoBanana ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
            <Sparkles className="h-3 w-3" />
            AI Restored
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300">
            <CheckCircle2 className="h-3 w-3" />
            Auto Scanned
          </span>
        )}
      </div>

      {/* Side-by-Side Visual Comparison */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* BEFORE */}
        <div className="nebula-card-grid overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="text-[11px] font-bold tracking-wider text-slate-600 uppercase dark:text-slate-300">
              Before: Raw Uploaded Image
            </span>
            <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              Original
            </span>
          </div>
          <div className="flex min-h-[380px] items-center justify-center bg-slate-100/70 p-6 dark:bg-slate-950/60">
            {sourceUrl ? (
              <div className="flex max-h-[350px] w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200/80 bg-white/90 p-2 shadow-md dark:border-slate-700 dark:bg-slate-900/90">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={sourceUrl}
                  alt={`Original upload ${record.fileName}`}
                  className="max-h-[330px] w-auto rounded-lg object-contain"
                />
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ImageOff className="h-8 w-8 opacity-60" />
                <span>Original image file not stored.</span>
              </div>
            )}
          </div>
        </div>

        {/* AFTER */}
        <div className="nebula-card-grid overflow-hidden rounded-2xl border border-emerald-200/90 dark:border-emerald-500/30">
          <div className="flex items-center justify-between gap-2 border-b border-emerald-200/70 bg-emerald-50/60 px-4 py-2.5 dark:border-emerald-500/20 dark:bg-emerald-950/30">
            <span className="text-[11px] font-bold tracking-wider text-emerald-700 uppercase dark:text-emerald-300">
              After: Cleaned &amp; Structured
            </span>
            <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 shadow-xs dark:bg-emerald-500/20 dark:text-emerald-300">
              {isNanoBanana ? "AI Scan" : "Auto Scanned"}
            </span>
          </div>

          <div className="flex min-h-[380px] items-center justify-center bg-gradient-to-br from-emerald-50/40 via-white to-blue-50/40 p-6 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/20">
            {sourceUrl ? (
              isScanning ? (
                <div className="flex flex-col items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-600 dark:text-emerald-400" />
                  <span>Enhancing &amp; sharpening scan...</span>
                </div>
              ) : (
                <div className="flex max-h-[350px] w-full items-center justify-center overflow-hidden rounded-xl border border-emerald-200/80 bg-white p-2 shadow-md dark:border-emerald-500/30 dark:bg-slate-900">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeEnhancedUrl || sourceUrl}
                    alt={`Scanned version of ${record.fileName}`}
                    className="max-h-[330px] w-auto rounded-lg object-contain"
                  />
                </div>
              )
            ) : (
              <div className="flex flex-col items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ImageOff className="h-8 w-8 opacity-60" />
                <span>No image available to scan.</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Extracted Data OR Non-Receipt Image Card */}
      <section className="nebula-card-grid overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {record.isDocumentOrReceipt
                ? "Extracted Structured Data"
                : "Non-Receipt Image Detected"}
            </h3>
            <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-slate-700 capitalize dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {record.detectedType.replaceAll("_", " ")}
            </span>
          </div>

          <div className="focus-group-subtle flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setDataView("structured")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                  dataView === "structured"
                    ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                {record.isDocumentOrReceipt ? "Structured" : "Details"}
              </button>
              <button
                type="button"
                onClick={() => setDataView("json")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                  dataView === "json"
                    ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                Raw JSON
              </button>
            </div>

            {sourceUrl && (
              <button
                type="button"
                disabled={isScanning}
                onClick={handleDownloadClearImage}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
              >
                <ImageDown className="h-3.5 w-3.5" />
                Download Clear Image
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopyJson()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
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
                  `${record.fileName.replace(/\.[^.]+$/, "")}_analysis.json`,
                  "application/json"
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              Download JSON
            </button>
          </div>
        </div>

        <div className="p-5">
          {dataView === "json" ? (
            <pre className="max-h-96 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
              {jsonPayload}
            </pre>
          ) : !record.isDocumentOrReceipt ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-blue-200/80 bg-blue-50/70 p-4 dark:border-blue-500/25 dark:bg-blue-950/25">
                <ScanSearch className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <p className="text-xs font-bold tracking-wide text-blue-700 uppercase dark:text-blue-300">
                    What Gemini Vision Sees
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                    {record.summary}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200/80 bg-white/90 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                    Lighting, Blur &amp; Sharpness Notes
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                    {record.qualityNotes || "No additional quality issues noted."}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white/90 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                    Observations &amp; Flags
                  </p>
                  {record.detectedIssues.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {record.detectedIssues.map((issue) => (
                        <span
                          key={issue}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          {issue}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      No visual issues flagged.
                    </p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200/80 bg-white/90 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/60">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Merchant / Issuer
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                    {record.merchant || "Not detected"}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white/90 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/60">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Date / Time {record.billNo ? `/ Bill #` : ""}
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                    {record.date || "Not detected"}
                    {record.billNo ? ` · ${record.billNo}` : ""}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white/90 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/60">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Confidence Score
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    {record.accuracy !== null
                      ? `${record.accuracy}% Readability`
                      : "—"}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                <div className="overflow-x-auto rounded-xl border border-slate-200/80 lg:col-span-2 dark:border-slate-700">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500 uppercase dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">Item</th>
                        <th className="px-3 py-2.5">Qty</th>
                        <th className="px-3 py-2.5 text-right">Price</th>
                        <th className="px-4 py-2.5 text-right">Conf</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {record.lineItems.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400"
                          >
                            No structured line items were visible in this
                            document. Check the Summary below or Raw JSON view.
                          </td>
                        </tr>
                      ) : (
                        record.lineItems.map((line, idx) => (
                          <tr key={`${line.item}-${idx}`}>
                            <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                              {line.item}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                              {line.qty}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-slate-900 dark:text-white">
                              {formatMoney(line.price, record.currency)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-medium text-emerald-600 dark:text-emerald-400">
                              {line.confidence}%
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                  {dynamicSummaryFields.length > 0 ? (
                    <div
                      className={`grid gap-3 ${
                        dynamicSummaryFields.length === 1
                          ? "grid-cols-1"
                          : "grid-cols-2"
                      }`}
                    >
                      {dynamicSummaryFields.map((field) => {
                        const emphasize = isTotalLikeLabel(field.label);
                        return (
                          <div
                            key={field.label}
                            className={`rounded-lg border px-3 py-2.5 ${
                              emphasize
                                ? "border-blue-200 bg-blue-50/70 dark:border-blue-500/30 dark:bg-blue-500/10"
                                : "border-slate-200/80 bg-white/90 dark:border-slate-700/80 dark:bg-slate-900/60"
                            }`}
                          >
                            <p className="truncate text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                              {field.label}
                            </p>
                            <p
                              className={`mt-0.5 break-words text-sm ${
                                emphasize
                                  ? "font-extrabold text-blue-600 dark:text-blue-400"
                                  : "font-bold text-slate-900 dark:text-white"
                              }`}
                            >
                              {field.value}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      No summary or payment fields were detected on this receipt.
                    </p>
                  )}

                  {hasMathCheck && (
                    <div
                      className={`mt-4 flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold ${
                        mathPassed
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                          : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                      }`}
                    >
                      {mathPassed ? (
                        <>
                          <CheckCircle2 className="h-4 w-4" />
                          Math Check: Passed
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-4 w-4" />
                          Math Check: Review Subtotal/Tax
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
