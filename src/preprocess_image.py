from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageEnhance

from image_utils import (
    HEIC_EXTENSIONS,
    IMAGE_EXTENSIONS,
    MAX_IMAGE_SIDE,
    load_image_bgr,
    resize_bgr_if_needed,
    save_image_cv,
)

# Working resolution bounds tuned for receipt OCR:
# - Upscale small/low-res receipts so tiny dot-matrix digits and commas separate cleanly.
# - Cap huge smartphone photos so denoising and OCR stay fast and sharp.
MIN_TARGET_SIDE = 1200
MAX_UPSCALE_FACTOR = 2.0
PREPROCESS_MAX_SIDE = 2400
SKEW_MIN_APPLY_DEG = 0.4
SKEW_MAX_ABS_DEG = 25.0
CLAHE_CLIP_LIMIT = 2.0
CLAHE_TILE_GRID_SIZE = (8, 8)
SHARPEN_AMOUNT = 1.4
SHARPEN_SIGMA = 1.0


@dataclass
class PreprocessInfo:
    """Telemetry describing the steps applied to an image."""

    angle: float = 0.0
    cropped: bool = False
    upscaled: bool = False
    red_watermark_suppressed: bool = False
    noise_sigma: float = 0.0
    contrast_stretched: bool = False
    clahe_applied: bool = False


def scale_for_ocr(
    image: np.ndarray,
    min_side: int = MIN_TARGET_SIDE,
    max_side: int = PREPROCESS_MAX_SIDE,
) -> tuple[np.ndarray, bool]:
    """Resize image into the optimal resolution band using 2x bicubic upscaling."""
    height, width = image.shape[:2]
    longest = max(height, width)
    if longest > max_side:
        return resize_bgr_if_needed(image, max_side=max_side), False
    if 0 < longest < min_side:
        scale = min(MAX_UPSCALE_FACTOR, max_side / float(longest))
        if scale > 1.05:
            new_w = max(1, int(round(width * scale)))
            new_h = max(1, int(round(height * scale)))
            return cv2.resize(image, (new_w, new_h), interpolation=cv2.INTER_CUBIC), True
    return image, False


def _order_quad_points(pts: np.ndarray) -> np.ndarray:
    """Order 4 corner points as top-left, top-right, bottom-right, bottom-left."""
    rect = np.zeros((4, 2), dtype=np.float32)
    s = pts.sum(axis=1)
    diff = np.diff(pts, axis=1)
    rect[0] = pts[np.argmin(s)]
    rect[2] = pts[np.argmax(s)]
    rect[1] = pts[np.argmin(diff)]
    rect[3] = pts[np.argmax(diff)]
    return rect


def _four_point_warp(image: np.ndarray, quad: np.ndarray, pad: int = 12) -> np.ndarray:
    """Perspective-flatten a detected 4-corner receipt region with clean padding."""
    rect = _order_quad_points(quad.astype(np.float32))
    tl, tr, br, bl = rect

    width_a = float(np.linalg.norm(br - bl))
    width_b = float(np.linalg.norm(tr - tl))
    max_w = max(1, int(round(max(width_a, width_b))))

    height_a = float(np.linalg.norm(tr - br))
    height_b = float(np.linalg.norm(tl - bl))
    max_h = max(1, int(round(max(height_a, height_b))))

    dst = np.array(
        [
            [0, 0],
            [max_w - 1, 0],
            [max_w - 1, max_h - 1],
            [0, max_h - 1],
        ],
        dtype=np.float32,
    )
    matrix = cv2.getPerspectiveTransform(rect, dst)
    border_val = (255, 255, 255) if image.ndim == 3 else 255
    warped = cv2.warpPerspective(
        image,
        matrix,
        (max_w, max_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=border_val,
    )
    if pad > 0:
        warped = cv2.copyMakeBorder(
            warped, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=border_val
        )
    return warped


def auto_crop_receipt(image: np.ndarray) -> tuple[np.ndarray, bool]:
    """Detect and perspective-flatten a bright receipt sheet on a contrasting background.

    Uses strict guardrails so it never crops off receipt text when uncertain.
    """
    h, w = image.shape[:2]
    image_area = float(h * w)
    if image_area < 10_000:
        return image, False

    if image.ndim == 3:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    else:
        gray = image

    # Work at a compact scale for fast, clean paper contour detection.
    det_scale = min(1.0, 700.0 / float(max(h, w)))
    small = cv2.resize(
        gray,
        (max(1, int(round(w * det_scale))), max(1, int(round(h * det_scale)))),
        interpolation=cv2.INTER_AREA,
    )
    small_area = float(small.shape[0] * small.shape[1])

    blurred = cv2.GaussianBlur(small, (5, 5), 0)
    _, bright_mask = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

    # Close thin ink lines/creases inside the receipt so the paper forms one solid region.
    close_k = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15))
    bright_mask = cv2.morphologyEx(bright_mask, cv2.MORPH_CLOSE, close_k)
    open_k = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    bright_mask = cv2.morphologyEx(bright_mask, cv2.MORPH_OPEN, open_k)

    contours, _ = cv2.findContours(bright_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return image, False

    best_quad = None
    best_area = 0.0
    for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:5]:
        area = cv2.contourArea(contour)
        ratio = area / small_area
        if ratio < 0.25 or ratio > 0.94:
            continue

        peri = cv2.arcLength(contour, True)
        approx = cv2.approxPolyDP(contour, 0.03 * peri, True)
        if len(approx) != 4 or not cv2.isContourConvex(approx):
            continue

        # Ensure the inside is meaningfully brighter than the outside background.
        # Checking the 75th percentile of outside pixels prevents slicing off a shadowed
        # half of the receipt (e.g. bright paper with text below a horizontal fold/divider).
        mask_in = np.zeros_like(small, dtype=np.uint8)
        cv2.drawContours(mask_in, [approx], -1, 255, thickness=-1)
        inside_mean = float(cv2.mean(small, mask=mask_in)[0])
        outside_mask = cv2.bitwise_not(mask_in)
        if cv2.countNonZero(outside_mask) == 0:
            continue
        outside_vals = small[outside_mask > 0]
        outside_mean = float(np.mean(outside_vals))
        outside_p75 = float(np.percentile(outside_vals, 75))
        if inside_mean - outside_mean < 40.0 or outside_p75 > inside_mean - 25.0:
            continue

        quad = approx.reshape(4, 2).astype(np.float32) / det_scale
        # Sanity-check edge lengths, aspect ratio, and near-rectangular corner angles.
        rect = _order_quad_points(quad)
        top_w = np.linalg.norm(rect[1] - rect[0])
        bot_w = np.linalg.norm(rect[2] - rect[3])
        left_h = np.linalg.norm(rect[3] - rect[0])
        right_h = np.linalg.norm(rect[2] - rect[1])
        if min(top_w, bot_w, left_h, right_h) < 0.15 * min(h, w):
            continue
        # Reject extreme trapezoids/wrinkled contours that distort text alignment.
        if min(top_w, bot_w) / max(top_w, bot_w, 1.0) < 0.72:
            continue
        if min(left_h, right_h) / max(left_h, right_h, 1.0) < 0.72:
            continue
        corner_ok = True
        for k in range(4):
            p_prev = rect[(k - 1) % 4]
            p_curr = rect[k]
            p_next = rect[(k + 1) % 4]
            v1 = p_prev - p_curr
            v2 = p_next - p_curr
            denom = float(np.linalg.norm(v1) * np.linalg.norm(v2))
            if denom < 1e-6:
                corner_ok = False
                break
            cos_theta = float(np.clip(np.dot(v1, v2) / denom, -1.0, 1.0))
            angle_deg = float(np.degrees(np.arccos(cos_theta)))
            if angle_deg < 70.0 or angle_deg > 110.0:
                corner_ok = False
                break
        if not corner_ok:
            continue

        if area > best_area:
            best_area = area
            best_quad = quad

    if best_quad is None:
        return image, False

    return _four_point_warp(image, best_quad, pad=12), True


def to_ink_grayscale(image: np.ndarray) -> tuple[np.ndarray, bool]:
    """Convert to grayscale while suppressing bright red/pink/orange stamps & watermarks.

    On red/pink thermal receipt logos (e.g. stamped watermarks), the red channel is bright
    while black/blue/purple ink stays dark across all channels.
    """
    if image.ndim == 2:
        return image.copy(), False

    b, g, r = cv2.split(image)
    b_f = b.astype(np.float32)
    g_f = g.astype(np.float32)
    r_f = r.astype(np.float32)

    lum = 0.299 * r_f + 0.587 * g_f + 0.114 * b_f
    max_gb = np.maximum(g_f, b_f)
    red_excess = r_f - max_gb

    # Identify pixels belonging to red/pink/orange watermarks or stamps.
    red_mask = (red_excess > 16.0) & (r_f > 90.0)
    red_ratio = float(np.count_nonzero(red_mask)) / float(red_mask.size)
    suppressed = False

    if red_ratio > 0.004:
        # Smooth transition from luminance to red channel on strongly red/pink pixels.
        alpha = np.clip((red_excess - 12.0) / 22.0, 0.0, 1.0) * (r_f > 90.0)
        gray = lum * (1.0 - alpha) + r_f * alpha
        suppressed = True
    else:
        gray = lum

    return np.clip(gray, 0, 255).astype(np.uint8), suppressed


def estimate_noise_sigma(gray: np.ndarray) -> float:
    """Robustly estimate high-frequency image noise (Immerkaer Laplacian estimator)."""
    h, w = gray.shape[:2]
    if h < 16 or w < 16:
        return 0.0
    kernel = np.array([[1, -2, 1], [-2, 4, -2], [1, -2, 1]], dtype=np.float32)
    resp = cv2.filter2D(gray.astype(np.float32), cv2.CV_32F, kernel)
    # Use the median absolute value so sharp text edges don't inflate the estimate.
    mad = float(np.median(np.abs(resp)))
    return (mad / 0.6745) / (6.0 ** 0.5)


def normalize_illumination(
    gray: np.ndarray,
    noise_sigma: float = 0.0,
) -> tuple[np.ndarray, bool]:
    """Remove shadows, creases, and tinted paper backgrounds via smooth background division."""
    h, w = gray.shape[:2]
    longest = max(h, w)
    if longest < 64:
        return gray, False

    # Estimate paper background on a 4x downscaled copy for speed and wide-radius smoothness.
    ds = 4 if longest >= 600 else 2
    small = cv2.resize(
        gray,
        (max(1, w // ds), max(1, h // ds)),
        interpolation=cv2.INTER_AREA,
    )

    ksize = max(15, int(round(max(small.shape) * 0.06)))
    if ksize % 2 == 0:
        ksize += 1
    morph_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
    bg_small = cv2.morphologyEx(small, cv2.MORPH_CLOSE, morph_k)
    bg_small = cv2.GaussianBlur(bg_small, (0, 0), sigmaX=max(3.0, ksize * 0.35))
    bg = cv2.resize(bg_small, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    bg = np.maximum(bg, 15.0)

    # Divide out illumination gradients and shadows so paper maps near 255.
    normalized = np.clip((gray.astype(np.float32) / bg) * 255.0, 0.0, 255.0)

    # Check if dynamic range is compressed (faded thermal print / dim gray scan).
    p2, p85 = np.percentile(normalized, [2, 85])
    stretched = False
    if p85 - p2 > 18.0:
        # On noisy photos, avoid lifting shadows aggressively (keeps paper speckle subtle).
        if noise_sigma >= 4.0:
            low = max(0.0, float(p2) * 0.25) if p2 > 45.0 else 0.0
            high = min(255.0, float(p85) * 0.96)
        else:
            low = max(0.0, float(p2) - 0.12 * float(p85 - p2)) if p2 > 35.0 else 0.0
            high = min(255.0, float(p85))
        if high - low > 15.0 and (high < 245.0 or low > 0.0):
            normalized = np.clip((normalized - low) * (255.0 / (high - low)), 0.0, 255.0)
            stretched = True

    return normalized.astype(np.uint8), stretched


def adaptive_denoise(gray: np.ndarray, sigma: float) -> np.ndarray:
    """Apply edge-preserving denoising scaled to measured grain so thin digits stay crisp."""
    if sigma < 3.0:
        return gray
    if sigma < 8.5:
        # Light edge-preserving bilateral filter preserves dot-matrix strokes and commas.
        return cv2.bilateralFilter(gray, d=5, sigmaColor=24, sigmaSpace=24)
    # Stronger grain (e.g. dark smartphone photo): gentle NLM avoids smearing fine characters.
    h_strength = min(7.0, 3.5 + (sigma - 8.5) * 0.25)
    return cv2.fastNlMeansDenoising(
        gray,
        h=h_strength,
        templateWindowSize=7,
        searchWindowSize=15,
    )


def apply_clahe(
    gray: np.ndarray,
    clip_limit: float = CLAHE_CLIP_LIMIT,
    tile_grid_size: tuple[int, int] = CLAHE_TILE_GRID_SIZE,
) -> np.ndarray:
    """Apply Contrast Limited Adaptive Histogram Equalization (CLAHE) to enhance local text contrast."""
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=tile_grid_size)
    return clahe.apply(gray)


def unsharp_mask_sharpen(
    gray: np.ndarray,
    amount: float = SHARPEN_AMOUNT,
    sigma: float = SHARPEN_SIGMA,
) -> np.ndarray:
    """Sharpen text strokes using unsharp masking (default: amount=1.4, sigma=1.0)."""
    blur = cv2.GaussianBlur(gray, (0, 0), sigmaX=sigma)
    return cv2.addWeighted(gray, 1.0 + amount, blur, -amount, 0)


def mild_sharpen(
    gray: np.ndarray,
    noise_sigma: float = 0.0,
    amount: float = SHARPEN_AMOUNT,
    sigma: float = SHARPEN_SIGMA,
) -> np.ndarray:
    """Unsharp mask to crisp up text (amount=1.4, sigma=1.0); softens slightly on heavy noise."""
    effective_amount = amount * 0.5 if noise_sigma >= 6.0 else amount
    return unsharp_mask_sharpen(gray, amount=effective_amount, sigma=sigma)


def _projection_profile_angle(binary: np.ndarray) -> float:
    """Fallback skew estimator maximizing horizontal row projection variance."""
    h, w = binary.shape[:2]
    # Mask outer border strips so torn edges or table borders don't dominate the angle.
    mx = max(1, int(w * 0.04))
    my = max(1, int(h * 0.04))
    inner = binary[my : max(my + 1, h - my), mx : max(mx + 1, w - mx)]
    ih, iw = inner.shape[:2]
    scale = min(1.0, 480.0 / float(max(ih, iw, 1)))
    small = cv2.resize(
        inner,
        (max(1, int(round(iw * scale))), max(1, int(round(ih * scale)))),
        interpolation=cv2.INTER_NEAREST,
    )
    sh, sw = small.shape[:2]
    center = (sw / 2.0, sh / 2.0)

    def score(deg: float) -> float:
        mat = cv2.getRotationMatrix2D(center, -deg, 1.0)
        rot = cv2.warpAffine(
            small, mat, (sw, sh), flags=cv2.INTER_NEAREST, borderValue=0
        )
        hist = rot.sum(axis=1, dtype=np.float64)
        return float(np.var(hist))

    best_deg = 0.0
    best_score = -1.0
    for deg in np.linspace(-15.0, 15.0, 31):
        val = score(float(deg))
        if val > best_score:
            best_score = val
            best_deg = float(deg)

    # Fine refinement around best coarse angle.
    for deg in np.linspace(best_deg - 1.0, best_deg + 1.0, 21):
        val = score(float(deg))
        if val > best_score:
            best_score = val
            best_deg = float(deg)
    return best_deg


def detect_text_angle(image: np.ndarray) -> float:
    """Estimate receipt tilt robustly from merged horizontal text lines."""
    if image.ndim == 3:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    else:
        gray = image

    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)

    h, w = gray.shape[:2]
    # Merge adjacent characters along each horizontal text line into elongated blobs.
    horiz_k_w = max(15, min(45, w // 30))
    horiz_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (horiz_k_w, 3))
    connected = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, horiz_kernel)
    contours, _ = cv2.findContours(connected, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    angles: list[float] = []
    weights: list[float] = []
    min_line_w = max(40.0, w * 0.08)

    for contour in contours:
        area = cv2.contourArea(contour)
        if area < 150.0:
            continue
        (_, _), (rect_w, rect_h), angle = cv2.minAreaRect(contour)
        # Ensure length >= thickness and angle represents the line's horizontal slope.
        if rect_w < rect_h:
            rect_w, rect_h = rect_h, rect_w
            angle += 90.0
        while angle > 45.0:
            angle -= 90.0
        while angle < -45.0:
            angle += 90.0

        if rect_w < min_line_w or rect_h < 3.0:
            continue
        aspect = rect_w / max(rect_h, 1.0)
        if aspect < 3.0 or rect_h > h * 0.12:
            continue
        if abs(angle) > SKEW_MAX_ABS_DEG:
            continue

        angles.append(float(angle))
        weights.append(float(rect_w))

    if len(angles) >= 3:
        order = np.argsort(angles)
        sorted_angles = np.array(angles)[order]
        sorted_weights = np.array(weights)[order]
        cum = np.cumsum(sorted_weights)
        median_idx = int(np.searchsorted(cum, cum[-1] * 0.5))
        median_idx = min(median_idx, len(sorted_angles) - 1)
        return float(sorted_angles[median_idx])

    return _projection_profile_angle(binary)


def rotate_image(image: np.ndarray, angle: float) -> np.ndarray:
    """Rotate an image to upright while expanding the canvas when needed."""
    height, width = image.shape[:2]
    center = (width / 2.0, height / 2.0)
    # minAreaRect returns CW-relative skew; positive angle in getRotationMatrix2D rotates CCW to cancel it.
    matrix = cv2.getRotationMatrix2D(center, angle, 1.0)

    radians = np.deg2rad(abs(angle))
    new_width = int(round(width * np.cos(radians) + height * np.sin(radians)))
    new_height = int(round(height * np.cos(radians) + width * np.sin(radians)))
    matrix[0, 2] += (new_width - width) / 2.0
    matrix[1, 2] += (new_height - height) / 2.0

    border_val = (255, 255, 255) if image.ndim == 3 else 255
    return cv2.warpAffine(
        image,
        matrix,
        (new_width, new_height),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=border_val,
    )


def camscanner_enhance_bgr(image: np.ndarray) -> np.ndarray:
    """CamScanner-style natural document enhancement using OpenCV + Pillow.

    Preserves 100% of real pixels and natural paper tones (no harsh pure B/W clipping):
    1. Gentle edge-preserving denoising (fastNlMeansDenoisingColored / bilateralFilter).
    2. Local contrast enhancement via CLAHE on the CIE LAB lightness channel.
    3. Subtle unsharp masking to keep printed text crisp and readable.
    4. Light Pillow tone polish for clean, even paper appearance.
    """
    if image is None or image.size == 0:
        raise ValueError("Input image array is empty.")

    bgr = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR) if image.ndim == 2 else image.copy()
    gray_est = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    sigma = estimate_noise_sigma(gray_est)

    # 1. Gentle denoising to reduce grain without blurring fine characters
    if sigma >= 6.0:
        h_val = min(7.0, 3.5 + (sigma - 6.0) * 0.25)
        denoised = cv2.fastNlMeansDenoisingColored(
            bgr,
            None,
            h=h_val,
            hColor=max(3.0, h_val * 0.85),
            templateWindowSize=7,
            searchWindowSize=21,
        )
    elif sigma >= 2.5:
        denoised = cv2.bilateralFilter(bgr, d=5, sigmaColor=24, sigmaSpace=24)
    else:
        denoised = bgr

    # 2. CLAHE on the LAB lightness channel to flatten shadows and creases naturally
    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    l_enhanced = clahe.apply(l_ch)
    merged = cv2.merge((l_enhanced, a_ch, b_ch))
    balanced = cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)

    # 3. Subtle unsharp masking so printed text is crisp without halo artifacts
    amount = 0.22 if sigma >= 6.0 else 0.34
    blur = cv2.GaussianBlur(balanced, (0, 0), sigmaX=1.0)
    sharpened = cv2.addWeighted(balanced, 1.0 + amount, blur, -amount, 0)

    # 4. Gentle Pillow tone polish keeping natural clean paper tones
    rgb = cv2.cvtColor(sharpened, cv2.COLOR_BGR2RGB)
    pil_img = Image.fromarray(rgb)
    pil_img = ImageEnhance.Contrast(pil_img).enhance(1.08)
    pil_img = ImageEnhance.Brightness(pil_img).enhance(1.03)
    pil_img = ImageEnhance.Color(pil_img).enhance(0.94)
    return cv2.cvtColor(np.asarray(pil_img), cv2.COLOR_RGB2BGR)


def preprocess_image_array_detailed(
    image: np.ndarray,
    enable_crop: bool = True,
    mode: str = "ocr",
) -> tuple[np.ndarray, PreprocessInfo]:
    """Run the receipt enhancement pipeline on an in-memory image array.

    Modes:
    - "ocr" (default): grayscale ink extraction tuned for PaddleOCR accuracy.
    - "camscanner": natural color-preserving OpenCV + Pillow enhancement for /compare.
    """
    if image is None or image.size == 0:
        raise ValueError("Input image array is empty.")

    info = PreprocessInfo()
    working, info.upscaled = scale_for_ocr(image)

    if enable_crop:
        working, info.cropped = auto_crop_receipt(working)

    if mode == "camscanner":
        gray_est = cv2.cvtColor(working, cv2.COLOR_BGR2GRAY) if working.ndim == 3 else working
        info.noise_sigma = estimate_noise_sigma(gray_est)
        enhanced = camscanner_enhance_bgr(working)
        info.contrast_stretched = True
        angle = detect_text_angle(enhanced)
        info.angle = angle
        result = rotate_image(enhanced, angle) if abs(angle) >= SKEW_MIN_APPLY_DEG else enhanced
        return result, info

    gray, info.red_watermark_suppressed = to_ink_grayscale(working)
    info.noise_sigma = estimate_noise_sigma(gray)
    denoised = adaptive_denoise(gray, info.noise_sigma)
    normalized, info.contrast_stretched = normalize_illumination(denoised, noise_sigma=info.noise_sigma)

    # Smooth any grain amplified by illumination division on noisy camera photos.
    post_sigma = estimate_noise_sigma(normalized)
    if post_sigma >= 4.5:
        normalized = cv2.bilateralFilter(normalized, d=5, sigmaColor=24, sigmaSpace=24)

    # Local adaptive contrast enhancement (CLAHE) for crisp faded/low-contrast text.
    clahe_img = apply_clahe(normalized)
    info.clahe_applied = True

    # Unsharp mask sharpening (amount=1.4, sigma=1.0) to crisp up character edges.
    sharpened = mild_sharpen(
        clahe_img,
        noise_sigma=post_sigma,
        amount=SHARPEN_AMOUNT,
        sigma=SHARPEN_SIGMA,
    )

    angle = detect_text_angle(sharpened)
    info.angle = angle
    if abs(angle) >= SKEW_MIN_APPLY_DEG:
        result = rotate_image(sharpened, angle)
    else:
        result = sharpened

    # Quiet white margin prevents edge digits from clipping during OCR detection.
    result = cv2.copyMakeBorder(
        result, 16, 16, 16, 16, cv2.BORDER_CONSTANT, value=255
    )
    return result, info


def preprocess_image_array(image: np.ndarray) -> tuple[np.ndarray, float]:
    """Enhance, normalize illumination, denoise, and deskew an in-memory image."""
    processed, info = preprocess_image_array_detailed(image)
    return processed, info.angle


def preprocess_image_detailed(input_path: str | Path) -> tuple[np.ndarray, PreprocessInfo]:
    """Load any supported image format (with EXIF/HEIC handling) and return image + telemetry."""
    image = load_image_bgr(input_path, max_side=MAX_IMAGE_SIDE)
    return preprocess_image_array_detailed(image)


def preprocess_image(input_path: str | Path) -> tuple[np.ndarray, float]:
    """Load any supported image format (with EXIF/HEIC handling) and preprocess it."""
    processed, info = preprocess_image_detailed(input_path)
    return processed, info.angle


def _output_filename(image_path: Path) -> str:
    """Convert HEIC/HEIF outputs to .png so downstream tools read standard formats."""
    if image_path.suffix.lower() in HEIC_EXTENSIONS:
        return f"{image_path.stem}.png"
    return image_path.name


def process_path(input_path: Path, output_dir: Path) -> list[tuple[Path, float]]:
    output_dir.mkdir(parents=True, exist_ok=True)

    if input_path.is_file():
        input_files = [input_path]
    elif input_path.is_dir():
        input_files = sorted(
            path
            for path in input_path.iterdir()
            if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS
        )
    else:
        raise FileNotFoundError(f"Input path does not exist: {input_path}")

    results = []
    for image_path in input_files:
        processed, angle = preprocess_image(image_path)
        output_path = output_dir / _output_filename(image_path)
        saved_path = save_image_cv(output_path, processed)
        results.append((saved_path, angle))
    return results


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Enhance receipt & camera images (crop, watermark suppress, shadow removal, "
            "adaptive denoise, sharpen, and text-line deskew)."
        )
    )
    parser.add_argument(
        "input",
        nargs="?",
        default="data/receipts/raw",
        help="Input image or directory (default: data/receipts/raw)",
    )
    parser.add_argument(
        "-o",
        "--output",
        default="data/processed/images",
        help="Output directory (default: data/processed/images)",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    results = process_path(Path(args.input), Path(args.output))
    for output_path, angle in results:
        print(f"{output_path} (detected angle: {angle:.2f} degrees)")


if __name__ == "__main__":
    main()
