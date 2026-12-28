import type { DbRecord } from "@/lib/recordTypes";
import { scanDocumentImage } from "@/lib/docScanner";
import { enhanceReceiptImage } from "@/lib/imageEnhancer";
import type {
  PdfPageMeta,
  PdfRawLine,
  PdfVerificationIssue,
} from "@/lib/verification/pdfVerifier";

export interface EnhancedPdfPageResult {
  pageNumber: number;
  pageCount: number;
  originalDataUrl: string;
  enhancedDataUrl: string;
  method: "opencv_scan" | "canvas";
  cornersFound: boolean;
  appliedSteps: string[];
}

interface PdfJsViewport {
  width: number;
  height: number;
}

interface PdfJsPage {
  getViewport: (opts: { scale: number }) => PdfJsViewport;
  render: (opts: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfJsViewport;
  }) => { promise: Promise<void> };
}

interface PdfJsDocument {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPage>;
  destroy?: () => Promise<void>;
}

interface PdfJsLib {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: string | { url: string }) => {
    promise: Promise<PdfJsDocument>;
  };
}

declare global {
  interface Window {
    pdfjsLib?: PdfJsLib;
  }
}

const PDFJS_CDN_URL =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
const PDFJS_WORKER_URL =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

let pdfJsLoaderPromise: Promise<PdfJsLib> | null = null;

function loadPdfJs(): Promise<PdfJsLib> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("PDF.js requires a browser environment"));
  }
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    return Promise.resolve(window.pdfjsLib);
  }
  if (pdfJsLoaderPromise) return pdfJsLoaderPromise;

  pdfJsLoaderPromise = new Promise<PdfJsLib>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      pdfJsLoaderPromise = null;
      reject(new Error("PDF.js load timeout"));
    }, 12000);

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${PDFJS_CDN_URL}"]`
    );

    const onReady = () => {
      if (window.pdfjsLib) {
        window.clearTimeout(timeoutId);
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        resolve(window.pdfjsLib);
      } else {
        window.clearTimeout(timeoutId);
        pdfJsLoaderPromise = null;
        reject(new Error("PDF.js failed to initialize"));
      }
    };

    if (existing) {
      existing.addEventListener("load", onReady, { once: true });
      window.setTimeout(onReady, 250);
      return;
    }

    const script = document.createElement("script");
    script.src = PDFJS_CDN_URL;
    script.async = true;
    script.onload = onReady;
    script.onerror = () => {
      window.clearTimeout(timeoutId);
      pdfJsLoaderPromise = null;
      reject(new Error("Could not load PDF.js from CDN"));
    };
    document.head.appendChild(script);
  });

  return pdfJsLoaderPromise;
}

/**
 * Dynamically detects whether a PDF record represents a scanned, image-based,
 * blurry, low-DPI, or visually degraded document.
 */
export function isScannedOrBlurryPdf(record: DbRecord): boolean {
  const extracted = (record.extractedJson ?? {}) as Record<string, unknown>;
  const fileStatus =
    typeof extracted.file_status === "string" ? extracted.file_status : "ok";
  if (fileStatus !== "ok") return false;

  if (extracted.is_scanned === true) return true;

  const docType =
    typeof extracted.doc_type === "string" ? extracted.doc_type : "";
  if (/scan|photo|image|blur|handwrit/i.test(docType)) return true;

  const issues = Array.isArray(extracted.issues)
    ? (extracted.issues as PdfVerificationIssue[])
    : [];
  if (
    issues.some(
      (i) => i.type === "unreadable_line" || i.type === "low_confidence"
    )
  ) {
    return true;
  }

  const pageMeta = Array.isArray(extracted.page_metadata)
    ? (extracted.page_metadata as PdfPageMeta[])
    : [];
  if (
    pageMeta.some((p) =>
      /scan|blur|image|photo|low.?dpi|shadow|skew|tilt|watermark|stamp|handwrit/i.test(
        p.notes ?? ""
      )
    )
  ) {
    return true;
  }

  const rawLines = Array.isArray(extracted.raw_lines)
    ? (extracted.raw_lines as PdfRawLine[])
    : [];
  const isPdfFile =
    record.fileName.toLowerCase().endsWith(".pdf") ||
    record.mimeType === "application/pdf";
  if (isPdfFile && rawLines.length === 0 && record.status === "Completed") {
    return true;
  }

  const signalText = `${record.fileName} ${record.summary ?? ""} ${record.qualityNotes ?? ""}`;
  return /\b(blur|blurry|scanned|scan|image-only|image-based|low.?dpi|low.?res|tilted|skewed|shadow|distorted)\b/i.test(
    signalText
  );
}

/**
 * Renders a real PDF page via browser-side PDF.js onto a high-res canvas and
 * runs the existing OpenCV.js / HTML5 canvas non-destructive enhancement pipeline.
 */
export async function renderAndEnhancePdfPage(
  pdfUrl: string,
  pageNumber = 1
): Promise<EnhancedPdfPageResult> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ url: pdfUrl }).promise;
  const pageCount = Math.max(1, doc.numPages);
  const safePage = Math.max(1, Math.min(pageNumber, pageCount));
  const page = await doc.getPage(safePage);

  // Scale cleanly while capping longest dimension so canvas stays fast on mobile/desktop
  const baseViewport = page.getViewport({ scale: 1 });
  const maxDim = 1600;
  const targetScale = Math.min(
    2.2,
    Math.max(1.2, maxDim / Math.max(baseViewport.width || 1, baseViewport.height || 1))
  );
  const viewport = page.getViewport({ scale: targetScale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
  const originalDataUrl = canvas.toDataURL("image/png");

  let enhancedDataUrl: string;
  let method: "opencv_scan" | "canvas" = "canvas";
  let cornersFound = false;

  try {
    const scanRes = await scanDocumentImage(originalDataUrl);
    enhancedDataUrl = scanRes.dataUrl;
    method = scanRes.method;
    cornersFound = scanRes.cornersFound;
  } catch {
    enhancedDataUrl = await enhanceReceiptImage(originalDataUrl, {
      mode: "color",
      strength: "strong",
    });
    method = "canvas";
    cornersFound = false;
  }

  const appliedSteps: string[] = [];
  if (cornersFound) appliedSteps.push("Deskewed");
  appliedSteps.push("Contrast Enhanced", "Noise Reduced", "Sharpened");

  await doc.destroy?.();

  return {
    pageNumber: safePage,
    pageCount,
    originalDataUrl,
    enhancedDataUrl,
    method,
    cornersFound,
    appliedSteps,
  };
}
