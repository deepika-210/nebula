import argparse
import json
import re
from pathlib import Path

from jiwer import wer
from extract_audio import transcribe_audio


def normalize(text: str) -> str:
    """Lowercase, strip punctuation, and collapse extra whitespace."""
    text = text.lower()
    text = re.sub(r"[^\w\s]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def main():
    parser = argparse.ArgumentParser(
        description="Evaluate WER on raw or cleaned audio."
    )
    parser.add_argument(
        "--mode",
        choices=["raw", "clean"],
        default="clean",
        help="Choose 'raw' (data/audio/raw) or 'clean' (data/processed/audio).",
    )
    args = parser.parse_args()

    ground_truth_path = Path("data/audio/ground_truth.json")
    results_dir = Path("results")
    results_dir.mkdir(exist_ok=True)

    with open(ground_truth_path, "r", encoding="utf-8") as f:
        ground_truth = json.load(f)

    if args.mode == "raw":
        audio_dir = Path("data/audio/raw")
        audio_files = sorted(audio_dir.glob("*.wav"))
        output_path = results_dir / "baseline_wer.json"
    else:
        audio_dir = Path("data/processed/audio")
        audio_files = sorted(audio_dir.glob("*_clean.wav"))
        output_path = results_dir / "day5_wer.json"

    if not audio_files:
        print(f"No audio files found in {audio_dir}.")
        return

    references = []
    hypotheses = []
    details = []

    for file_path in audio_files:
        # Map cleaned filename back to raw key in ground_truth.json
        raw_name = file_path.name.replace("_clean.wav", ".wav")
        if raw_name not in ground_truth:
            print(f"Skipping {file_path.name} (not found in ground_truth.json)")
            continue

        result = transcribe_audio(file_path)
        ref_norm = normalize(ground_truth[raw_name])
        hyp_norm = normalize(result.text)
        clip_wer = wer(ref_norm, hyp_norm)

        references.append(ref_norm)
        hypotheses.append(hyp_norm)
        details.append({
            "file": file_path.name,
            "reference": ref_norm,
            "hypothesis": hyp_norm,
            "wer": round(clip_wer, 4),
        })

        print(f"[{file_path.name}] WER: {clip_wer * 100:.2f}%")
        print(f"  REF: {ref_norm}")
        print(f"  HYP: {hyp_norm}\n")

    if not references:
        print("No matching clips found to evaluate.")
        return

    overall_wer = wer(references, hypotheses)

    print("========================================")
    print(f"Overall WER ({len(references)} clips) [{args.mode}]: {overall_wer * 100:.2f}%")
    print("========================================")

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(
            {"mode": args.mode, "overall_wer": round(overall_wer, 4), "clips": details},
            f,
            indent=2,
        )

    print(f"Saved results to {output_path}")


if __name__ == "__main__":
    main()
