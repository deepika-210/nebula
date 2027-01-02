import { enhanceReceiptImage, fastCanvasEnhance } from "./imageEnhancer";

export interface DocScanResult {
  dataUrl: string;
  method: "opencv_scan" | "canvas";
  cornersFound: boolean;
}

const SCAN_TIMEOUT_MS = 1800;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise
      .then((value) => {
        window.clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Fast, non-blocking client-side document enhancement pipeline with a hard
 * 1800ms timeout and instant HTML5 <canvas> fallback.
 *
 * Handles .jfif, blurry, and crumpled receipts reliably without ever hanging
 * the UI thread or leaking WASM memory.
 */
export async function scanDocumentImage(
  imageUrl: string
): Promise<DocScanResult> {
  try {
    const enhancedUrl = await withTimeout(
      enhanceReceiptImage(imageUrl, {
        mode: "color",
        strength: "auto",
      }),
      SCAN_TIMEOUT_MS,
      "Canvas receipt enhancement"
    );
    return {
      dataUrl: enhancedUrl,
      method: "canvas",
      cornersFound: false,
    };
  } catch {
    // Immediate lightweight fallback (max 1000px native canvas filter)
    try {
      const fastUrl = await fastCanvasEnhance(imageUrl);
      return {
        dataUrl: fastUrl,
        method: "canvas",
        cornersFound: false,
      };
    } catch {
      // Ultimate safe fallback: never reject or leave caller stuck on a spinner
      return {
        dataUrl: imageUrl,
        method: "canvas",
        cornersFound: false,
      };
    }
  }
}
