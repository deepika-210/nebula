from __future__ import annotations
from src.schemas import ExtractionResult

import re
import argparse
import json
import sys
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parent / "src"
sys.path.insert(0, str(SRC_DIR))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Benchmark receipt extraction")
    parser.add_argument("--track", choices=("image", "audio"), default="image")
    parser.add_argument("--ground-truth", default="data/receipts/ground_truth.json")
    parser.add_argument("--raw-dir", default="data/receipts/raw")
    parser.add_argument("--processed-dir", default="data/processed/images")
    parser.add_argument("--limit", type=int)
    return parser.parse_args()



def numeric(value):

    if value is None:
        return None

    if isinstance(value, (list, tuple)):

        values = [
            numeric(item)
            for item in value
        ]

        values = [
            item
            for item in values
            if item is not None
        ]

        if not values:
            return None

        # Duplicate annotations represent the same field.
        return values[0]

    if isinstance(value, (int, float)):
        return float(value)

    text = str(value).strip()

    # Indonesian thousands separators
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", text):
        text = text.replace(".", "")

    elif re.fullmatch(r"\d{1,3}(?:,\d{3})+", text):
        text = text.replace(",", "")

    else:
        text = text.replace(",", "")

    try:
        return float(text)

    except ValueError:
        return None



def accuracy(predictions: dict, ground_truth: dict) -> tuple[float, int, int]:
    correct = 0
    comparable = 0
    fields = ("subtotal", "tax", "total")
    for filename, expected in ground_truth.items():
        if filename not in predictions:
            continue
        predicted = predictions[filename]
        for field in fields:
            expected_value = expected.get(field)
            if expected_value is None:
                continue
            comparable += 1
            expected_number = numeric(expected_value)
            predicted_number = numeric(predicted.get(field))
            if expected_number is not None and predicted_number is not None:
                if abs(expected_number - predicted_number) <= max(0.01, abs(expected_number) * 0.001):
                    correct += 1
    return ((correct / comparable * 100.0) if comparable else 0.0, correct, comparable)


def main() -> int:
    args = parse_args()
    if args.track != "image":
        raise SystemExit("Only image benchmark track is implemented")

    from extract_image import extract_image

    root = Path(__file__).resolve().parent
    ground_truth_path = root / args.ground_truth
    raw_dir = root / args.raw_dir
    processed_dir = root / args.processed_dir
    with ground_truth_path.open(encoding="utf-8") as handle:
        all_ground_truth = json.load(handle)

    raw_files = sorted(raw_dir.glob("*"))
    raw_files = [path for path in raw_files if path.suffix.lower() in {".jpg", ".jpeg", ".png"}]
    if args.limit:
        raw_files = raw_files[: args.limit]

    ground_truth = {
        path.name: all_ground_truth[path.name]
        for path in raw_files
        if path.name in all_ground_truth
    }

    def run(directory: Path) -> dict:
        predictions = {}
        for path in raw_files:
            candidate = directory / path.name
            if not candidate.is_file():
                continue
            try:
                result = extract_image(str(candidate))
                predictions[path.name] = {
                    "subtotal": result.subtotal,
                    "tax": result.tax,
                    "total": result.total,
                    "raw_text": result.raw_text,
                }
            except Exception as exc:
                print(f"ERROR {path.name}: {exc}")
                predictions[path.name] = {"subtotal": None, "tax": None, "total": None}
        return predictions

    raw_predictions = run(raw_dir)
    processed_predictions = run(processed_dir)
    raw_score, raw_correct, raw_comparable = accuracy(raw_predictions, ground_truth)
    processed_score, processed_correct, processed_comparable = accuracy(processed_predictions, ground_truth)

    print(f"Receipts evaluated: {len(raw_predictions)}")
    print(f"Raw Accuracy: {raw_score:.2f}% ({raw_correct}/{raw_comparable})")
    print(f"Preprocessed Accuracy: {processed_score:.2f}% ({processed_correct}/{processed_comparable})")

    failed = []
    for filename in ground_truth:
        raw = raw_predictions.get(filename)
        processed = processed_predictions.get(filename)
        if raw is None or processed is None:
            continue
        raw_score_ok, _, _ = accuracy({filename: raw}, {filename: ground_truth[filename]})
        processed_score_ok, _, _ = accuracy({filename: processed}, {filename: ground_truth[filename]})
        if raw_score_ok < 100 or processed_score_ok < 100:
            failed.append(filename)
    print("Failed/partial receipts:")
    print(", ".join(failed) if failed else "None")
    print("\n" + "=" * 60)
    print("DETAILED ERROR ANALYSIS")
    print("=" * 60)

    for filename in failed:
        expected = ground_truth[filename]
        raw = raw_predictions.get(filename, {})
        processed = processed_predictions.get(filename, {})

        print(f"\nReceipt: {filename}")

        for field in ("subtotal", "tax", "total"):
            gt = expected.get(field)

            if gt is None:
                continue

            raw_value = raw.get(field)
            processed_value = processed.get(field)

            if (
                numeric(raw_value) is None
                or abs(numeric(raw_value) - numeric(gt)) > max(0.01, abs(numeric(gt)) * 0.001)
                or numeric(processed_value) is None
                or abs(numeric(processed_value) - numeric(gt)) > max(0.01, abs(numeric(gt)) * 0.001)
            ):
                print(f"\n  Field: {field}")
                print(f"  Expected: {gt}")
                print(f"  Raw: {raw_value}")
                print(f"  Processed: {processed_value}")

        print("\n  RAW OCR TEXT:")
        print(raw.get("raw_text", "Not available"))

        print("\n  PROCESSED OCR TEXT:")
        print(processed.get("raw_text", "Not available"))

        print("-" * 60)
        
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
