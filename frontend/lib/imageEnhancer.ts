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
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const scale = Math.min(
      1,
      maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
    );
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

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
    ctx.drawImage(img, 0, 0, width, height);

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
  const img = await loadImage(dataUrl);
  const params = STRENGTH_PARAMS[options.strength];

  const maxDim = 1280;
  const scale = Math.min(
    1,
    maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
  );
  const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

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
  srcCtx.drawImage(img, 0, 0, width, height);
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
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}
