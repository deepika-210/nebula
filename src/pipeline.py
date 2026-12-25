import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

from ingest import IngestionError, validate_and_classify


def str_to_bool(value: str) -> bool:
    v = value.strip().lower()
    if v in ("true", "1", "yes", "y"):
        return True
    if v in ("false", "0", "no", "n"):
        return False
    raise argparse.ArgumentTypeError(f"Expected 'true' or 'false', got '{value}'")


def serialize_result(result: Any) -> Any:
    if hasattr(result, "model_dump"):
        return result.model_dump()
    if isinstance(result, (dict, list, str, int, float, bool)) or result is None:
        return result
    return str(result)


def format_receipt_text(raw_text: str) -> str:
    text = re.sub(
        r"(?i)(SUBTOTAL|TAX\s*(?:\([^)]*\))?|TOTAL)\s*:?\s*\n+\s*",
        lambda m: f"{m.group(1).strip()}: ",
        raw_text.strip(),
    )
    return text


def format_val(val: Any, key: str) -> str:
    if key == "confidence" and isinstance(val, (int, float)):
        return f"{val:.6f}"
    if isinstance(val, float):
        return f"{val:.2f}"
    return str(val)


def print_comparison_table(media_type: str, raw_res: Any, clean_res: Any) -> None:
    raw_d = (serialize_result(raw_res) if not isinstance(raw_res, dict) else raw_res) or {}
    clean_d = (serialize_result(clean_res) if not isinstance(clean_res, dict) else clean_res) or {}

    w_field, w_col, w_dev = 18, 16, 18
    total_w = w_field + w_col + w_col + w_dev + 9

    print("\n" + "=" * total_w)
    print(f" BEFORE vs AFTER COMPARISON ({media_type.upper()})")
    print("=" * total_w)

    if media_type == "image":
        raw_text = clean_d.get("raw_text") or ""
        print("\n[Simple Extracted Text - After Preprocessing]")
        print(format_receipt_text(raw_text) if raw_text.strip() else "(empty)")
        print()

        header = (
            f"{'Field':<{w_field}} | {'Before (Raw)':<{w_col}} | "
            f"{'After (Clean)':<{w_col}} | {'Deviation':<{w_dev}}"
        )
        print(header)
        print("-" * total_w)
        for key in ["currency", "merchant", "transaction_date", "subtotal", "tax", "total", "confidence"]:
            b = raw_d.get(key)
            a = clean_d.get(key)
            if isinstance(b, (int, float)) and isinstance(a, (int, float)):
                diff = a - b
                if key == "confidence":
                    dev = f"{diff:+.6f}" if abs(diff) > 1e-9 else "0 (No change)"
                else:
                    dev = f"{diff:+.2f}" if abs(diff) > 1e-9 else "0 (No change)"
            else:
                dev = "No change" if b == a else "Changed"

            print(
                f"{key:<{w_field}} | {format_val(b, key):<{w_col}} | "
                f"{format_val(a, key):<{w_col}} | {dev:<{w_dev}}"
            )

    elif media_type == "audio":
        b_text = (raw_d.get("text") or "").strip()
        a_text = (clean_d.get("text") or "").strip()
        print("\n[Before (Raw) Transcript]:")
        print(b_text if b_text else "(empty)")
        print("\n[After (Clean) Transcript]:")
        print(a_text if a_text else "(empty)")
        print()

        header = (
            f"{'Metric':<{w_field}} | {'Before (Raw)':<{w_col}} | "
            f"{'After (Clean)':<{w_col}} | {'Deviation':<{w_dev}}"
        )
        print(header)
        print("-" * total_w)
        for key in ["language", "confidence"]:
            b = raw_d.get(key)
            a = clean_d.get(key)
            if isinstance(b, (int, float)) and isinstance(a, (int, float)):
                diff = a - b
                dev = f"{diff:+.6f}" if abs(diff) > 1e-9 else "0 (No change)"
            else:
                dev = "No change" if b == a else "Changed"

            print(
                f"{key:<{w_field}} | {format_val(b, key):<{w_col}} | "
                f"{format_val(a, key):<{w_col}} | {dev:<{w_dev}}"
            )

        status = "Changed" if b_text != a_text else "Identical"
        print(
            f"{'transcript':<{w_field}} | {'(above)':<{w_col}} | "
            f"{'(above)':<{w_col}} | {status:<{w_dev}}"
        )

    print("=" * total_w)


def run_audio_pipeline(file_path: Path, do_preprocess: bool, quiet: bool = False) -> Any:
    from extract_audio import transcribe_audio
    from preprocess_audio import preprocess_audio

    if do_preprocess:
        print("[2/3] Preprocessing audio (16kHz, denoise, trim, normalize)...")
        target_path = preprocess_audio(file_path)
        print(f"      Saved cleaned file to: {target_path}")
    else:
        print("[2/3] Skipping preprocessing (--preprocess false).")
        target_path = file_path

    print(f"[3/3] Extracting transcript from: {target_path}")
    result = transcribe_audio(target_path)

    if not quiet:
        print("\n--- Pipeline Result (Audio) ---")
        print(f"File:       {result.file}")
        print(f"Language:   {result.language}")
        if hasattr(result, "confidence"):
            print(f"Confidence: {result.confidence:.4f}")
        print(f"Transcript: {result.text}")
    return result


def run_image_pipeline(file_path: Path, do_preprocess: bool, quiet: bool = False) -> Any:
    import extract_image

    if do_preprocess:
        import preprocess_image

        action = "Converting + preprocessing image" if needs_conversion else "Preprocessing image"
        print(f"[2/3] {action} (EXIF orient, grayscale, denoise, CLAHE, deskew)...")
        if hasattr(preprocess_image, "preprocess_image"):
            target_path = preprocess_image.process_path(file_path, Path("data/processed/images"))[0][0]
        else:
            raise AttributeError(
                "No 'preprocess_image(path)' function found in src/preprocess_image.py"
            )
        print(f"      Saved cleaned file to: {target_path}")
    elif needs_conversion:
        from image_utils import convert_image_to_standard

        print("[2/3] Converting HEIC/HEIF image to standard PNG...")
        target_path = convert_image_to_standard(file_path, target_format="PNG")
        print(f"      Saved converted file to: {target_path}")
    else:
        print("[2/3] Skipping preprocessing (--preprocess false).")
        target_path = file_path

    print(f"[3/3] Extracting receipt fields from: {target_path}")
    if hasattr(extract_image, "extract_receipt"):
        result = extract_image.extract_receipt(str(target_path))
    elif hasattr(extract_image, "extract_image"):
        result = extract_image.extract_image(str(target_path))
    else:
        raise AttributeError(
            "No 'extract_receipt(path)' or 'extract_image(path)' function found in src/extract_image.py"
        )

    if not quiet:
        print("\n--- Pipeline Result (Receipt Image) ---")
        print(json.dumps(serialize_result(result), indent=2, ensure_ascii=False, default=str))
    return result


def run_pipeline(input_file: str, do_preprocess: bool, quiet: bool = False) -> dict[str, Any]:
    print(f"[1/3] Ingesting: {input_file}")
    meta = validate_and_classify(input_file)
    file_path = Path(meta["path"])
    media_type = meta["media_type"]
    extra = ""
    if media_type == "pdf":
        extra = f", {meta.get('pdf_type', 'unknown')}, {meta.get('page_count', '?')} page(s)"
    elif meta.get("needs_conversion"):
        extra = ", conversion required"
    print(
        f"      Detected type: {media_type} ({meta['extension']}, "
        f"{meta['size_bytes']} bytes{extra})"
    )

    if media_type == "audio":
        result = run_audio_pipeline(file_path, do_preprocess, quiet=quiet)
    elif media_type == "image":
        result = run_image_pipeline(file_path, do_preprocess, quiet=quiet)
    else:
        raise IngestionError(f"Unsupported media type: {media_type}")

    return {
        "input": str(file_path),
        "media_type": media_type,
        "preprocessed": do_preprocess,
        "result": serialize_result(result),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description=(
            "Unified Nebula Pipeline: Ingest -> Preprocess -> Extract "
            "(Images, Scanned/Text PDFs, and Audio)"
        )
    )
    parser.add_argument(
        "--input",
        required=True,
        help=(
            "Path to the input file (.wav for audio; "
            ".jpg/.jpeg/.png/.webp/.heic/.heif/.bmp/.tif/.tiff for images; "
            ".pdf for scanned or text-based PDFs)"
        ),
    )
    parser.add_argument(
        "--preprocess",
        type=str_to_bool,
        default=True,
        help="Whether to run preprocessing before extraction (true/false)",
    )
    parser.add_argument(
        "--compare",
        action="store_true",
        help="Run both raw and preprocessed pipelines and show a side-by-side comparison table",
    )
    args = parser.parse_args()
    try:
        if args.compare:
            print(">>> Running BEFORE (Raw)...")
            raw_out = run_pipeline(args.input, do_preprocess=False, quiet=True)
            print("\n>>> Running AFTER (Preprocessed)...")
            clean_out = run_pipeline(args.input, do_preprocess=True, quiet=True)
            print_comparison_table(raw_out["media_type"], raw_out["result"], clean_out["result"])
        else:
            run_pipeline(args.input, args.preprocess)
    except IngestionError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
