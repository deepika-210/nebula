import argparse
from pathlib import Path

from preprocess_audio import preprocess_audio
from extract_audio import transcribe_audio


def str_to_bool(value: str) -> bool:
    v = value.strip().lower()
    if v in ("true", "1", "yes", "y"):
        return True
    if v in ("false", "0", "no", "n"):
        return False
    raise argparse.ArgumentTypeError(f"Expected 'true' or 'false', got '{value}'")


def run_pipeline(input_file: str, do_preprocess: bool):
    file_path = Path(input_file)

    # 1. INGEST
    print(f"[1/3] Ingesting: {file_path}")
    if not file_path.exists():
        raise FileNotFoundError(f"Input file not found: {file_path}")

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

    print("\n--- Pipeline Result ---")
    print(f"File:       {result.file}")
    print(f"Language:   {result.language}")
    if hasattr(result, "confidence"):
        print(f"Confidence: {result.confidence:.4f}")
    print(f"Transcript: {result.text}")
    return result


def main():
    parser = argparse.ArgumentParser(
        description="Unified Nebula Audio Pipeline: Ingest -> Preprocess -> Extract"
    )
    parser.add_argument(
        "--input",
        required=True,
        help="Path to the input audio file (e.g. data/audio/raw/s6_sgwv7n.wav)",
    )
    parser.add_argument(
        "--preprocess",
        type=str_to_bool,
        default=True,
        help="Whether to run audio preprocessing before extraction (true/false)",
    )
    args = parser.parse_args()
    run_pipeline(args.input, args.preprocess)


if __name__ == "__main__":
    main()
