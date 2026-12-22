from pathlib import Path
from typing import Literal

from PIL import Image, UnidentifiedImageError

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png"}
AUDIO_EXTENSIONS = {".wav"}

MediaType = Literal["image", "audio"]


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
    elif ext in AUDIO_EXTENSIONS:
        media_type = "audio"
    else:
        raise IngestionError(
            f"Unsupported file extension '{ext}' for {path}. "
            f"Allowed: {sorted(IMAGE_EXTENSIONS | AUDIO_EXTENSIONS)}"
        )

    try:
        with path.open("rb") as f:
            header = f.read(16)
            if not header:
                raise IngestionError(f"Unreadable or empty content: {path}")
    except OSError as exc:
        raise IngestionError(f"Unreadable file {path}: {exc}") from exc

    if ext in IMAGE_EXTENSIONS:
        try:
            with Image.open(path) as image:
                image.verify()
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise IngestionError(f"Invalid image file blocked: {path}") from exc

    return {
        "path": str(path),
        "filename": path.name,
        "media_type": media_type,
        "extension": ext,
        "size_bytes": size_bytes,
    }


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