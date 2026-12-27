import { enhanceReceiptImage } from "./imageEnhancer";

export interface DocScanResult {
  dataUrl: string;
  method: "opencv_scan" | "canvas";
  cornersFound: boolean;
}

interface CvMat {
  rows: number;
  cols: number;
  data32S: Int32Array;
  delete: () => void;
}

interface CvMatVector {
  size: () => number;
  get: (index: number) => CvMat;
  push_back?: (mat: CvMat) => void;
  delete: () => void;
}

interface CvSize {
  width: number;
  height: number;
}

interface CvApi {
  Mat: new () => CvMat;
  MatVector: new () => CvMatVector;
  Size: new (w: number, h: number) => CvSize;
  COLOR_RGBA2GRAY: number;
  COLOR_RGBA2RGB: number;
  COLOR_RGB2Lab: number;
  COLOR_Lab2RGB: number;
  RETR_EXTERNAL: number;
  CHAIN_APPROX_SIMPLE: number;
  MORPH_RECT: number;
  BORDER_CONSTANT: number;
  CV_32FC2: number;
  imread: (canvas: HTMLCanvasElement) => CvMat;
  imshow: (canvas: HTMLCanvasElement, mat: CvMat) => void;
  cvtColor: (src: CvMat, dst: CvMat, code: number) => void;
  GaussianBlur: (src: CvMat, dst: CvMat, ksize: CvSize, sigmaX: number) => void;
  bilateralFilter: (
    src: CvMat,
    dst: CvMat,
    d: number,
    sigmaColor: number,
    sigmaSpace: number
  ) => void;
  split: (src: CvMat, dst: CvMatVector) => void;
  merge: (src: CvMatVector, dst: CvMat) => void;
  CLAHE: new (clipLimit: number, tileGridSize: CvSize) => {
    apply: (src: CvMat, dst: CvMat) => void;
    delete: () => void;
  };
  Canny: (src: CvMat, dst: CvMat, t1: number, t2: number) => void;
  getStructuringElement: (shape: number, ksize: CvSize) => CvMat;
  dilate: (src: CvMat, dst: CvMat, kernel: CvMat) => void;
  findContours: (
    src: CvMat,
    contours: CvMatVector,
    hierarchy: CvMat,
    mode: number,
    method: number
  ) => void;
  contourArea: (contour: CvMat) => number;
  arcLength: (contour: CvMat, closed: boolean) => number;
  approxPolyDP: (
    curve: CvMat,
    approxCurve: CvMat,
    epsilon: number,
    closed: boolean
  ) => void;
  matFromArray: (
    rows: number,
    cols: number,
    type: number,
    array: number[]
  ) => CvMat;
  getPerspectiveTransform: (src: CvMat, dst: CvMat) => CvMat;
  warpPerspective: (
    src: CvMat,
    dst: CvMat,
    M: CvMat,
    dsize: CvSize,
    flags: number,
    borderMode: number
  ) => void;
  adaptiveThreshold?: (
    src: CvMat,
    dst: CvMat,
    maxValue: number,
    adaptiveMethod: number,
    thresholdType: number,
    blockSize: number,
    C: number
  ) => void;
  addWeighted: (
    src1: CvMat,
    alpha: number,
    src2: CvMat,
    beta: number,
    gamma: number,
    dst: CvMat
  ) => void;
  INTER_LINEAR: number;
  onRuntimeInitialized?: () => void;
}

declare global {
  interface Window {
    cv?: CvApi;
  }
}

const OPENCV_CDN_URL = "https://docs.opencv.org/4.10.0/opencv.js";
let opencvLoaderPromise: Promise<CvApi> | null = null;

function loadOpenCv(): Promise<CvApi> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("OpenCV requires a browser environment"));
  }
  if (window.cv && typeof window.cv.imread === "function") {
    return Promise.resolve(window.cv);
  }
  if (opencvLoaderPromise) return opencvLoaderPromise;

  opencvLoaderPromise = new Promise<CvApi>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      opencvLoaderPromise = null;
      reject(new Error("OpenCV.js load timeout"));
    }, 12000);

    const finish = (cv: CvApi) => {
      window.clearTimeout(timeoutId);
      resolve(cv);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${OPENCV_CDN_URL}"]`
    );

    const waitReady = () => {
      const check = () => {
        if (window.cv && typeof window.cv.imread === "function") {
          finish(window.cv);
          return true;
        }
        return false;
      };
      if (check()) return;
      if (window.cv) {
        const prevInit = window.cv.onRuntimeInitialized;
        window.cv.onRuntimeInitialized = () => {
          prevInit?.();
          if (!check()) {
            window.setTimeout(check, 50);
          }
        };
      }
      const poll = window.setInterval(() => {
        if (check()) window.clearInterval(poll);
      }, 100);
      window.setTimeout(() => window.clearInterval(poll), 11500);
    };

    if (existing) {
      waitReady();
      return;
    }

    const script = document.createElement("script");
    script.src = OPENCV_CDN_URL;
    script.async = true;
    script.onload = waitReady;
    script.onerror = () => {
      window.clearTimeout(timeoutId);
      opencvLoaderPromise = null;
      reject(new Error("Failed to load OpenCV.js CDN"));
    };
    document.head.appendChild(script);
  });

  return opencvLoaderPromise;
}

interface Point {
  x: number;
  y: number;
}

function orderCorners(pts: Point[]): [Point, Point, Point, Point] {
  const sumSorted = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const diffSorted = [...pts].sort((a, b) => a.y - a.x - (b.y - b.x));
  return [sumSorted[0], diffSorted[0], sumSorted[3], diffSorted[3]]; // tl, tr, br, bl
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Free client-side document scanner using OpenCV.js:
 * 1. Detects the largest 4-corner paper contour (findContours + approxPolyDP).
 * 2. Warps perspective (cv.warpPerspective) to remove dark backgrounds and flatten.
 * 3. Applies gentle adaptive grayscale cleanup so paper is crisp white & text stays legible.
 * 4. Falls back smoothly to our non-destructive HTML5 canvas enhancer if OpenCV.js
 *    cannot load or no clean 4-corner paper contour is detected.
 */
export async function scanDocumentImage(
  imageUrl: string
): Promise<DocScanResult> {
  try {
    const [cv, img] = await Promise.all([
      loadOpenCv(),
      loadImageElement(imageUrl),
    ]);

    const maxDim = 1280;
    const scale = Math.min(
      1,
      maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
    );
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const inputCanvas = document.createElement("canvas");
    inputCanvas.width = width;
    inputCanvas.height = height;
    const inCtx = inputCanvas.getContext("2d");
    if (!inCtx) throw new Error("Canvas context unavailable");
    inCtx.drawImage(img, 0, 0, width, height);

    const src = cv.imread(inputCanvas);
    const gray = new cv.Mat();
    const blurred = new cv.Mat();
    const edges = new cv.Mat();
    const dilated = new cv.Mat();
    const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();

    let bestQuad: Point[] | null = null;
    let bestArea = 0;

    try {
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
      cv.Canny(blurred, edges, 50, 150);
      cv.dilate(edges, dilated, kernel);
      cv.findContours(
        dilated,
        contours,
        hierarchy,
        cv.RETR_EXTERNAL,
        cv.CHAIN_APPROX_SIMPLE
      );

      const minArea = width * height * 0.16;
      const count = contours.size();

      for (let i = 0; i < count; i++) {
        const contour = contours.get(i);
        const area = cv.contourArea(contour);
        if (area < minArea || area <= bestArea) {
          contour.delete();
          continue;
        }
        const peri = cv.arcLength(contour, true);
        const approx = new cv.Mat();
        cv.approxPolyDP(contour, approx, 0.02 * peri, true);
        if (approx.rows === 4) {
          const pts: Point[] = [];
          for (let j = 0; j < 4; j++) {
            pts.push({ x: approx.data32S[j * 2], y: approx.data32S[j * 2 + 1] });
          }
          bestQuad = pts;
          bestArea = area;
        }
        approx.delete();
        contour.delete();
      }

      if (!bestQuad || bestArea >= width * height * 0.96) {
        // No distinct cropped paper border — fall back to natural color auto-enhanced canvas
        const fallbackUrl = await enhanceReceiptImage(imageUrl, {
          mode: "color",
          strength: "auto",
        });
        return {
          dataUrl: fallbackUrl,
          method: "canvas",
          cornersFound: false,
        };
      }

      const [tl, tr, br, bl] = orderCorners(bestQuad);
      const maxWidth = Math.max(200, Math.round(Math.max(dist(br, bl), dist(tr, tl))));
      const maxHeight = Math.max(200, Math.round(Math.max(dist(tr, br), dist(tl, bl))));

      const srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
        tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y,
      ]);
      const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
        0, 0, maxWidth - 1, 0, maxWidth - 1, maxHeight - 1, 0, maxHeight - 1,
      ]);

      const transform = cv.getPerspectiveTransform(srcTri, dstTri);
      const warped = new cv.Mat();
      cv.warpPerspective(
        src,
        warped,
        transform,
        new cv.Size(maxWidth, maxHeight),
        cv.INTER_LINEAR,
        cv.BORDER_CONSTANT
      );

      // CamScanner-style color-preserving OpenCV.js pipeline:
      // 1. Convert warped RGBA -> RGB -> CIE LAB
      // 2. Gentle bilateral denoise on the lightness channel
      // 3. CLAHE local contrast enhancement to flatten shadows & creases naturally
      // 4. Subtle unsharp mask for crisp text while preserving natural paper tones
      const warpedRgb = new cv.Mat();
      const lab = new cv.Mat();
      const channels = new cv.MatVector();
      const lDenoised = new cv.Mat();
      const lEnhanced = new cv.Mat();
      const mergedLab = new cv.Mat();
      const balancedRgb = new cv.Mat();
      const blurredRgb = new cv.Mat();
      const cleaned = new cv.Mat();
      const clahe = new cv.CLAHE(2.0, new cv.Size(8, 8));

      try {
        cv.cvtColor(warped, warpedRgb, cv.COLOR_RGBA2RGB);
        cv.cvtColor(warpedRgb, lab, cv.COLOR_RGB2Lab);
        cv.split(lab, channels);
        const lCh = channels.get(0);
        const aCh = channels.get(1);
        const bCh = channels.get(2);

        cv.bilateralFilter(lCh, lDenoised, 5, 24, 24);
        clahe.apply(lDenoised, lEnhanced);

        const outChannels = new cv.MatVector();
        outChannels.push_back?.(lEnhanced);
        if (typeof outChannels.push_back === "function") {
          outChannels.push_back(aCh);
          outChannels.push_back(bCh);
          cv.merge(outChannels, mergedLab);
          cv.cvtColor(mergedLab, balancedRgb, cv.COLOR_Lab2RGB);
        } else {
          cv.cvtColor(warped, balancedRgb, cv.COLOR_RGBA2RGB);
        }

        cv.GaussianBlur(balancedRgb, blurredRgb, new cv.Size(0, 0), 1.0);
        cv.addWeighted(balancedRgb, 1.3, blurredRgb, -0.3, 0, cleaned);

        const outCanvas = document.createElement("canvas");
        outCanvas.width = maxWidth;
        outCanvas.height = maxHeight;
        cv.imshow(outCanvas, cleaned);
        const outUrl = outCanvas.toDataURL("image/png");

        lCh.delete();
        aCh.delete();
        bCh.delete();
        outChannels.delete();

        return {
          dataUrl: outUrl,
          method: "opencv_scan",
          cornersFound: true,
        };
      } finally {
        srcTri.delete();
        dstTri.delete();
        transform.delete();
        warped.delete();
        warpedRgb.delete();
        lab.delete();
        channels.delete();
        lDenoised.delete();
        lEnhanced.delete();
        mergedLab.delete();
        balancedRgb.delete();
        blurredRgb.delete();
        cleaned.delete();
        clahe.delete();
      }
    } finally {
      src.delete();
      gray.delete();
      blurred.delete();
      edges.delete();
      dilated.delete();
      kernel.delete();
      contours.delete();
      hierarchy.delete();
    }
  } catch {
    const fallbackUrl = await enhanceReceiptImage(imageUrl, {
      mode: "color",
      strength: "auto",
    });
    return {
      dataUrl: fallbackUrl,
      method: "canvas",
      cornersFound: false,
    };
  }
}
