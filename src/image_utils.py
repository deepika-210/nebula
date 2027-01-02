from __future__ import annotations

import threading
from pathlib import Path
from typing import Literal

import cv2
import numpy as np
from PIL import Image, ImageOps

IMAGE_EXTENSIONS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".heic",
    ".heif",
    ".bmp",
    ".tif",
    ".tiff",
}
HEIC_EXTENSIONS = {".heic", ".heif"}
PDF_EXTENSIONS = {".pdf"}
AUDIO_EXTENSIONS = {".wav", ".mp3", ".m4a", ".flac", ".ogg"}
SUPPORTED_DOCUMENT_EXTENSIONS = IMAGE_EXTENSIONS | PDF_EXTENSIONS

# Formats cv2.imencode handles natively while keeping matching extension.
OPENCV_OUTPUT_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff", ".webp"}

MAX_IMAGE_SIDE = 1800
MIN_PDF_TEXT_CHARS = 12
DEFAULT_PDF_DPI = 250

_HEIF_BRANDS = {
    b"heic",
    b"heix",
    b"hevc",
    b"hevx",
    b"heim",
    b"heis",
    b"hevm",
    b"hevs",
    b"mif1",
    b"msf1",
}

_heif_registered: bool | None = None
_PDFIUM_LOCK = threading.Lock()

PdfMode = Literal["text", "scanned", "hybrid"]


class HeifSupportError(RuntimeError):
    """Raised when HEIC/HEIF input is provided without pillow-heif installed."""


def register_heif_support() -> bool:
    """Register pillow-heif with Pillow if available. Returns True on success."""
    global _heif_registered
    if _heif_registered is True:
        return True
    try:
        import pillow_heif

        pillow_heif.register_heif_opener()
        _heif_registered = True
        return True
    except ImportError:
        _heif_registered = False
        return False


def is_heif_available() -> bool:
    """Return True if HEIC/HEIF decoding support (pillow-heif) is installed."""
    return register_heif_support()


def is_heif_header(header: bytes) -> bool:
    """Return True if file header matches an ISO BMFF HEIC/HEIF container."""
    if len(header) < 12:
        return False
    return header[4:8] == b"ftyp" and header[8:12] in _HEIF_BRANDS


def is_pdf_header(header: bytes) -> bool:
    """Return True if a PDF signature appears within the first 1024 bytes."""
    return b"%PDF-" in header[:1024]


def _normalize_to_rgb(image: Image.Image) -> Image.Image:
    """Normalize any Pillow image mode (alpha, CMYK, 16-bit gray, palette) to 8-bit RGB."""
    # For multi-frame formats (e.g. animated WEBP, multi-page TIFF), use the first frame.
    if getattr(image, "is_animated", False) or getattr(image, "n_frames", 1) > 1:
        try:
            image.seek(0)
        except EOFError:
            pass

    # Auto-orient camera-captured photos using EXIF Orientation tag (1-8).
    image = ImageOps.exif_transpose(image)

    mode = image.mode
    if mode == "RGB":
        return image

    # Composite transparent images (PNG/WEBP/TIFF) onto a white background for OCR.
    if mode in ("RGBA", "LA", "PA"):
        rgba = image.convert("RGBA")
        background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(background, rgba).convert("RGB")

    if mode == "P" and "transparency" in image.info:
        rgba = image.convert("RGBA")
        background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(background, rgba).convert("RGB")

    # Properly scale high-bit-depth grayscale scans instead of clipping at 255.
    if mode in ("I;16", "I;16L", "I;16B", "I;16N", "I", "F"):
        arr = np.array(image, dtype=np.float32)
        min_val = float(arr.min()) if arr.size else 0.0
        max_val = float(arr.max()) if arr.size else 0.0
        if max_val > min_val:
            scaled = (arr - min_val) * (255.0 / (max_val - min_val))
        else:
            scaled = np.zeros_like(arr)
        return Image.fromarray(scaled.astype(np.uint8), mode="L").convert("RGB")

    return image.convert("RGB")


def open_image_pil(path: str | Path) -> Image.Image:
    """Open any supported image (JPG/PNG/WEBP/HEIC/HEIF/BMP/TIFF) as EXIF-corrected 8-bit RGB."""
    file_path = Path(path)
    ext = file_path.suffix.lower()

    with file_path.open("rb") as handle:
        header = handle.read(16)

    needs_heif = ext in HEIC_EXTENSIONS or is_heif_header(header)
    if needs_heif and not register_heif_support():
        raise HeifSupportError(
            "HEIC/HEIF decoding requires the 'pillow-heif' package. "
            "Install it with: pip install pillow-heif"
        )

    with Image.open(file_path) as raw_img:
        rgb_img = _normalize_to_rgb(raw_img)
        rgb_img.load()
        return rgb_img


def resize_bgr_if_needed(
    image: np.ndarray,
    max_side: int | None = MAX_IMAGE_SIDE,
) -> np.ndarray:
    """Downscale overly large images (e.g. high-MP camera photos) while keeping aspect ratio."""
    if max_side is None or max_side <= 0:
        return image
    height, width = image.shape[:2]
    longest = max(height, width)
    if longest <= max_side:
        return image
    scale = max_side / float(longest)
    new_width = max(1, int(round(width * scale)))
    new_height = max(1, int(round(height * scale)))
    return cv2.resize(image, (new_width, new_height), interpolation=cv2.INTER_AREA)


def pil_to_bgr(
    pil_image: Image.Image,
    max_side: int | None = MAX_IMAGE_SIDE,
) -> np.ndarray:
    """Convert a PIL image to an OpenCV BGR uint8 array, optionally downscaling."""
    rgb_img = _normalize_to_rgb(pil_image)
    rgb_array = np.array(rgb_img, dtype=np.uint8)
    bgr = cv2.cvtColor(rgb_array, cv2.COLOR_RGB2BGR)
    return resize_bgr_if_needed(bgr, max_side=max_side)


def load_image_bgr(
    path: str | Path,
    max_side: int | None = MAX_IMAGE_SIDE,
) -> np.ndarray:
    """Load any supported image as an EXIF-corrected OpenCV BGR array."""
    rgb_img = open_image_pil(path)
    bgr = cv2.cvtColor(np.array(rgb_img, dtype=np.uint8), cv2.COLOR_RGB2BGR)
    return resize_bgr_if_needed(bgr, max_side=max_side)


def save_image_cv(output_path: str | Path, image: np.ndarray) -> Path:
    """Write an OpenCV image safely (supports Unicode paths on Windows)."""
    target = Path(output_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    ext = target.suffix.lower()
    if ext not in OPENCV_OUTPUT_EXTENSIONS:
        ext = ".png"
        target = target.with_suffix(ext)

    encode_params: list[int] = []
    if ext in (".jpg", ".jpeg"):
        encode_params = [int(cv2.IMWRITE_JPEG_QUALITY), 95]
    elif ext == ".webp":
        encode_params = [int(cv2.IMWRITE_WEBP_QUALITY), 95]

    ok, encoded = cv2.imencode(ext, image, encode_params)
    if not ok:
        raise OSError(f"Could not encode output image: {target}")
    target.write_bytes(encoded.tobytes())
    return target


def convert_image_to_standard(
    input_path: str | Path,
    output_path: str | Path | None = None,
    target_format: Literal["PNG", "JPEG"] = "PNG",
) -> Path:
    """Convert any supported image (including HEIC/HEIF and WEBP) to EXIF-oriented PNG or JPEG."""
    src = Path(input_path)
    rgb_img = open_image_pil(src)
    fmt = target_format.upper()
    if fmt not in ("PNG", "JPEG"):
        raise ValueError(f"Unsupported target format '{target_format}'. Use 'PNG' or 'JPEG'.")

    suffix = ".png" if fmt == "PNG" else ".jpg"
    if output_path is None:
        dest = Path("data/processed/images") / f"{src.stem}{suffix}"
    else:
        dest = Path(output_path)
        if dest.suffix.lower() not in (".png", ".jpg", ".jpeg"):
            dest = dest.with_suffix(suffix)

    dest.parent.mkdir(parents=True, exist_ok=True)
    save_kwargs = {"quality": 95} if fmt == "JPEG" else {}
    rgb_img.save(dest, format=fmt, **save_kwargs)
    return dest


def normalized_input_format(path: str | Path, pil_format: str | None = None) -> str:
    """Return a clean lowercase format label such as 'jpeg', 'png', 'webp', 'heic', or 'pdf'."""
    ext = Path(path).suffix.lower()
    if ext in (".jpg", ".jpeg"):
        return "jpeg"
    if ext in HEIC_EXTENSIONS:
        return "heic" if ext == ".heic" else "heif"
    if ext == ".tif":
        return "tiff"
    if ext:
        return ext.lstrip(".")
    if pil_format:
        return pil_format.lower()
    return "unknown"


def inspect_pdf(pdf_path: str | Path) -> tuple[int, PdfMode]:
    """Validate a PDF file and classify it as 'text', 'scanned', or 'hybrid'."""
    import pypdfium2 as pdfium

    with _PDFIUM_LOCK:
        doc = pdfium.PdfDocument(str(pdf_path))
        try:
            page_count = len(doc)
            if page_count == 0:
                raise ValueError(f"PDF has no pages: {pdf_path}")

            text_pages = 0
            scanned_pages = 0
            for idx in range(page_count):
                page = doc[idx]
                try:
                    textpage = page.get_textpage()
                    try:
                        raw_text = textpage.get_text_range() or ""
                    finally:
                        textpage.close()
                finally:
                    page.close()

                alnum_count = sum(1 for ch in raw_text if ch.isalnum())
                if alnum_count >= MIN_PDF_TEXT_CHARS:
                    text_pages += 1
                else:
                    scanned_pages += 1
        finally:
            doc.close()

    if text_pages > 0 and scanned_pages == 0:
        pdf_mode: PdfMode = "text"
    elif scanned_pages > 0 and text_pages == 0:
        pdf_mode = "scanned"
    else:
        pdf_mode = "hybrid"
    return page_count, pdf_mode


def extract_pdf_pages(
    pdf_path: str | Path,
    target_dpi: int = DEFAULT_PDF_DPI,
    max_side: int = MAX_IMAGE_SIDE,
    min_text_chars: int = MIN_PDF_TEXT_CHARS,
) -> list[dict]:
    """Read a PDF page by page, keeping native text for text pages and rendering scanned pages."""
    import pypdfium2 as pdfium

    pages: list[dict] = []
    with _PDFIUM_LOCK:
        doc = pdfium.PdfDocument(str(pdf_path))
        try:
            page_count = len(doc)
            if page_count == 0:
                raise ValueError(f"PDF has no pages: {pdf_path}")

            for idx in range(page_count):
                page = doc[idx]
                try:
                    textpage = page.get_textpage()
                    try:
                        raw_text = textpage.get_text_range() or ""
                    finally:
                        textpage.close()

                    alnum_count = sum(1 for ch in raw_text if ch.isalnum())
                    if alnum_count >= min_text_chars:
                        pages.append(
                            {
                                "page_number": idx + 1,
                                "mode": "text",
                                "text": raw_text,
                                "image": None,
                            }
                        )
                    else:
                        width_pt, height_pt = page.get_size()
                        longest_pt = max(float(width_pt), float(height_pt), 1.0)
                        desired_scale = target_dpi / 72.0
                        max_scale = max_side / longest_pt
                        scale = max(1.0, min(desired_scale, max_scale)) if max_scale >= 1.0 else max_scale

                        bitmap = page.render(scale=scale)
                        try:
                            pil_img = bitmap.to_pil().copy()
                        finally:
                            bitmap.close()

                        pages.append(
                            {
                                "page_number": idx + 1,
                                "mode": "scanned",
                                "text": raw_text,
                                "image": _normalize_to_rgb(pil_img),
                            }
                        )
                finally:
                    page.close()
        finally:
            doc.close()

    return pages
