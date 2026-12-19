import json
import sys
from pathlib import Path
from typing import Any

from jiwer import wer


def load_json(path: str | Path) -> Any:
    file_path = Path(path)
    if not file_path.exists():
        raise FileNotFoundError(f"JSON file not found: {file_path}")
    with file_path.open("r", encoding="utf-8") as f:
        return json.load(f)


def normalize_number(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return round(float(value), 2)
    cleaned = str(value).replace(",", "").replace("$", "").replace("₹", "").strip()
    if not cleaned:
        return None
    try:
        return round(float(cleaned), 2)
    except ValueError:
        return None


def evaluate_receipts(
    pred_data: dict[str, dict[str, Any]],
    gt_data: dict[str, dict[str, Any]],
    fields: tuple[str, ...] = ("subtotal", "tax", "total"),
) -> dict[str, Any]:
    total_fields = 0
    matched_fields = 0
    per_field = {field: {"matched": 0, "total": 0} for field in fields}
    details = []

    for filename, gt_record in gt_data.items():
        pred_record = pred_data.get(filename, {})
        file_result = {"file": filename, "fields": {}}

        for field in fields:
            gt_val = normalize_number(gt_record.get(field))
            pred_val = normalize_number(pred_record.get(field))
            is_match = gt_val == pred_val

            total_fields += 1
            per_field[field]["total"] += 1
            if is_match:
                matched_fields += 1
                per_field[field]["matched"] += 1

            file_result["fields"][field] = {
                "ground_truth": gt_val,
                "predicted": pred_val,
                "exact_match": is_match,
            }

        details.append(file_result)

    overall_accuracy = (
        round((matched_fields / total_fields) * 100, 2) if total_fields else 0.0
    )
    field_accuracy = {
        field: round((stats["matched"] / stats["total"]) * 100, 2)
        if stats["total"]
        else 0.0
        for field, stats in per_field.items()
    }

    return {
        "overall_exact_match_pct": overall_accuracy,
        "field_exact_match_pct": field_accuracy,
        "matched_fields": matched_fields,
        "total_fields": total_fields,
        "details": details,
    }


def evaluate_audio(
    pred_data: dict[str, str],
    gt_data: dict[str, str],
) -> dict[str, Any]:
    references = []
    hypotheses = []
    details = []

    for filename, gt_text in gt_data.items():
        pred_text = pred_data.get(filename, "")
        ref = str(gt_text).strip().lower()
        hyp = str(pred_text).strip().lower()

        if not ref:
            continue

        sample_wer = round(wer(ref, hyp), 4)
        references.append(ref)
        hypotheses.append(hyp)
        details.append(
            {
                "file": filename,
                "ground_truth": ref,
                "predicted": hyp,
                "wer": sample_wer,
            }
        )

    corpus_wer = round(wer(references, hypotheses), 4) if references else 0.0

    return {
        "corpus_wer": corpus_wer,
        "num_samples": len(references),
        "details": details,
    }


def main() -> None:
    if len(sys.argv) < 4:
        print(
            "Usage:\n"
            "  python evaluate.py receipt <pred_json> <ground_truth_json>\n"
            "  python evaluate.py audio <pred_json> <ground_truth_json>"
        )
        sys.exit(1)

    mode = sys.argv[1].lower()
    pred_path = sys.argv[2]
    gt_path = sys.argv[3]

    pred_data = load_json(pred_path)
    gt_data = load_json(gt_path)

    if mode == "receipt":
        report = evaluate_receipts(pred_data, gt_data)
    elif mode == "audio":
        report = evaluate_audio(pred_data, gt_data)
    else:
        raise ValueError("Mode must be 'receipt' or 'audio'.")

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()