from pathlib import Path
from typing import Literal

from PIL import Image, UnidentifiedImageError

from image_utils import (
    AUDIO_EXTENSIONS,
    HEIC_EXTENSIONS,
    IMAGE_EXTENSIONS,
    PDF_EXTENSIONS,
    inspect_pdf,
    is_heif_header,
    is_pdf_header,
    normalized_input_format,
    register_heif_support,
)

MediaType = Literal["image", "audio", "pdf"]


class IngestionError(ValueError):
    """Raised when an input file fails ingestion guardrails."""


def validate_and_classify(file_path: str | Path) -> dict:
    path = Path(file_path)

    if not path.exists():
        raise IngestionError(f"File not found: {path}")

    if not path.is_file():
        raise IngestionError(f"Path is not a file: {path}")

    size_bytes = path.stat().st_size
    if size_bytes == 0:
        raise IngestionError(f"Empty (0-byte) file blocked: {path}")

    ext = path.suffix.lower()
    if ext in IMAGE_EXTENSIONS:
        media_type: MediaType = "image"
    elif ext in PDF_EXTENSIONS:
        media_type = "pdf"
    elif ext in AUDIO_EXTENSIONS:
        media_type = "audio"
    else:
        allowed = sorted(IMAGE_EXTENSIONS | PDF_EXTENSIONS | AUDIO_EXTENSIONS)
        raise IngestionError(
            f"Unsupported file extension '{ext}' for {path}. Allowed: {allowed}"
        )

    try:
        with path.open("rb") as f:
            header = f.read(1024)
            if not header:
                raise IngestionError(f"Unreadable or empty content: {path}")
    except OSError as exc:
        raise IngestionError(f"Unreadable file {path}: {exc}") from exc

    input_format = normalized_input_format(path)
    needs_conversion = False
    page_count: int | None = None
    pdf_type: str | None = None

    if media_type == "image":
        if ext in HEIC_EXTENSIONS or is_heif_header(header):
            needs_conversion = True
            if not register_heif_support():
                raise IngestionError(
                    "HEIC/HEIF support requires 'pillow-heif'. "
                    "Install it with: pip install pillow-heif"
                )
        try:
            with Image.open(path) as image:
                detected_format = image.format
                image.verify()
            input_format = normalized_input_format(path, detected_format)
            if detected_format and detected_format.upper() in ("HEIF", "HEIC"):
                needs_conversion = True
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise IngestionError(f"Invalid image file blocked: {path}") from exc

    elif media_type == "pdf":
        if not is_pdf_header(header):
            raise IngestionError(f"Invalid PDF file blocked (missing %PDF- header): {path}")
        try:
            page_count, pdf_type = inspect_pdf(path)
        except Exception as exc:
            raise IngestionError(f"Invalid or unreadable PDF file blocked: {path}") from exc
        input_format = "pdf"

    result = {
        "path": str(path),
        "filename": path.name,
        "media_type": media_type,
        "extension": ext,
        "size_bytes": size_bytes,
        "input_format": input_format,
        "needs_conversion": needs_conversion,
    }
    if page_count is not None:
        result["page_count"] = page_count
    if pdf_type is not None:
        result["pdf_type"] = pdf_type
    return result


def scan_raw_directory(raw_dir: str | Path) -> dict:
    directory = Path(raw_dir)
    if not directory.exists() or not directory.is_dir():
        raise IngestionError(f"Directory not found: {directory}")

    accepted = []
    rejected = []

    for item in sorted(directory.iterdir()):
        if not item.is_file():
            continue
        try:
            accepted.append(validate_and_classify(item))
        except IngestionError as exc:
            rejected.append({"path": str(item), "reason": str(exc)})

    return {"accepted": accepted, "rejected": rejected}


if __name__ == "__main__":
    import json
    import sys

    if len(sys.argv) < 2:
        print("Usage: python src/ingest.py <file_or_raw_dir>")
        sys.exit(1)

    target = Path(sys.argv[1])
    if target.is_dir():
        print(json.dumps(scan_raw_directory(target), indent=2))
    else:
        print(json.dumps(validate_and_classify(target), indent=2))
