export type EnhancementMode = "color" | "bw";
export type EnhancementStrength = "mild" | "auto" | "strong";

export interface EnhanceOptions {
  mode: EnhancementMode;
  strength: EnhancementStrength;
}

export interface CompressedUploadImage {
  dataUrl: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
}

function normalizeImageDataUrl(src: string): string {
  // Browsers decode image/jfif and image/pjpeg identically to image/jpeg when normalized
  return src
    .replace(/^data:image\/jfif(?=;|,)/i, "data:image/jpeg")
    .replace(/^data:image\/pjpeg(?=;|,)/i, "data:image/jpeg");
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

/**
 * Decodes .jfif, .jpg, .jpeg, .png, and .webp reliably via createImageBitmap
 * with an HTMLImageElement fallback. Frees ImageBitmap memory in close().
 */
async function decodeImageSource(rawSrc: string): Promise<DecodedImage> {
  const src = normalizeImageDataUrl(rawSrc);

  if (typeof window !== "undefined" && typeof window.createImageBitmap === "function") {
    try {
      let blob: Blob | null = null;
      if (src.startsWith("data:") || src.startsWith("blob:")) {
        const res = await fetch(src);
        if (res.ok) blob = await res.blob();
      }
      if (blob) {
        const mime =
          blob.type === "image/jfif" || blob.type === "image/pjpeg" || !blob.type
            ? "image/jpeg"
            : blob.type;
        const normalizedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });
        const bitmap = await window.createImageBitmap(normalizedBlob);
        return {
          source: bitmap,
          width: Math.max(1, bitmap.width),
          height: Math.max(1, bitmap.height),
          close: () => bitmap.close(),
        };
      }
    } catch {
      // Fall through cleanly to HTMLImageElement
    }
  }

  const img = await loadImage(src);
  return {
    source: img,
    width: Math.max(1, img.naturalWidth || 1),
    height: Math.max(1, img.naturalHeight || 1),
    close: () => {},
  };
}

/**
 * Lightweight instant HTML5 <canvas> enhancement fallback (max 1000px).
 * Uses native canvas filters so blurry/crumpled/.jfif receipts never block the main thread.
 */
export async function fastCanvasEnhance(rawSrc: string): Promise<string> {
  const decoded = await decodeImageSource(rawSrc);
  try {
    const maxDim = 1000;
    const scale = Math.min(1, maxDim / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    if ("filter" in ctx) {
      ctx.filter = "contrast(1.2) brightness(1.06) saturate(0.9)";
    }
    ctx.drawImage(decoded.source, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    decoded.close();
  }
}

/**
 * Compresses and resizes an uploaded image client-side so the longest edge
 * is at most `maxEdge` px (default 1600px) at JPEG quality `quality` (0.85).
 * Slashes 7MB+ PNG uploads down to ~200-400KB for rapid API analysis.
 */
export async function compressImageForUpload(
  file: File,
  maxEdge = 1600,
  quality = 0.85
): Promise<CompressedUploadImage> {
  const isJfif =
    file.name.toLowerCase().endsWith(".jfif") ||
    file.type === "image/jfif" ||
    file.type === "image/pjpeg";
  const normalizedFile = isJfif ? new File([file], file.name, { type: "image/jpeg" }) : file;
  const objectUrl = URL.createObjectURL(normalizedFile);
  let decoded: DecodedImage | null = null;
  try {
    decoded = await decodeImageSource(objectUrl);
    const scale = Math.min(
      1,
      maxEdge / Math.max(decoded.width, decoded.height)
    );
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }

    // Fill white behind transparent PNGs before encoding as JPEG
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const base64Len = dataUrl.split(",")[1]?.length ?? 0;
    const byteSize = Math.round((base64Len * 3) / 4);

    return {
      dataUrl,
      mimeType: "image/jpeg",
      byteSize,
      width,
      height,
    };
  } finally {
    decoded?.close();
    URL.revokeObjectURL(objectUrl);
  }
}

const STRENGTH_PARAMS: Record<
  EnhancementStrength,
  {
    bgBlend: number;
    lowPct: number;
    highPct: number;
    gamma: number;
    sharpen: number;
    contrastBoost: number;
  }
> = {
  mild: {
    bgBlend: 0.2,
    lowPct: 0.01,
    highPct: 0.99,
    gamma: 0.95,
    sharpen: 0.22,
    contrastBoost: 1.06,
  },
  auto: {
    bgBlend: 0.42,
    lowPct: 0.02,
    highPct: 0.985,
    gamma: 0.88,
    sharpen: 0.4,
    contrastBoost: 1.15,
  },
  strong: {
    bgBlend: 0.65,
    lowPct: 0.035,
    highPct: 0.97,
    gamma: 0.82,
    sharpen: 0.58,
    contrastBoost: 1.28,
  },
};

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

/**
 * Gentle, non-destructive HTML5 <canvas> image enhancement pipeline.
 * Avoids harsh binary black-and-white thresholding so thin text strokes
 * and photo details remain crisp, natural, and intact.
 * Uses a 256-entry tone LUT and yields to the main thread so the UI
 * stays responsive on desktop and mobile devices.
 */
export async function enhanceReceiptImage(
  dataUrl: string,
  options: EnhanceOptions = { mode: "bw", strength: "auto" }
): Promise<string> {
  const decoded = await decodeImageSource(dataUrl);
  const params = STRENGTH_PARAMS[options.strength];

  try {
  const maxDim = 1000;
  const scale = Math.min(
    1,
    maxDim / Math.max(decoded.width, decoded.height)
  );
  const width = Math.max(1, Math.round(decoded.width * scale));
  const height = Math.max(1, Math.round(decoded.height * scale));

  // 1. Draw source image onto working canvas
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx) {
    throw new Error("Canvas 2D context unavailable");
  }
  srcCtx.fillStyle = "#ffffff";
  srcCtx.fillRect(0, 0, width, height);
  srcCtx.drawImage(decoded.source, 0, 0, width, height);
  const srcImage = srcCtx.getImageData(0, 0, width, height);
  const src = srcImage.data;

  const pixelCount = width * height;
  const lum = new Float32Array(pixelCount);

  for (let i = 0, p = 0; p < pixelCount; i += 4, p++) {
    lum[p] = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
  }

  await yieldToMain();

  // 2. Smooth low-frequency illumination map for gentle shadow normalization
  const bgData = buildIlluminationMap(lum, width, height);
  const normLum = new Uint8Array(pixelCount);

  // Build histogram for percentile-based gentle contrast stretch
  const hist = new Uint32Array(256);

  for (let p = 0; p < pixelCount; p++) {
    const val = lum[p];
    let adjusted = val;
    if (bgData) {
      const localBg = Math.max(55, bgData[p * 4]);
      // Soft ratio keeps background even without creating white blow-out holes
      const flat = clampFloat((val / localBg) * 238, 0, 255);
      adjusted = val * (1 - params.bgBlend) + flat * params.bgBlend;
    }
    const b = clampByte(adjusted);
    normLum[p] = b;
    hist[b]++;
  }

  // Compute low/high percentile anchors
  const lowTarget = Math.floor(pixelCount * params.lowPct);
  const highTarget = Math.floor(pixelCount * params.highPct);

  let cumulative = 0;
  let lowVal = 0;
  for (let i = 0; i < 256; i++) {
    cumulative += hist[i];
    if (cumulative >= lowTarget) {
      lowVal = i;
      break;
    }
  }

  cumulative = 0;
  let highVal = 255;
  for (let i = 0; i < 256; i++) {
    cumulative += hist[i];
    if (cumulative >= highTarget) {
      highVal = i;
      break;
    }
  }

  const range = Math.max(40, highVal - lowVal);

  // Precompute 256-entry tone LUT (avoids millions of Math.pow calls)
  const toneLut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const stretched = clampFloat(((i - lowVal) / range) * 255, 0, 255);
    const gammaCorrected = 255 * Math.pow(stretched / 255, params.gamma);
    const boosted = (gammaCorrected - 128) * params.contrastBoost + 128;
    toneLut[i] = clampFloat(boosted, 0, 255);
  }

  // Apply LUT
  const toned = new Float32Array(pixelCount);
  for (let p = 0; p < pixelCount; p++) {
    toned[p] = toneLut[normLum[p]];
  }

  await yieldToMain();

  // 3. Mild 3x3 unsharp-mask sharpening on luminance channel
  const outImage = srcCtx.createImageData(width, height);
  const out = outImage.data;
  const sharpen = params.sharpen;

  if (options.mode === "bw") {
    for (let y = 0; y < height; y++) {
      const isBorderY = y === 0 || y === height - 1;
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const p = rowOffset + x;
        const center = toned[p];
        let enhanced = center;
        if (!isBorderY && x > 0 && x < width - 1) {
          const neighbors =
            (toned[p - 1] + toned[p + 1] + toned[p - width] + toned[p + width]) *
            0.25;
          enhanced = clampFloat(center + (center - neighbors) * sharpen, 0, 255);
        }
        const v = clampByte(enhanced);
        const i = p * 4;
        out[i] = v;
        out[i + 1] = v;
        out[i + 2] = v;
        out[i + 3] = 255;
      }
    }
  } else {
    // Preserve natural color balance while transferring enhanced luminance
    for (let y = 0; y < height; y++) {
      const isBorderY = y === 0 || y === height - 1;
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const p = rowOffset + x;
        const center = toned[p];
        let enhanced = center;
        if (!isBorderY && x > 0 && x < width - 1) {
          const neighbors =
            (toned[p - 1] + toned[p + 1] + toned[p - width] + toned[p + width]) *
            0.25;
          enhanced = clampFloat(center + (center - neighbors) * sharpen, 0, 255);
        }
        const origL = Math.max(8, lum[p]);
        const ratio = clampFloat(enhanced / origL, 0.45, 2.2);
        const i = p * 4;
        out[i] = clampByte(src[i] * ratio);
        out[i + 1] = clampByte(src[i + 1] * ratio);
        out[i + 2] = clampByte(src[i + 2] * ratio);
        out[i + 3] = 255;
      }
    }
  }

  srcCtx.putImageData(outImage, 0, 0);
  // JPEG 0.9 is ~6x smaller than lossless PNG, keeping DB saves fast and reliable
  return srcCanvas.toDataURL("image/jpeg", 0.9);
  } finally {
    decoded.close();
  }
}

function buildIlluminationMap(
  lum: Float32Array,
  width: number,
  height: number
): Uint8ClampedArray | null {
  const downScale = Math.max(1, Math.round(Math.max(width, height) / 28));
  const bgW = Math.max(6, Math.round(width / downScale));
  const bgH = Math.max(6, Math.round(height / downScale));

  const fullCanvas = document.createElement("canvas");
  fullCanvas.width = width;
  fullCanvas.height = height;
  const fullCtx = fullCanvas.getContext("2d");
  if (!fullCtx) return null;

  const gImg = fullCtx.createImageData(width, height);
  for (let i = 0, p = 0; p < lum.length; i += 4, p++) {
    const v = clampByte(lum[p]);
    gImg.data[i] = v;
    gImg.data[i + 1] = v;
    gImg.data[i + 2] = v;
    gImg.data[i + 3] = 255;
  }
  fullCtx.putImageData(gImg, 0, 0);

  const smallCanvas = document.createElement("canvas");
  smallCanvas.width = bgW;
  smallCanvas.height = bgH;
  const smallCtx = smallCanvas.getContext("2d");
  if (!smallCtx) return null;
  smallCtx.imageSmoothingEnabled = true;
  smallCtx.drawImage(fullCanvas, 0, 0, bgW, bgH);

  const upCanvas = document.createElement("canvas");
  upCanvas.width = width;
  upCanvas.height = height;
  const upCtx = upCanvas.getContext("2d", { willReadFrequently: true });
  if (!upCtx) return null;
  upCtx.imageSmoothingEnabled = true;
  upCtx.imageSmoothingQuality = "high";
  upCtx.drawImage(smallCanvas, 0, 0, width, height);

  return upCtx.getImageData(0, 0, width, height).data;
}

function clampFloat(n: number, min: number, max: number): number {
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function clampByte(n: number): number {
  if (n < 0) return 0;
  if (n > 255) return 255;
  return Math.round(n);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Avoid setting crossOrigin on data:/blob: URLs which breaks some .jfif decodes
    if (/^https?:\/\//i.test(src) && typeof window !== "undefined") {
      try {
        if (new URL(src).origin !== window.location.origin) {
          img.crossOrigin = "anonymous";
        }
      } catch {
        // Ignore URL parse error
      }
    }
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}
