import argparse
import json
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


def run_audio_pipeline(file_path: Path, do_preprocess: bool) -> Any:
    from extract_audio import transcribe_audio
    from preprocess_audio import preprocess_audio

    # 2. PREPROCESS
    if do_preprocess:
        print("[2/3] Preprocessing audio (16kHz, denoise, trim, normalize)...")
        target_path = preprocess_audio(file_path)
        print(f"      Saved cleaned file to: {target_path}")
    else:
        print("[2/3] Skipping preprocessing (--preprocess false).")
        target_path = file_path

    # 3. EXTRACT
    print(f"[3/3] Extracting transcript from: {target_path}")
    result = transcribe_audio(target_path)

    print("\n--- Pipeline Result (Audio) ---")
    print(f"File:       {result.file}")
    print(f"Language:   {result.language}")
    if hasattr(result, "confidence"):
        print(f"Confidence: {result.confidence:.4f}")
    print(f"Transcript: {result.text}")
    return result


def run_image_pipeline(file_path: Path, do_preprocess: bool) -> Any:
    import extract_image

    # 2. PREPROCESS
    if do_preprocess:
        import preprocess_image

        print("[2/3] Preprocessing image (grayscale, denoise, CLAHE, deskew)...")
        if hasattr(preprocess_image, "preprocess_image"):
            target_path = preprocess_image.process_path(file_path, Path("data/processed/images"))[0][0]


        else:
            raise AttributeError(
                "No 'preprocess_image(path)' function found in src/preprocess_image.py"
            )
        print(f"      Saved cleaned file to: {target_path}")
    else:
        print("[2/3] Skipping preprocessing (--preprocess false).")
        target_path = file_path

    # 3. EXTRACT
    print(f"[3/3] Extracting receipt fields from: {target_path}")
    if hasattr(extract_image, "extract_receipt"):
        result = extract_image.extract_receipt(str(target_path))
    elif hasattr(extract_image, "extract_image"):
        result = extract_image.extract_image(str(target_path))
    else:
        raise AttributeError(
            "No 'extract_receipt(path)' or 'extract_image(path)' function found in src/extract_image.py"
        )

    print("\n--- Pipeline Result (Receipt Image) ---")
    print(json.dumps(serialize_result(result), indent=2, ensure_ascii=False,default=str))
    return result


def run_pipeline(input_file: str, do_preprocess: bool) -> dict[str, Any]:
    # 1. INGEST (using src/ingest.py guardrails)
    print(f"[1/3] Ingesting: {input_file}")
    meta = validate_and_classify(input_file)
    file_path = Path(meta["path"])
    media_type = meta["media_type"]
    print(f"      Detected type: {media_type} ({meta['extension']}, {meta['size_bytes']} bytes)")

    if media_type == "audio":
        result = run_audio_pipeline(file_path, do_preprocess)
    elif media_type == "image":
        result = run_image_pipeline(file_path, do_preprocess)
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
        description="Unified Nebula Pipeline: Ingest -> Preprocess -> Extract (Audio & Receipt Images)"
    )
    parser.add_argument(
        "--input",
        required=True,
        help="Path to the input file (.wav for audio, .jpg/.jpeg/.png for receipts)",
    )
    parser.add_argument(
        "--preprocess",
        type=str_to_bool,
        default=True,
        help="Whether to run preprocessing before extraction (true/false)",
    )
    args = parser.parse_args()
    try:
        run_pipeline(args.input, args.preprocess)
    except IngestionError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()