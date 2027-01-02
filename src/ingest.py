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


def _sniff_audio_container(header: bytes) -> str | None:
    """Detect real audio container format from leading magic bytes."""
    if len(header) >= 12 and header[0:4] in (b"RIFF", b"RF64") and header[8:12] == b"WAVE":
        return "wav"
    if len(header) >= 4 and header[0:4] == b"fLaC":
        return "flac"
    if len(header) >= 4 and header[0:4] == b"OggS":
        return "ogg"
    if len(header) >= 12 and header[4:8] == b"ftyp":
        return "m4a"
    if len(header) >= 3 and header[0:3] == b"ID3":
        return "mp3"
    if len(header) >= 2 and header[0] == 0xFF and (header[1] & 0xE0) == 0xE0:
        return "mp3"
    return None


def validate_audio_readable(path: Path) -> dict:
    """Verify an audio file has readable headers/stream using soundfile with PyAV fallback.

    Checks WAV, MP3, M4A, FLAC, and OGG container signatures and flags any
    extension-vs-content mismatch (e.g. a FLAC renamed to .mp3).
    """
    ext_fmt = path.suffix.lstrip(".").lower()
    with path.open("rb") as f:
        header = f.read(64)
    sniffed_fmt = _sniff_audio_container(header)
    mismatch_warning: str | None = None
    if sniffed_fmt and ext_fmt and sniffed_fmt != ext_fmt:
        mismatch_warning = (
            f"Extension mismatch: file is named '.{ext_fmt}' but header matches '{sniffed_fmt}'."
        )

    sf_error: Exception | None = None
    try:
        import soundfile as sf

        info = sf.info(str(path))
        if info.frames <= 0 or info.samplerate <= 0:
            raise IngestionError(f"Empty or unreadable audio stream blocked: {path}")
        res = {
            "sample_rate": int(info.samplerate),
            "channels": int(info.channels),
            "duration_seconds": round(float(info.duration), 4),
            "detected_format": sniffed_fmt or ext_fmt,
            "decoder": "soundfile",
        }
        if mismatch_warning:
            res["format_mismatch"] = mismatch_warning
        return res
    except IngestionError:
        raise
    except Exception as exc:
        sf_error = exc

    try:
        import av

        with av.open(str(path)) as container:
            audio_streams = [s for s in container.streams if s.type == "audio"]
            if not audio_streams:
                raise IngestionError(f"No audio stream found in file: {path}")
            stream = audio_streams[0]
            sr = int(stream.codec_context.sample_rate or 0)
            channels = int(stream.codec_context.channels or 0)
            decoded_any = False
            for frame in container.decode(stream):
                if frame.samples > 0:
                    decoded_any = True
                    break
            if not decoded_any:
                raise IngestionError(f"Empty or undecodable audio file blocked: {path}")
            duration = (
                float(stream.duration * stream.time_base)
                if stream.duration is not None and stream.time_base is not None
                else float(container.duration / av.time_base)
                if container.duration is not None
                else None
            )
            res = {
                "sample_rate": sr if sr > 0 else None,
                "channels": channels if channels > 0 else None,
                "duration_seconds": round(duration, 4) if duration is not None else None,
                "detected_format": sniffed_fmt or ext_fmt,
                "decoder": "pyav",
            }
            if mismatch_warning:
                res["format_mismatch"] = mismatch_warning
            return res
    except IngestionError:
        raise
    except Exception as exc:
        raise IngestionError(
            f"Invalid or corrupted audio file blocked: {path} "
            f"(soundfile: {sf_error}; pyav: {exc})"
        ) from exc


def validate_and_classify(file_path: str | Path, verify_audio: bool = False) -> dict:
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

    audio_info: dict | None = None
    if media_type == "audio" and verify_audio:
        audio_info = validate_audio_readable(path)

    result = {
        "path": str(path),
        "filename": path.name,
        "media_type": media_type,
        "extension": ext,
        "size_bytes": size_bytes,
        "input_format": input_format,
        "needs_conversion": needs_conversion,
    }
    if audio_info is not None:
        result["audio_info"] = audio_info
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
        print(json.dumps(validate_and_classify(target, verify_audio=True), indent=2))
