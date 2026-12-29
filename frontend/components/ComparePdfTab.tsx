"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileDown,
  FileText,
  FileUp,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Table2,
} from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";
import { triggerFileDownload } from "@/lib/compareData";
import { exportCorrectedPdf } from "@/lib/exportCorrectedPdf";
import {
  enhancePdfPageImage,
  isScannedOrBlurryPdf,
  renderAndEnhancePdfPage,
  renderPdfPageToImage,
  type EnhancedPdfPageResult,
} from "@/lib/pdfPageRenderer";
import { getPdfBlob, savePdfBlob } from "@/lib/pdfBlobStore";
import { useUploadedFiles } from "./UploadedFilesProvider";
import { PdfPipelineFlowchart } from "./PdfPipelineFlowchart";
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

type Severity = "critical" | "warning";

function getIssueSeverity(type: PdfIssueType): Severity {
  switch (type) {
    case "file_error":
    case "math_mismatch":
    case "cross_page_conflict":
    case "amount_words_mismatch":
    case "invalid_date":
    case "date_conflict":
      return "critical";
    default:
      return "warning";
  }
}

function getIssueLabel(type: PdfIssueType): string {
  switch (type) {
    case "file_error":
      return "File Error";
    case "missing_field":
      return "Missing Field";
    case "math_mismatch":
      return "Math Mismatch";
    case "duplicate_item":
      return "Duplicate Item";
    case "cross_page_conflict":
      return "Cross-Page Conflict";
    case "amount_words_mismatch":
      return "Words vs. Number";
    case "invalid_date":
      return "Invalid Date";
    case "ambiguous_date":
      return "Ambiguous Date";
    case "date_conflict":
      return "Date Conflict";
    case "unreadable_line":
      return "Unreadable Line";
    default:
      return "Low Confidence";
  }
}

function getSeverityStyles(severity: Severity) {
  if (severity === "critical") {
    return {
      rowClass:
        "border-l-4 border-l-rose-500 bg-rose-50/90 text-slate-900",
      activeRing: "ring-2 ring-inset ring-rose-500 bg-rose-100/90",
      badgeClass: "border-rose-300 bg-rose-100 text-rose-800",
      cardClass:
        "border-rose-300/90 bg-rose-50/70 dark:border-rose-500/40 dark:bg-rose-950/25",
      activeCardRing: "ring-2 ring-rose-500/50",
      strokeColor: "#f43f5e", // rose-500
    };
  }
  return {
    rowClass:
      "border-l-4 border-l-amber-400 bg-amber-50/85 text-slate-900",
    activeRing: "ring-2 ring-inset ring-amber-500 bg-amber-100/90",
    badgeClass: "border-amber-300 bg-amber-100 text-amber-800",
    cardClass:
      "border-amber-300/90 bg-amber-50/65 dark:border-amber-500/35 dark:bg-amber-950/20",
    activeCardRing: "ring-2 ring-amber-500/50",
    strokeColor: "#f59e0b", // amber-500
  };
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
      return "border-cyan-200 bg-cyan-50 text-cyan-700";
  }
}

function formatAmount(
  val: number | null | undefined,
  currency?: string | null
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const formatted = val.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(val) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return currency ? `${currency}${formatted}` : formatted;
}

interface PointerGeom {
  width: number;
  height: number;
  pathD: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  color: string;
}

export function ComparePdfTab({
  record,
  onRecordUpdated,
}: {
  record: DbRecord;
  onRecordUpdated?: (updated: DbRecord) => void;
}) {
  const { getPreview } = useUploadedFiles();
  const rootRef = useRef<HTMLDivElement>(null);
  const paperScrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const visualInputRef = useRef<HTMLInputElement>(null);
  const lineRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const issueCardRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const isScannedPdf = useMemo(() => isScannedOrBlurryPdf(record), [record]);
  const persistedOriginalUrl = record.originalImageUrl || null;
  const persistedEnhancedUrl = record.enhancedImageUrl || null;

  const [beforeViewMode, setBeforeViewMode] = useState<"lines" | "raw">("raw");
  const [serverPdfAttachedForId, setServerPdfAttachedForId] = useState<
    string | null
  >(null);
  const hasStoredServerPdf = Boolean(
    record.hasOriginalPdf || serverPdfAttachedForId === record.id
  );
  const [indexedDbPdfUrl, setIndexedDbPdfUrl] = useState<string | null>(null);
  const [attachingPdf, setAttachingPdf] = useState(false);
  const [attachPdfError, setAttachPdfError] = useState<string | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [useCanvasFallback, setUseCanvasFallback] = useState(false);
  const [fallbackPageUrl, setFallbackPageUrl] = useState<string | null>(null);
  const [fallbackPageCount, setFallbackPageCount] = useState<number>(1);
  const [afterPreviewMode, setAfterPreviewMode] = useState<"clear" | "scan">(
    "clear"
  );
  const [infoViewMode, setInfoViewMode] = useState<
    "info" | "json" | "markdown"
  >("info");
  const [localPdfUrl, setLocalPdfUrl] = useState<string | null>(null);
  const [visualPage, setVisualPage] = useState(1);
  const [visualResult, setVisualResult] =
    useState<EnhancedPdfPageResult | null>(null);
  const [autoEnhancedUrl, setAutoEnhancedUrl] = useState<string | null>(null);
  const [autoEnhancedMethod, setAutoEnhancedMethod] = useState<
    "opencv_scan" | "canvas" | null
  >(null);
  const [visualLoading, setVisualLoading] = useState(false);
  const [visualError, setVisualError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [hoveredIssueIdx, setHoveredIssueIdx] = useState<number | null>(null);
  const [lockedIssueIdx, setLockedIssueIdx] = useState<number | null>(null);
  const [expandedIssues, setExpandedIssues] = useState<Set<number>>(
    () => new Set()
  );
  const [pointer, setPointer] = useState<PointerGeom | null>(null);

  // Clean up object URLs on unmount or replace
  useEffect(() => {
    return () => {
      if (localPdfUrl) URL.revokeObjectURL(localPdfUrl);
    };
  }, [localPdfUrl]);

  useEffect(() => {
    return () => {
      if (indexedDbPdfUrl) URL.revokeObjectURL(indexedDbPdfUrl);
    };
  }, [indexedDbPdfUrl]);

  // Detect mobile viewport so we can gracefully fall back to pdf.js canvas rendering
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobileViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Load raw PDF blob from browser IndexedDB fallback keyed by record.id
  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    async function loadFromIdb() {
      const blob = await getPdfBlob(record.id);
      if (!active || !blob) return;
      createdUrl = URL.createObjectURL(blob);
      setIndexedDbPdfUrl(createdUrl);
    }

    void loadFromIdb();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [record.id]);

  const serverPdfUrl = hasStoredServerPdf
    ? `/api/records/${encodeURIComponent(record.id)}/file`
    : null;
  const sessionPreview = getPreview(record.fileName);
  const availableRawPdfUrl =
    localPdfUrl ||
    indexedDbPdfUrl ||
    serverPdfUrl ||
    (sessionPreview?.mimeType === "application/pdf"
      ? sessionPreview.dataUrl
      : null);

  // Render crisp pdf.js canvas fallback when on mobile or when user switches to Canvas Preview
  useEffect(() => {
    if (!availableRawPdfUrl || (!isMobileViewport && !useCanvasFallback)) {
      return;
    }
    let active = true;

    async function renderFallbackPage() {
      try {
        const rendered = await renderPdfPageToImage(
          availableRawPdfUrl!,
          visualPage,
          { maxEdge: 1400, mimeType: "image/png" }
        );
        if (active) {
          setFallbackPageUrl(rendered.dataUrl);
          setFallbackPageCount(rendered.pageCount);
        }
      } catch {
        // Keep persisted original image fallback if available
      }
    }

    void renderFallbackPage();
    return () => {
      active = false;
    };
  }, [availableRawPdfUrl, isMobileViewport, useCanvasFallback, visualPage]);

  // Automatically enhance persisted originalImageUrl if enhancedImageUrl wasn't saved yet
  useEffect(() => {
    if (!persistedOriginalUrl || persistedEnhancedUrl || !isScannedPdf) return;
    let active = true;

    async function runAutoEnhance() {
      setVisualLoading(true);
      try {
        const res = await enhancePdfPageImage(persistedOriginalUrl!);
        if (active) {
          setAutoEnhancedUrl(res.enhancedDataUrl);
          setAutoEnhancedMethod(res.method);
        }
      } catch {
        // Crystal Clear View still renders cleanly
      } finally {
        if (active) setVisualLoading(false);
      }
    }

    void runAutoEnhance();
    return () => {
      active = false;
    };
  }, [persistedOriginalUrl, persistedEnhancedUrl, isScannedPdf]);

  // Automatically render & enhance local PDF URL (for multi-page browsing or older records without persisted page image)
  useEffect(() => {
    if (!availableRawPdfUrl || !isScannedPdf) return;
    if (persistedOriginalUrl && visualPage === 1 && !localPdfUrl) return;
    let active = true;

    async function runEnhance() {
      setVisualLoading(true);
      setVisualError(null);
      try {
        const res = await renderAndEnhancePdfPage(
          availableRawPdfUrl!,
          visualPage
        );
        if (active) {
          setVisualResult(res);
          setBeforeViewMode((prev) => (prev === "lines" ? "raw" : prev));
        }
      } catch (err) {
        if (active) {
          setVisualError(
            err instanceof Error
              ? err.message
              : "Could not render PDF page for visual enhancement."
          );
        }
      } finally {
        if (active) setVisualLoading(false);
      }
    }

    void runEnhance();
    return () => {
      active = false;
    };
  }, [availableRawPdfUrl, isScannedPdf, visualPage, persistedOriginalUrl, localPdfUrl]);

  const originalScanSrc =
    visualResult?.originalDataUrl ?? persistedOriginalUrl ?? null;
  const restoredScanSrc =
    visualResult?.enhancedDataUrl ??
    persistedEnhancedUrl ??
    autoEnhancedUrl ??
    null;
  const restoredMethod =
    visualResult?.method ??
    (persistedEnhancedUrl ? record.enhancedBy : null) ??
    autoEnhancedMethod ??
    "canvas";

  const extracted = useMemo(
    () => (record.extractedJson ?? {}) as Record<string, unknown>,
    [record.extractedJson]
  );

  const rawLines = useMemo(
    () =>
      Array.isArray(extracted.raw_lines)
        ? (extracted.raw_lines as PdfRawLine[])
        : [],
    [extracted]
  );
  const structuredFields = useMemo(
    () =>
      Array.isArray(extracted.structured_fields)
        ? (extracted.structured_fields as PdfStructuredField[])
        : [],
    [extracted]
  );
  const pdfLineItems = useMemo<PdfLineItem[]>(
    () =>
      Array.isArray(extracted.line_items)
        ? (extracted.line_items as PdfLineItem[])
        : record.lineItems.map((it, idx) => ({
            item: it.item,
            qty: it.qty,
            amount: it.price,
            confidence: it.confidence,
            line_number: idx + 1,
            page: 1,
          })),
    [extracted, record.lineItems]
  );
  const pageMetadata = useMemo(
    () =>
      Array.isArray(extracted.page_metadata)
        ? (extracted.page_metadata as PdfPageMeta[])
        : [],
    [extracted]
  );
  const normalizedSummary = (extracted.normalized_summary ??
    null) as PdfNormalizedSummary | null;
  const issues = useMemo(
    () =>
      Array.isArray(extracted.issues)
        ? (extracted.issues as PdfVerificationIssue[])
        : [],
    [extracted]
  );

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

  const isFailedFile =
    fileStatus !== "ok" ||
    extracted.status === "error" ||
    extracted.status === "unreadable" ||
    record.status === "Failed";

  const activeIssueIdx = hoveredIssueIdx ?? lockedIssueIdx;
  const activeIssue =
    activeIssueIdx !== null ? (issues[activeIssueIdx] ?? null) : null;
  const activeLineKey = activeIssue
    ? `${activeIssue.page}:${activeIssue.line_number}`
    : null;

  // Group issues by line key for highlighting in BEFORE document view
  const issuesByLine = useMemo(() => {
    const map = new Map<string, PdfVerificationIssue[]>();
    for (const iss of issues) {
      const key = `${iss.page}:${iss.line_number}`;
      const existing = map.get(key) ?? [];
      existing.push(iss);
      map.set(key, existing);
    }
    return map;
  }, [issues]);

  // All page numbers from lines & page metadata
  const pages = useMemo(() => {
    const set = new Set<number>();
    for (const l of rawLines) set.add(l.page);
    for (const pm of pageMetadata) set.add(pm.page);
    return Array.from(set).sort((a, b) => a - b);
  }, [rawLines, pageMetadata]);

  const pageMetaByNum = useMemo(() => {
    const map = new Map<number, PdfPageMeta>();
    for (const pm of pageMetadata) map.set(pm.page, pm);
    return map;
  }, [pageMetadata]);

  // Compute SVG connector line from active error card -> exact highlighted line
  const recomputePointer = useCallback(() => {
    if (activeIssueIdx === null || beforeViewMode !== "lines") {
      setPointer(null);
      return;
    }
    const issue = issues[activeIssueIdx];
    const rootEl = rootRef.current;
    const cardEl = issueCardRefs.current.get(activeIssueIdx);
    const lineEl = issue
      ? lineRefs.current.get(`${issue.page}:${issue.line_number}`)
      : null;

    if (!rootEl || !cardEl || !lineEl || !issue) {
      setPointer(null);
      return;
    }

    const rootRect = rootEl.getBoundingClientRect();
    const cardRect = cardEl.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();

    // Anchor on the right edge of the error card and route cleanly along the right channel into the target line
    const startX = cardRect.right - rootRect.left;
    const startY = cardRect.top - rootRect.top + Math.min(26, cardRect.height / 2);

    const endX = lineRect.right - rootRect.left;
    const endY = lineRect.top - rootRect.top + lineRect.height / 2;

    const railX = Math.max(startX, endX) + 18;
    const pathD = `M ${startX} ${startY} C ${railX} ${startY}, ${railX} ${endY}, ${endX} ${endY}`;

    const severity = getIssueSeverity(issue.type);
    const color = getSeverityStyles(severity).strokeColor;

    setPointer({
      width: rootRect.width + 28,
      height: rootRect.height,
      pathD,
      startX,
      startY,
      endX,
      endY,
      color,
    });
  }, [activeIssueIdx, beforeViewMode, issues]);

  // Auto-scroll target line inside BEFORE view & update SVG pointer
  useEffect(() => {
    if (activeIssueIdx === null || beforeViewMode !== "lines") {
      const clearId = window.requestAnimationFrame(() => setPointer(null));
      return () => window.cancelAnimationFrame(clearId);
    }

    const issue = issues[activeIssueIdx];
    if (!issue) return;

    const lineEl = lineRefs.current.get(`${issue.page}:${issue.line_number}`);
    const scrollContainer = paperScrollRef.current;

    if (lineEl && scrollContainer) {
      const lineTop = lineEl.offsetTop;
      const lineBottom = lineTop + lineEl.offsetHeight;
      const viewTop = scrollContainer.scrollTop;
      const viewBottom = viewTop + scrollContainer.clientHeight;
      if (lineTop < viewTop + 16 || lineBottom > viewBottom - 16) {
        scrollContainer.scrollTo({
          top: Math.max(0, lineTop - scrollContainer.clientHeight / 2 + 16),
          behavior: "smooth",
        });
      }
    }

    const rafId = window.requestAnimationFrame(recomputePointer);
    const settleTimer = window.setTimeout(recomputePointer, 320);

    const onScrollOrResize = () => {
      window.requestAnimationFrame(recomputePointer);
    };
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [activeIssueIdx, beforeViewMode, issues, recomputePointer]);

  const toggleIssueCard = (idx: number) => {
    setExpandedIssues((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
    setLockedIssueIdx((prev) => (prev === idx ? null : idx));
    window.setTimeout(recomputePointer, 260);
  };

  const runLivePdfAnalysis = async (file: File) => {
    if (analyzing) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    if (localPdfUrl) URL.revokeObjectURL(localPdfUrl);
    setLocalPdfUrl(URL.createObjectURL(file));

    // Persist raw PDF bytes to server + IndexedDB in parallel with analysis
    const pdfForm = new FormData();
    pdfForm.append("file", file);
    const persistPdfPromise = Promise.allSettled([
      fetch(`/api/records/${encodeURIComponent(record.id)}/file`, {
        method: "PUT",
        body: pdfForm,
      }).then((r) => {
        if (r.ok) setServerPdfAttachedForId(record.id);
      }),
      savePdfBlob(record.id, file),
    ]);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("recordId", record.id);

      const [res] = await Promise.all([
        fetch("/api/analyze-pdf", {
          method: "POST",
          body: formData,
        }),
        persistPdfPromise,
      ]);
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
    if (file) void runLivePdfAnalysis(file);
    event.target.value = "";
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void runLivePdfAnalysis(file);
  };

  const handleLoadVisualPdf = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setAttachingPdf(true);
    setAttachPdfError(null);
    if (localPdfUrl) URL.revokeObjectURL(localPdfUrl);
    const url = URL.createObjectURL(file);
    setLocalPdfUrl(url);
    setVisualPage(1);
    setVisualError(null);
    setBeforeViewMode("raw");

    try {
      await savePdfBlob(record.id, file);
      const pdfForm = new FormData();
      pdfForm.append("file", file);
      const res = await fetch(
        `/api/records/${encodeURIComponent(record.id)}/file`,
        {
          method: "PUT",
          body: pdfForm,
        }
      );
      if (res.ok) {
        setServerPdfAttachedForId(record.id);
        if (onRecordUpdated) {
          onRecordUpdated({ ...record, hasOriginalPdf: true });
        }
      } else {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setAttachPdfError(
          body.error || "PDF loaded locally for this session (could not save to server)."
        );
      }
    } catch {
      setAttachPdfError(
        "PDF loaded locally for this session (server upload failed)."
      );
    } finally {
      setAttachingPdf(false);
    }
  };

  // Dynamic financial summary rows (zero hardcoded/empty entries)
  const financialRows: Array<{ label: string; value: string; corrected?: boolean }> = [];
  if (normalizedSummary) {
    if (normalizedSummary.subtotal !== null) {
      financialRows.push({
        label: "Subtotal",
        value: formatAmount(normalizedSummary.subtotal, currency),
      });
    }
    if (normalizedSummary.tax !== null) {
      financialRows.push({
        label: "Tax",
        value: formatAmount(normalizedSummary.tax, currency),
      });
    }
    if (normalizedSummary.discount !== null) {
      financialRows.push({
        label: "Discount",
        value: `-${formatAmount(normalizedSummary.discount, currency)}`,
      });
    }
    if (normalizedSummary.grand_total !== null) {
      const totalFix = issues.find(
        (i) =>
          getIssueResolutionStatus(i) === "Auto-Corrected" &&
          /^(grand\s*total|total\s*amount|total\s*payable|total\s*due|total\s*fees?|total\s*sales|net\s*total|total)$/i.test(
            i.field.trim()
          )
      );
      financialRows.push({
        label: "Reported Total",
        value: formatAmount(normalizedSummary.grand_total, currency),
      });
      if (totalFix?.expected) {
        financialRows.push({
          label: "Calculated Sum",
          value: currency ? `${currency}${totalFix.expected}` : totalFix.expected,
          corrected: true,
        });
      }
    }
    if (normalizedSummary.amount_paid !== null) {
      financialRows.push({
        label: "Amount Paid",
        value: formatAmount(normalizedSummary.amount_paid, currency),
      });
    }
    if (normalizedSummary.change_or_balance !== null) {
      financialRows.push({
        label: "Change / Balance",
        value: formatAmount(normalizedSummary.change_or_balance, currency),
      });
    }
  } else {
    if (record.subtotal !== null) {
      financialRows.push({
        label: "Subtotal",
        value: formatAmount(record.subtotal, currency),
      });
    }
    if (record.tax !== null) {
      financialRows.push({
        label: "Tax",
        value: formatAmount(record.tax, currency),
      });
    }
    if (record.total !== null) {
      financialRows.push({
        label: "Reported Total",
        value: formatAmount(record.total, currency),
      });
    }
  }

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
    validationStatus ? `- **Validation:** ${validationStatus}` : null,
    fileStatus !== "ok" ? `- **File Status:** ${fileStatus}` : null,
    "",
    ...(structuredFields.length > 0
      ? [
          "## Extracted Fields",
          ...structuredFields.map(
            (f) =>
              `- **${f.label}** *(P${f.page}:L${f.line_number}, ${f.confidence}%)*: ${f.value ?? "[MISSING]"}`
          ),
          "",
        ]
      : []),
    ...(pdfLineItems.length > 0
      ? [
          "## Line Items",
          "| # | Item | Qty | Unit Price | Amount | Ref | Conf. |",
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
          "## Issues & Corrections",
          ...issues.map(
            (iss) =>
              `- **[${getIssueLabel(iss.type)}] [${getIssueResolutionStatus(iss)}] P${iss.page}:L${iss.line_number}:** ${iss.message}`
          ),
        ]
      : []),
  ]
    .filter((l): l is string => l !== null)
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
              "Merged Pages",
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
    <div ref={rootRef} className="relative space-y-8 pb-4">
      {/* Live SVG Connector Pointer Overlay */}
      {pointer && (
        <svg
          aria-hidden="true"
          width={pointer.width}
          height={pointer.height}
          className="pointer-events-none absolute top-0 left-0 z-30 hidden overflow-visible lg:block"
        >
          <path
            d={pointer.pathD}
            fill="none"
            stroke={pointer.color}
            strokeWidth={2.2}
            strokeDasharray="5 4"
            strokeLinecap="round"
            className="transition-all duration-200"
          />
          <circle cx={pointer.startX} cy={pointer.startY} r={4.5} fill={pointer.color} />
          <polygon
            points={`${pointer.endX},${pointer.endY} ${pointer.endX + 9},${pointer.endY - 5} ${pointer.endX + 9},${pointer.endY + 5}`}
            fill={pointer.color}
          />
        </svg>
      )}

      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={handleFileChange}
      />
      <input
        ref={visualInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={handleLoadVisualPdf}
      />

      {/* Compact Top Meta Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate-500 dark:text-slate-400">
            {record.contentType} &bull; {record.sizeLabel}
          </span>
          {record.compressedNote && (
            <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
              {record.compressedNote}
            </span>
          )}
          {validationStatus === "PASSED" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              PASSED
            </span>
          )}
          {validationStatus === "FAILED" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              FAILED ({issues.length})
            </span>
          )}
          {autoCorrectedCount > 0 && (
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
              {autoCorrectedCount} Auto-Corrected
            </span>
          )}
          {manualReviewCount > 0 && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              {manualReviewCount} Manual Review
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={analyzing}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-60 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
        >
          {analyzing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Extracting...
            </>
          ) : (
            <>
              <FileUp className="h-3.5 w-3.5" />
              {hasLiveExtraction ? "Re-run Extraction" : "Extract & Verify PDF"}
            </>
          )}
        </button>
      </div>

      {analyzeError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{analyzeError}</span>
        </div>
      )}

      {isFailedFile && rawLines.length === 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 p-5 text-xs text-rose-900 dark:border-rose-500/35 dark:bg-rose-950/35 dark:text-rose-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <p className="text-sm font-bold">
              {fileStatus === "encrypted"
                ? "Encrypted / Password-Protected PDF"
                : fileStatus === "invalid_magic_bytes"
                  ? "Invalid PDF Signature (Mismatched Extension)"
                  : fileStatus === "empty"
                    ? "Empty File (0 Bytes)"
                    : fileStatus === "corrupted"
                      ? "Corrupted / Truncated PDF"
                      : "Document Extraction Failed"}
            </p>
            <p className="mt-1 leading-relaxed">{fileError || record.summary}</p>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SECTION 1: BEFORE — RAW DOCUMENT (EMBEDDED PDF BY DEFAULT)          */}
      {/* =================================================================== */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold tracking-tight text-cyan-600 md:text-2xl dark:text-cyan-400">
            BEFORE: RAW DOCUMENT
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {lockedIssueIdx !== null && beforeViewMode === "lines" && (
              <button
                type="button"
                onClick={() => setLockedIssueIdx(null)}
                className="cursor-pointer rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Clear pinpoint
              </button>
            )}
            <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setBeforeViewMode("raw")}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold ${
                  beforeViewMode === "raw"
                    ? "bg-white text-cyan-700 shadow-xs dark:bg-slate-900 dark:text-cyan-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                Original PDF
              </button>
              <button
                type="button"
                onClick={() => setBeforeViewMode("lines")}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold ${
                  beforeViewMode === "lines"
                    ? "bg-white text-cyan-700 shadow-xs dark:bg-slate-900 dark:text-cyan-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                Line-by-Line Text
              </button>
            </div>
            {availableRawPdfUrl && beforeViewMode === "raw" && !isMobileViewport && (
              <button
                type="button"
                onClick={() => setUseCanvasFallback((prev) => !prev)}
                className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                {useCanvasFallback ? "PDF Viewer" : "Canvas Preview"}
              </button>
            )}
            {availableRawPdfUrl && (
              <a
                href={availableRawPdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1 text-xs font-semibold text-cyan-700 hover:bg-cyan-100"
              >
                Open PDF
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm dark:border-slate-700/80 dark:bg-slate-900/60">
          {beforeViewMode === "raw" ? (
            availableRawPdfUrl ? (
              isMobileViewport || useCanvasFallback ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-200 bg-cyan-50 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-800">
                      Original PDF &middot; Page {visualPage}
                      {fallbackPageCount > 1 ? ` of ${fallbackPageCount}` : ""}
                    </span>
                    {fallbackPageCount > 1 && (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={visualPage <= 1}
                          onClick={() => setVisualPage((p) => Math.max(1, p - 1))}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={visualPage >= fallbackPageCount}
                          onClick={() =>
                            setVisualPage((p) =>
                              Math.min(fallbackPageCount, p + 1)
                            )
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Next
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  {fallbackPageUrl || originalScanSrc ? (
                    <div className="flex justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100 p-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={fallbackPageUrl || originalScanSrc!}
                        alt={`Original PDF page ${visualPage}`}
                        className="max-h-[600px] w-auto rounded-lg object-contain shadow-sm"
                      />
                    </div>
                  ) : (
                    <iframe
                      src={`${availableRawPdfUrl}#toolbar=1&view=FitH`}
                      title={record.fileName}
                      className="min-h-[600px] w-full rounded-xl border border-slate-200 bg-white"
                    />
                  )}
                </div>
              ) : (
                <iframe
                  src={`${availableRawPdfUrl}#toolbar=1&view=FitH`}
                  title={record.fileName}
                  className="min-h-[600px] w-full rounded-xl border border-slate-200 bg-white"
                />
              )
            ) : (
              /* Graceful fallback for older records uploaded before raw PDF persistence */
              <div className="space-y-4">
                <div className="flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-cyan-300/80 bg-cyan-50/40 px-6 py-7 text-center dark:border-cyan-500/30 dark:bg-cyan-950/15">
                  <FileText className="h-7 w-7 text-cyan-600 dark:text-cyan-400" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Original PDF not yet attached for this older record
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Attach <strong>{record.fileName}</strong> once to embed
                      the real PDF viewer permanently here.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={attachingPdf}
                    onClick={() => visualInputRef.current?.click()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-cyan-700 disabled:opacity-60"
                  >
                    {attachingPdf ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Attaching PDF...
                      </>
                    ) : (
                      <>
                        <FileUp className="h-3.5 w-3.5" />
                        Attach Original PDF to Preview
                      </>
                    )}
                  </button>
                  {attachPdfError && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      {attachPdfError}
                    </p>
                  )}
                </div>

                {originalScanSrc && (
                  <div className="flex justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100 p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={originalScanSrc}
                      alt={`Saved page snapshot for ${record.fileName}`}
                      className="max-h-[520px] w-auto rounded-lg object-contain shadow-sm"
                    />
                  </div>
                )}
              </div>
            )
          ) : rawLines.length > 0 ? (
            <div
              ref={paperScrollRef}
              className="max-h-[440px] space-y-5 overflow-y-auto pr-2"
            >
              {pages.map((pageNum) => {
                const pageLines = rawLines
                  .filter((l) => l.page === pageNum)
                  .sort((a, b) => a.line_number - b.line_number);
                const meta = pageMetaByNum.get(pageNum);

                return (
                  <div
                    key={pageNum}
                    className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11px] font-bold tracking-wide text-slate-600 uppercase">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>Page {pageNum}</span>
                        {meta && meta.type !== "document" && (
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold normal-case ${getPageClassBadge(meta.type)}`}
                          >
                            {meta.type.replaceAll("_", " ")}
                          </span>
                        )}
                        {meta?.orientation === "landscape" && (
                          <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 normal-case">
                            landscape
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10.5px] text-slate-500">
                        {pageLines.length} lines
                      </span>
                    </div>

                    {pageLines.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs text-slate-400 italic">
                        {meta?.notes || "Blank / separator page"}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {pageLines.map((line) => {
                          const key = `${line.page}:${line.line_number}`;
                          const lineIssues = issuesByLine.get(key) ?? [];
                          const hasCritical = lineIssues.some(
                            (i) => getIssueSeverity(i.type) === "critical"
                          );
                          const severity: Severity = hasCritical
                            ? "critical"
                            : "warning";
                          const styles = getSeverityStyles(severity);
                          const isTargeted = activeLineKey === key;

                          return (
                            <div
                              key={key}
                              ref={(el) => {
                                if (el) lineRefs.current.set(key, el);
                                else lineRefs.current.delete(key);
                              }}
                              className={`px-4 py-2.5 text-xs transition-colors ${
                                lineIssues.length > 0
                                  ? styles.rowClass
                                  : "text-slate-800 hover:bg-slate-50/70"
                              } ${isTargeted ? styles.activeRing : ""}`}
                            >
                              <div className="flex items-start gap-3">
                                <span className="w-8 shrink-0 select-none font-mono text-[11px] font-semibold text-slate-400">
                                  L{line.line_number}
                                </span>
                                <span
                                  className={`flex-1 break-words font-mono text-[12px] leading-relaxed ${
                                    lineIssues.length > 0 ? "font-semibold" : ""
                                  }`}
                                >
                                  {line.text}
                                </span>
                                {lineIssues.length > 0 && (
                                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                                    {lineIssues.map((iss, idx) => {
                                      const issStyles = getSeverityStyles(
                                        getIssueSeverity(iss.type)
                                      );
                                      return (
                                        <span
                                          key={`${key}-${idx}`}
                                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${issStyles.badgeClass}`}
                                        >
                                          {getIssueLabel(iss.type)}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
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
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`flex min-h-[200px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
                isDragging
                  ? "border-cyan-500 bg-cyan-50/60"
                  : "border-slate-300 bg-slate-50/60 hover:border-cyan-400"
              }`}
            >
              {analyzing ? (
                <Loader2 className="h-7 w-7 animate-spin text-cyan-600" />
              ) : (
                <FileText className="h-7 w-7 text-cyan-600" />
              )}
              <p className="mt-3 text-sm font-bold text-slate-900">
                {analyzing
                  ? "Extracting & verifying PDF..."
                  : `Drop or select "${record.fileName}"`}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* =================================================================== */}
      {/* SECTION 2: AFTER — EXTRACTED & VERIFIED DATA                        */}
      {/* =================================================================== */}
      <section className="space-y-6">
        <h2 className="text-xl font-bold tracking-tight text-emerald-600 md:text-2xl dark:text-emerald-400">
          AFTER: EXTRACTED &amp; VERIFIED DATA
        </h2>

        {/* Crystal-Clear Restored Document Preview (default automatic view — zero blur or reload needed) */}
        {(hasLiveExtraction || Boolean(restoredScanSrc) || isScannedPdf) && (
          <div className="nebula-card-grid overflow-hidden rounded-2xl border border-emerald-200/90 p-6 dark:border-emerald-500/35">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold tracking-wide text-slate-900 uppercase dark:text-white">
                    Enhanced &amp; Clarified Document Preview
                  </h3>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {afterPreviewMode === "clear" ? (
                      <>
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                          Reconstructed Crisp Layout
                        </span>
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                          Zero Blur / Pure White Sheet
                        </span>
                      </>
                    ) : (
                      <>
                        {(
                          visualResult?.appliedSteps ?? [
                            "Contrast Enhanced",
                            "Noise Reduced",
                            "Sharpened",
                          ]
                        ).map((step) => (
                          <span
                            key={step}
                            className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                          >
                            {step}
                          </span>
                        ))}
                        {restoredScanSrc && (
                          <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                            {restoredMethod === "opencv_scan"
                              ? "OpenCV.js Restored"
                              : "Canvas Enhanced"}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setAfterPreviewMode("clear")}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold ${
                      afterPreviewMode === "clear"
                        ? "bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400"
                        : "text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    Crystal Clear View
                  </button>
                  <button
                    type="button"
                    onClick={() => setAfterPreviewMode("scan")}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold ${
                      afterPreviewMode === "scan"
                        ? "bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400"
                        : "text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    Restored Scan
                  </button>
                </div>

                {afterPreviewMode === "scan" && restoredScanSrc && (
                  <button
                    type="button"
                    onClick={() => {
                      const a = document.createElement("a");
                      a.href = restoredScanSrc;
                      a.download = `restored_p${visualResult?.pageNumber ?? 1}_${record.fileName.replace(/\.pdf$/i, "")}.png`;
                      a.click();
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Clear Page
                  </button>
                )}
              </div>
            </div>

            {afterPreviewMode === "clear" ? (
              /* Reconstructed Pure-White Sharp Document Sheet (100% real extracted data) */
              <div className="mx-auto max-w-3xl rounded-xl border border-slate-300/90 bg-white p-6 text-slate-900 shadow-md sm:p-8">
                {/* Sheet Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
                  <div>
                    <p className="text-[10px] font-bold tracking-[0.16em] text-slate-500 uppercase">
                      {typeof extracted.doc_type === "string" &&
                      extracted.doc_type.trim()
                        ? extracted.doc_type
                        : "Verified Document"}
                    </p>
                    <h4 className="mt-1 text-xl font-extrabold tracking-tight text-slate-950">
                      {record.merchant || record.fileName}
                    </h4>
                  </div>

                  <div className="space-y-1 text-right text-xs">
                    {record.billNo && (
                      <p className="font-mono font-bold text-slate-800">
                        Ref: {record.billNo}
                      </p>
                    )}
                    {record.date && (
                      <p className="font-medium text-slate-600">
                        Date: {record.date}
                      </p>
                    )}
                    {validationStatus && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                          validationStatus === "PASSED"
                            ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                            : "border-rose-300 bg-rose-50 text-rose-800"
                        }`}
                      >
                        {validationStatus === "PASSED" ? (
                          <ShieldCheck className="h-3 w-3" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        {validationStatus}
                      </span>
                    )}
                  </div>
                </div>

                {/* Sheet Metadata Grid */}
                {structuredFields.length > 0 && (
                  <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-2.5 border-b border-slate-200 pb-5 sm:grid-cols-2">
                    {structuredFields.map((f, idx) => {
                      const isMissing = !f.value || f.value.trim() === "";
                      return (
                        <div
                          key={`sheet-f-${idx}`}
                          className="flex items-baseline justify-between gap-3 border-b border-dotted border-slate-200 pb-1 text-xs"
                        >
                          <span className="font-semibold text-slate-600">
                            {f.label}
                          </span>
                          <span
                            className={`text-right font-mono font-bold ${
                              isMissing ? "text-rose-700" : "text-slate-950"
                            }`}
                          >
                            {isMissing ? "[MISSING]" : f.value}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Sheet Line Items Table */}
                {pdfLineItems.length > 0 && (
                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b-2 border-slate-800 text-[10.5px] font-bold tracking-wider text-slate-700 uppercase">
                          <th className="w-8 py-2">#</th>
                          <th className="py-2">Description</th>
                          <th className="py-2 text-right">Qty</th>
                          <th className="py-2 text-right">Unit Price</th>
                          <th className="py-2 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {pdfLineItems.map((it, idx) => (
                          <tr key={`sheet-li-${idx}`}>
                            <td className="py-2.5 font-mono text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 font-semibold text-slate-900">
                              {it.item}
                            </td>
                            <td className="py-2.5 text-right font-mono text-slate-700">
                              {it.qty}
                            </td>
                            <td className="py-2.5 text-right font-mono text-slate-700">
                              {it.unit_price !== undefined &&
                              it.unit_price !== null
                                ? formatAmount(it.unit_price, currency)
                                : "—"}
                            </td>
                            <td className="py-2.5 text-right font-mono font-bold text-slate-950">
                              {formatAmount(it.amount, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Sheet Totals Block */}
                {financialRows.length > 0 && (
                  <div className="mt-5 flex justify-end">
                    <div className="w-full max-w-xs space-y-1.5 rounded-lg bg-slate-50 p-3.5 text-xs">
                      {financialRows.map((row) => (
                        <div
                          key={`sheet-tot-${row.label}`}
                          className={`flex items-center justify-between gap-4 ${
                            row.corrected
                              ? "border-t border-emerald-200 pt-1.5 font-extrabold text-emerald-700"
                              : /total/i.test(row.label)
                                ? "border-t border-slate-300 pt-1.5 font-extrabold text-slate-950"
                                : "text-slate-700"
                          }`}
                        >
                          <span>{row.label}</span>
                          <span className="font-mono">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {normalizedSummary?.amount_in_words && (
                  <p className="mt-4 border-t border-slate-200 pt-3 text-xs text-slate-700">
                    <span className="font-bold text-slate-900 uppercase">
                      Amount in Words:{" "}
                    </span>
                    <span className="italic">
                      {normalizedSummary.amount_in_words}
                    </span>
                  </p>
                )}

                {structuredFields.length === 0 &&
                  pdfLineItems.length === 0 &&
                  financialRows.length === 0 && (
                    <p className="py-6 text-center text-xs text-slate-500">
                      {record.summary}
                    </p>
                  )}
              </div>
            ) : visualLoading ? (
              <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300">
                <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                <span>Applying OpenCV.js / canvas restoration...</span>
              </div>
            ) : visualError ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/25 dark:text-amber-200">
                {visualError}
              </div>
            ) : restoredScanSrc ? (
              <div className="space-y-3">
                <div className="overflow-hidden rounded-xl border border-emerald-200/80 bg-white p-3 dark:border-emerald-500/30 dark:bg-slate-950">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={restoredScanSrc}
                    alt={`Restored clear PDF page ${visualResult?.pageNumber ?? 1}`}
                    className="mx-auto max-h-[540px] w-auto rounded-lg object-contain shadow-sm"
                  />
                </div>
                {visualResult && visualResult.pageCount > 1 && (
                  <div className="flex items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={visualPage <= 1}
                      onClick={() => setVisualPage((p) => Math.max(1, p - 1))}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev Page
                    </button>
                    <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Page {visualResult.pageNumber} / {visualResult.pageCount}
                    </span>
                    <button
                      type="button"
                      disabled={visualPage >= visualResult.pageCount}
                      onClick={() =>
                        setVisualPage((p) =>
                          Math.min(visualResult.pageCount, p + 1)
                        )
                      }
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Next Page
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Fallback only for older records uploaded before automatic page-image persistence */
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-6 py-8 text-center dark:border-slate-700 dark:bg-slate-900/40">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  This older record has no saved raster scan image yet.
                </p>
                <button
                  type="button"
                  onClick={() => visualInputRef.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  Select PDF to Generate Scan
                </button>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* LEFT COLUMN: Basic Document Info + Line Items / JSON / Markdown */}
          <div className="nebula-card-grid flex flex-col rounded-2xl border border-slate-200/90 p-6 dark:border-slate-700/80">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold tracking-wide text-slate-800 uppercase dark:text-slate-100">
                Basic Document Info
              </h3>
              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setInfoViewMode("info")}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                    infoViewMode === "info"
                      ? "bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Table2 className="h-3 w-3" />
                  Fields
                </button>
                <button
                  type="button"
                  onClick={() => setInfoViewMode("json")}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                    infoViewMode === "json"
                      ? "bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() => setInfoViewMode("markdown")}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                    infoViewMode === "markdown"
                      ? "bg-white text-emerald-700 shadow-xs dark:bg-slate-900 dark:text-emerald-400"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <FileCode2 className="h-3 w-3" />
                  MD
                </button>
              </div>
            </div>

            {infoViewMode === "info" ? (
              <div className="space-y-5">
                {/* Key Totals */}
                {financialRows.length > 0 && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {financialRows.map((row) => (
                      <div
                        key={row.label}
                        className={`rounded-xl border p-3.5 ${
                          row.corrected
                            ? "border-emerald-300 bg-emerald-50/80 dark:border-emerald-500/40 dark:bg-emerald-950/25"
                            : "border-slate-200/90 bg-white/95 dark:border-slate-700 dark:bg-slate-800/70"
                        }`}
                      >
                        <p className="text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                          {row.label}
                        </p>
                        <p
                          className={`mt-1 font-mono text-sm font-extrabold ${
                            row.corrected
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-slate-900 dark:text-white"
                          }`}
                        >
                          {row.value}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {normalizedSummary?.amount_in_words && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200">
                    <span className="font-bold text-slate-500 uppercase">
                      Amount in Words:{" "}
                    </span>
                    <span className="font-semibold">
                      {normalizedSummary.amount_in_words}
                    </span>
                  </div>
                )}

                {/* Dynamic Structured Fields */}
                {structuredFields.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {structuredFields.map((field, idx) => {
                      const isMissing =
                        field.value === null || field.value.trim() === "";
                      return (
                        <div
                          key={`${field.label}-${field.page}-${field.line_number}-${idx}`}
                          className={`rounded-xl border p-3.5 ${
                            isMissing
                              ? "border-rose-300 bg-rose-50/75 dark:border-rose-500/40 dark:bg-rose-950/25"
                              : "border-slate-200/90 bg-white/95 dark:border-slate-700 dark:bg-slate-800/60"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {field.label}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] font-semibold text-slate-400">
                              P{field.page}:L{field.line_number}
                            </span>
                          </div>
                          <p
                            className={`mt-1 break-words text-sm font-bold ${
                              isMissing
                                ? "text-rose-700 dark:text-rose-300"
                                : "text-slate-900 dark:text-white"
                            }`}
                          >
                            {isMissing ? "[MISSING]" : field.value}
                          </p>
                          {isMissing && field.missing_reason && (
                            <p className="mt-0.5 text-[10.5px] text-rose-600 dark:text-rose-300">
                              {field.missing_reason}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center text-xs text-slate-500">
                    No structured fields extracted.
                  </p>
                )}

                {/* Merged Line Items */}
                {pdfLineItems.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200/90 dark:border-slate-700">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-[10.5px] font-bold text-slate-500 uppercase dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2.5">Item</th>
                          <th className="px-2 py-2.5 text-right">Qty</th>
                          <th className="px-2 py-2.5 text-right">Unit</th>
                          <th className="px-2 py-2.5 text-right">Amount</th>
                          <th className="px-3 py-2.5 text-right">Ref</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {pdfLineItems.map((it, idx) => (
                          <tr
                            key={`${it.item}-${idx}`}
                            className="bg-white/90 dark:bg-slate-900/40"
                          >
                            <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                              {it.item}
                              {it.merged_from_pages &&
                                it.merged_from_pages.length > 1 && (
                                  <span className="ml-1.5 rounded border border-indigo-200 bg-indigo-50 px-1 py-0.5 text-[9.5px] font-semibold text-indigo-700">
                                    p{it.merged_from_pages.join("-")}
                                  </span>
                                )}
                            </td>
                            <td className="px-2 py-2 text-right font-mono text-slate-600 dark:text-slate-300">
                              {it.qty}
                            </td>
                            <td className="px-2 py-2 text-right font-mono text-slate-600 dark:text-slate-300">
                              {it.unit_price !== undefined &&
                              it.unit_price !== null
                                ? formatAmount(it.unit_price, currency)
                                : "—"}
                            </td>
                            <td className="px-2 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white">
                              {formatAmount(it.amount, currency)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-[10.5px] text-slate-500">
                              P{it.page}:L{it.line_number}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <pre className="max-h-[460px] flex-1 overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-100">
                {infoViewMode === "json" ? jsonPayload : markdownPayload}
              </pre>
            )}
          </div>

          {/* RIGHT COLUMN: Detected Issues & Corrections (Expandable Accordions) */}
          <div className="nebula-card-grid flex flex-col rounded-2xl border border-slate-200/90 p-6 dark:border-slate-700/80">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold tracking-wide text-slate-800 uppercase dark:text-slate-100">
                Detected Issues &amp; Corrections ({issues.length})
              </h3>
              {lockedIssueIdx !== null && (
                <span className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-400">
                  Pin locked
                </span>
              )}
            </div>

            {issues.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/70 p-8 text-center dark:border-emerald-500/30 dark:bg-emerald-950/20">
                <ShieldCheck className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
                <p className="mt-2 text-sm font-bold text-emerald-800 dark:text-emerald-200">
                  All checks passed
                </p>
                <p className="mt-1 font-mono text-xs text-emerald-700 dark:text-emerald-300">
                  0 issues detected
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {issues.map((issue, idx) => {
                  const severity = getIssueSeverity(issue.type);
                  const styles = getSeverityStyles(severity);
                  const resStatus = getIssueResolutionStatus(issue);
                  const isAuto = resStatus === "Auto-Corrected";
                  const isExpanded = expandedIssues.has(idx);
                  const isActive = activeIssueIdx === idx;

                  return (
                    <div
                      key={`${issue.type}-${issue.page}-${issue.line_number}-${idx}`}
                      ref={(el) => {
                        if (el) issueCardRefs.current.set(idx, el);
                        else issueCardRefs.current.delete(idx);
                      }}
                      onMouseEnter={() => setHoveredIssueIdx(idx)}
                      onMouseLeave={() => setHoveredIssueIdx(null)}
                      className={`rounded-xl border transition-all ${styles.cardClass} ${
                        isActive ? styles.activeCardRing : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleIssueCard(idx)}
                        aria-expanded={isExpanded}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${styles.badgeClass}`}
                            >
                              {getIssueLabel(issue.type)}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                isAuto
                                  ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                                  : "border-amber-300 bg-amber-100 text-amber-800"
                              }`}
                            >
                              {resStatus}
                            </span>
                            <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                              P{issue.page}:L{issue.line_number}
                            </span>
                          </div>
                          <p className="mt-1.5 truncate text-xs font-bold text-slate-900 dark:text-white">
                            {issue.field}
                          </p>
                        </div>

                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-slate-500 transition-transform duration-200 ${
                            isExpanded ? "rotate-180" : ""
                          }`}
                        />
                      </button>

                      {isExpanded && (
                        <div className="space-y-2.5 border-t border-slate-200/70 px-4 py-3.5 text-xs dark:border-slate-700/60">
                          <p className="leading-relaxed text-slate-700 dark:text-slate-200">
                            {issue.message}
                          </p>

                          {(issue.expected !== null || issue.found !== null) && (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <div className="rounded-lg border border-emerald-200/80 bg-white/85 px-3 py-2 dark:border-emerald-500/30 dark:bg-slate-900/70">
                                <span className="block text-[10px] font-bold text-slate-400 uppercase">
                                  Expected
                                </span>
                                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                  {issue.expected ?? "—"}
                                </span>
                              </div>
                              <div className="rounded-lg border border-rose-200/80 bg-white/85 px-3 py-2 dark:border-rose-500/30 dark:bg-slate-900/70">
                                <span className="block text-[10px] font-bold text-slate-400 uppercase">
                                  Found
                                </span>
                                <span className="font-mono font-bold text-rose-700 dark:text-rose-300">
                                  {issue.found ?? "—"}
                                </span>
                              </div>
                            </div>
                          )}

                          {issue.source_text && (
                            <div className="rounded-lg bg-white/90 px-3 py-2 font-mono text-[11px] text-slate-700 dark:bg-slate-900/80 dark:text-slate-300">
                              <span className="mr-1.5 text-[10px] font-bold text-slate-400 uppercase">
                                Source:
                              </span>
                              {issue.source_text}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Clean Action Bar Below 2-Column Grid */}
        <div className="nebula-card-grid flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/90 px-6 py-4 sm:flex-row sm:items-center dark:border-slate-700/80">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyJson()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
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
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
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
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>

          <button
            type="button"
            disabled={!hasLiveExtraction && issues.length === 0}
            onClick={() => exportCorrectedPdf(record)}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FileDown className="h-4 w-4" />
            Download Corrected PDF
          </button>
        </div>
      </section>

      {/* =================================================================== */}
      {/* SECTION 3: DYNAMIC 5-STAGE PIPELINE FLOWCHART                       */}
      {/* =================================================================== */}
      <PdfPipelineFlowchart record={record} />
    </div>
  );
}
