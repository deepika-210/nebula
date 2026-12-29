from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from jiwer import wer

try:
    from extract_audio import transcribe_audio
    from image_utils import AUDIO_EXTENSIONS
except ImportError:
    from src.extract_audio import transcribe_audio
    from src.image_utils import AUDIO_EXTENSIONS

_DIGIT_TO_WORD = {
    "0": "zero",
    "1": "one",
    "2": "two",
    "3": "three",
    "4": "four",
    "5": "five",
    "6": "six",
    "7": "seven",
    "8": "eight",
    "9": "nine",
}


def normalize(text: str) -> str:
    """Strict normalization: lowercase, strip punctuation, collapse whitespace."""
    text = text.lower()
    text = re.sub(r"[^\w\s]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def normalize_spoken_digits(text: str) -> str:
    """Extended normalization: also splits letter+digit tokens ('m8' -> 'm eight')
    and maps single digits ('3' -> 'three') so WER measures speech accuracy rather
    than formatting mismatch between Whisper digits and spelled-out references.
    """
    base = normalize(text)
    if not base:
        return base
    # Separate letters attached directly to digits, e.g. 'g1' -> 'g 1'
    split_alnum = re.sub(r"([a-z])(\d)", r"\1 \2", base)
    split_alnum = re.sub(r"(\d)([a-z])", r"\1 \2", split_alnum)
    tokens = [_DIGIT_TO_WORD.get(tok, tok) for tok in split_alnum.split()]
    return " ".join(tokens)


def _build_stem_lookup(ground_truth: dict[str, str]) -> dict[str, str]:
    """Map filename stems to original ground_truth keys (supports .wav, .mp3, .m4a)."""
    return {Path(key).stem: key for key in ground_truth}


def evaluate_directory(
    mode: str,
    audio_dir: Path,
    ground_truth_path: Path = Path("data/audio/ground_truth.json"),
    output_path: Path | None = None,
    quiet: bool = False,
) -> dict:
    with open(ground_truth_path, "r", encoding="utf-8") as f:
        ground_truth: dict[str, str] = json.load(f)

    stem_to_key = _build_stem_lookup(ground_truth)

    if mode == "raw":
        audio_files = sorted(
            p for p in audio_dir.iterdir()
            if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS
        )
    else:
        audio_files = sorted(audio_dir.glob("*_clean.wav"))

    if not audio_files:
        if not quiet:
            print(f"No audio files found in {audio_dir}.")
        return {"mode": mode, "num_clips": 0, "overall_wer": None, "overall_normalized_wer": None, "clips": []}

    refs_strict: list[str] = []
    hyps_strict: list[str] = []
    refs_norm: list[str] = []
    hyps_norm: list[str] = []
    details: list[dict] = []

    for file_path in audio_files:
        if mode == "raw":
            gt_key = file_path.name if file_path.name in ground_truth else stem_to_key.get(file_path.stem)
        else:
            raw_stem = file_path.name.removesuffix("_clean.wav")
            gt_key = stem_to_key.get(raw_stem)

        if not gt_key or gt_key not in ground_truth:
            if not quiet:
                print(f"Skipping {file_path.name} (not found in ground_truth.json)")
            continue

        result = transcribe_audio(file_path)
        ref_s = normalize(ground_truth[gt_key])
        hyp_s = normalize(result.text)
        clip_wer_s = wer(ref_s, hyp_s)

        ref_n = normalize_spoken_digits(ground_truth[gt_key])
        hyp_n = normalize_spoken_digits(result.text)
        clip_wer_n = wer(ref_n, hyp_n)

        refs_strict.append(ref_s)
        hyps_strict.append(hyp_s)
        refs_norm.append(ref_n)
        hyps_norm.append(hyp_n)

        details.append(
            {
                "file": file_path.name,
                "reference_file": gt_key,
                "reference": ref_s,
                "hypothesis": hyp_s,
                "wer": round(clip_wer_s, 4),
                "normalized_wer": round(clip_wer_n, 4),
                "confidence": round(result.confidence, 4),
                "avg_logprob": result.avg_logprob,
                "mean_word_probability": result.mean_word_probability,
                "no_speech_prob": result.no_speech_prob,
            }
        )

        if not quiet:
            print(
                f"[{file_path.name}] strict WER: {clip_wer_s * 100:.2f}% | "
                f"norm WER: {clip_wer_n * 100:.2f}% | conf: {result.confidence * 100:.1f}%"
            )
            print(f"  REF: {ref_s}")
            print(f"  HYP: {hyp_s}\n")

    if not refs_strict:
        if not quiet:
            print("No matching clips found to evaluate.")
        return {"mode": mode, "num_clips": 0, "overall_wer": None, "overall_normalized_wer": None, "clips": []}

    overall_strict = wer(refs_strict, hyps_strict)
    overall_norm = wer(refs_norm, hyps_norm)
    avg_conf = sum(d["confidence"] for d in details) / len(details)

    summary = {
        "mode": mode,
        "num_clips": len(details),
        "overall_wer": round(overall_strict, 4),
        "overall_normalized_wer": round(overall_norm, 4),
        "avg_confidence": round(avg_conf, 4),
        "clips": details,
    }

    if not quiet:
        print("========================================")
        print(
            f"Overall WER ({len(details)} clips) [{mode}]: "
            f"strict={overall_strict * 100:.2f}% | "
            f"digit-normalized={overall_norm * 100:.2f}% | "
            f"avg conf={avg_conf * 100:.1f}%"
        )
        print("========================================")

    if output_path is not None:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(summary, f, indent=2)
        if not quiet:
            print(f"Saved results to {output_path}")

    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Evaluate WER on raw or cleaned audio (.wav, .mp3, .m4a)."
    )
    parser.add_argument(
        "--mode",
        choices=["raw", "clean"],
        default="clean",
        help="Choose 'raw' (data/audio/raw) or 'clean' (data/processed/audio).",
    )
    parser.add_argument(
        "--audio-dir",
        type=Path,
        default=None,
        help="Optional override directory containing audio files.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Optional override JSON output path.",
    )
    args = parser.parse_args()

    audio_dir = args.audio_dir or (
        Path("data/audio/raw") if args.mode == "raw" else Path("data/processed/audio")
    )
    output_path = args.output or (
        Path("results/baseline_wer.json") if args.mode == "raw" else Path("results/day5_wer.json")
    )
    evaluate_directory(mode=args.mode, audio_dir=audio_dir, output_path=output_path)


if __name__ == "__main__":
    main()
