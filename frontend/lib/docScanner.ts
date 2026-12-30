import { enhanceReceiptImage } from "./imageEnhancer";

export interface DocScanResult {
  dataUrl: string;
  method: "opencv_scan" | "canvas";
  cornersFound: boolean;
}

/**
 * Fast, non-blocking client-side document enhancement pipeline.
 *
 * Uses our pure HTML5 <canvas> enhancer (illumination flattening, percentile
 * contrast stretch, LUT gamma correction, and unsharp masking) instead of
 * downloading/compiling the ~10 MB OpenCV.js WASM bundle and running
 * synchronous bilateralFilter on the main thread (which caused browser
 * "Page Unresponsive" freezes on /compare).
 */
export async function scanDocumentImage(
  imageUrl: string
): Promise<DocScanResult> {
  const enhancedUrl = await enhanceReceiptImage(imageUrl, {
    mode: "color",
    strength: "auto",
  });
  return {
    dataUrl: enhancedUrl,
    method: "canvas",
    cornersFound: false,
  };
}
