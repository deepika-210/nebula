import json
import re
from pathlib import Path
from jiwer import wer

# Import your existing transcribe function from src/extract_audio.py
from extract_audio import transcribe_audio


def normalize(text: str) -> str:
    """Lowercase and remove punctuation so formatting differences don't inflate WER."""
    text = text.lower()
    text = re.sub(r"[^\w\s]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def main():
    ground_truth_path = Path("data/audio/ground_truth.json")
    processed_dir = Path("data/processed/audio")
    results_dir = Path("results")
    results_dir.mkdir(exist_ok=True)

    with open(ground_truth_path, "r", encoding="utf-8") as f:
        ground_truth = json.load(f)

    clean_files = sorted(processed_dir.glob("*_clean.wav"))
    if not clean_files:
        print(f"No *_clean.wav files found in {processed_dir}.")
        return

    references = []
    hypotheses = []
    details = []

    for file_path in clean_files:
        # Map e.g. s2_bwam8s_clean.wav -> s2_bwam8s.wav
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
            "ground_truth": ref_norm,
            "prediction": hyp_norm,
            "wer": round(clip_wer, 4),
        })

        print(f"\n[{file_path.name}] WER: {clip_wer:.2%}")
        print(f"  REF: {ref_norm}")
        print(f"  HYP: {hyp_norm}")

    if references:
        overall_wer = wer(references, hypotheses)
        print(f"\n=============================")
        print(f"Overall WER ({len(references)} clips): {overall_wer:.2%}")
        print(f"=============================")

        output_path = results_dir / "baseline_wer.json"
        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(
                {"overall_wer": round(overall_wer, 4), "clips": details},
                f,
                indent=2,
            )
        print(f"Saved results to {output_path}")


if __name__ == "__main__":
    main()
