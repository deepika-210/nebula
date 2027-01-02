from __future__ import annotations

import math
from typing import Any, Optional

import librosa
import numpy as np

MIN_SEGMENT_SECONDS = 0.30
MFCC_COSINE_THRESHOLD = 0.22
PITCH_SEMITONE_THRESHOLD = 4.5
PITCH_STRONG_SEMITONE_THRESHOLD = 7.0
PITCH_COMBO_MFCC_THRESHOLD = 0.04
MAX_ESTIMATED_SPEAKERS = 6


def _estimate_pitch_hz(segment: np.ndarray, sr: int) -> Optional[float]:
    """Lightweight autocorrelation pitch estimator (65-350 Hz) using median over voiced windows."""
    y = np.asarray(segment, dtype=np.float32)
    win_len = int(sr * 0.25)
    if y.size < int(sr * 0.08):
        return None
    if float(np.sqrt(np.mean(np.square(y)))) < 1e-4:
        return None

    min_lag = max(1, int(sr / 350.0))
    max_lag = int(sr / 65.0)
    if win_len < max_lag + 2:
        win_len = y.size

    hop = max(win_len // 2, int(sr * 0.12))
    starts = list(range(0, max(1, y.size - win_len + 1), hop))[:12]
    estimates: list[float] = []

    for start in starts:
        chunk = y[start : start + win_len]
        if chunk.size <= max_lag + 1:
            continue
        if float(np.sqrt(np.mean(np.square(chunk)))) < 5e-4:
            continue
        chunk = chunk - float(np.mean(chunk))
        corr = np.correlate(chunk, chunk, mode="full")
        corr = corr[corr.size // 2 :]
        if corr[0] <= 1e-9:
            continue
        corr = corr / corr[0]
        hi = min(corr.size - 1, max_lag)
        if hi <= min_lag:
            continue
        window = corr[min_lag:hi]
        peak_idx = int(np.argmax(window))
        if float(window[peak_idx]) >= 0.35:
            estimates.append(float(sr / (min_lag + peak_idx)))

    if not estimates:
        return None
    return round(float(np.median(estimates)), 1)


def _extract_voiceprint(segment: np.ndarray, sr: int) -> Optional[dict[str, Any]]:
    """Extract volume-invariant acoustic features (MFCC c1-c12 + spectral centroid + pitch)."""
    y = np.asarray(segment, dtype=np.float32)
    if y.size < int(sr * MIN_SEGMENT_SECONDS):
        return None
    rms = float(np.sqrt(np.mean(np.square(y))))
    if rms < 1e-4:
        return None

    # Normalize amplitude so volume differences alone don't split one speaker into two
    peak = float(np.max(np.abs(y)))
    if peak > 1e-6:
        y = y / peak

    n_fft = min(512, max(64, 2 ** int(math.floor(math.log2(max(64, y.size))))))
    hop = max(32, n_fft // 4)

    mfccs = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=13, n_fft=n_fft, hop_length=hop)
    # Drop c0 (overall energy) for volume invariance
    timbre = np.mean(mfccs[1:13], axis=1).astype(np.float32)
    norm = float(np.linalg.norm(timbre))
    if norm <= 1e-8:
        return None
    timbre_unit = timbre / norm

    centroid = float(np.median(librosa.feature.spectral_centroid(y=y, sr=sr, n_fft=n_fft, hop_length=hop)))
    centroid_norm = centroid / max(1.0, sr / 2.0)
    pitch_hz = _estimate_pitch_hz(y, sr)

    return {
        "timbre": timbre_unit,
        "centroid_norm": centroid_norm,
        "pitch_hz": pitch_hz,
    }


def _cosine_distance(a: np.ndarray, b: np.ndarray) -> float:
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    if denom <= 1e-12:
        return 1.0
    sim = float(np.clip(np.dot(a, b) / denom, -1.0, 1.0))
    return float(1.0 - sim)


def _pitch_semitones(p_a: Optional[float], p_b: Optional[float]) -> Optional[float]:
    if not p_a or not p_b or p_a <= 0 or p_b <= 0:
        return None
    return abs(12.0 * math.log2(p_a / p_b))


def _is_different_speaker(
    fp: dict[str, Any],
    cluster: dict[str, Any],
) -> tuple[bool, float, Optional[float]]:
    cos_dist = _cosine_distance(fp["timbre"], cluster["timbre"])
    semi = _pitch_semitones(fp["pitch_hz"], cluster["pitch_hz"])
    centroid_diff = abs(fp["centroid_norm"] - cluster["centroid_norm"])

    # Strong timbre difference, strong pitch jump (>7 semitones),
    # OR moderate pitch jump paired with modest timbre/centroid shift
    if cos_dist >= MFCC_COSINE_THRESHOLD:
        return True, cos_dist, semi
    if semi is not None and semi >= PITCH_STRONG_SEMITONE_THRESHOLD:
        return True, cos_dist, semi
    if semi is not None and semi >= PITCH_SEMITONE_THRESHOLD and (
        cos_dist >= PITCH_COMBO_MFCC_THRESHOLD or centroid_diff >= 0.06
    ):
        return True, cos_dist, semi
    if centroid_diff >= 0.16 and cos_dist >= 0.12:
        return True, cos_dist, semi
    return False, cos_dist, semi


def _auto_speech_windows(audio: np.ndarray, sr: int) -> list[dict[str, Any]]:
    """Split waveform into non-silent speech regions when Whisper segments are absent."""
    intervals = librosa.effects.split(audio, top_db=25)
    windows: list[dict[str, Any]] = []
    for start_i, end_i in intervals:
        dur = (end_i - start_i) / float(sr)
        if dur >= MIN_SEGMENT_SECONDS:
            windows.append(
                {
                    "start": round(float(start_i / sr), 3),
                    "end": round(float(end_i / sr), 3),
                    "text": "",
                    "confidence": None,
                }
            )
    return windows


def detect_multiple_speakers(
    audio: np.ndarray,
    sr: int,
    segments: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Estimate speaker count and label speaker turns offline using acoustic clustering.

    Uses volume-invariant MFCCs (c1-c12), spectral centroid, and pitch estimates.
    Requires no Hugging Face token, cloud API, or heavyweight PyTorch diarization model.
    """
    y = np.asarray(audio, dtype=np.float32).flatten()
    base_report = {
        "method": "acoustic_clustering (MFCC c1-c12 + spectral centroid + pitch estimate)",
        "note": (
            "Lightweight offline speaker-change estimate (not biometric diarization). "
            "Very similar voices may merge; heavy noise/echo can increase false splits."
        ),
        "multiple_speakers_detected": False,
        "estimated_speakers_count": 0,
        "speaker_changes": 0,
        "speaker_overlap_risk": "low",
        "labeled_segments": [],
    }
    if y.size == 0 or sr <= 0 or float(np.sqrt(np.mean(np.square(y)))) < 1e-4:
        return base_report

    work_segments = list(segments) if segments else _auto_speech_windows(y, sr)
    if not work_segments:
        return base_report

    clusters: list[dict[str, Any]] = []
    labeled: list[dict[str, Any]] = []
    speaker_changes = 0
    rapid_switches = 0
    prev_speaker: Optional[str] = None
    prev_end: Optional[float] = None
    prev_fp: Optional[dict[str, Any]] = None

    for seg in work_segments:
        start_s = max(0.0, float(seg.get("start", 0.0)))
        end_s = min(y.size / float(sr), float(seg.get("end", start_s)))
        start_i = int(round(start_s * sr))
        end_i = int(round(end_s * sr))
        chunk = y[start_i:end_i]
        fp = _extract_voiceprint(chunk, sr)

        if fp is None:
            speaker = prev_speaker or "Speaker 1"
            labeled.append(
                {
                    "start": round(start_s, 3),
                    "end": round(end_s, 3),
                    "speaker": speaker,
                    "text": seg.get("text", ""),
                    "confidence": seg.get("confidence"),
                    "pitch_hz": None,
                    "distance_to_prev": None,
                }
            )
            prev_end = end_s
            prev_speaker = speaker
            continue

        dist_to_prev = _cosine_distance(fp["timbre"], prev_fp["timbre"]) if prev_fp else 0.0

        if not clusters:
            clusters.append(
                {
                    "label": "Speaker 1",
                    "timbre": fp["timbre"].copy(),
                    "centroid_norm": fp["centroid_norm"],
                    "pitch_hz": fp["pitch_hz"],
                    "count": 1,
                }
            )
            assigned = "Speaker 1"
        else:
            best_idx = 0
            best_dist = float("inf")
            best_is_diff = True
            for idx, cl in enumerate(clusters):
                is_diff, c_dist, _ = _is_different_speaker(fp, cl)
                if c_dist < best_dist:
                    best_dist = c_dist
                    best_idx = idx
                    best_is_diff = is_diff

            if best_is_diff and len(clusters) < MAX_ESTIMATED_SPEAKERS:
                assigned = f"Speaker {len(clusters) + 1}"
                clusters.append(
                    {
                        "label": assigned,
                        "timbre": fp["timbre"].copy(),
                        "centroid_norm": fp["centroid_norm"],
                        "pitch_hz": fp["pitch_hz"],
                        "count": 1,
                    }
                )
            else:
                cl = clusters[best_idx]
                n = cl["count"]
                new_t = (cl["timbre"] * n + fp["timbre"]) / (n + 1)
                t_norm = float(np.linalg.norm(new_t))
                cl["timbre"] = new_t / t_norm if t_norm > 1e-8 else cl["timbre"]
                cl["centroid_norm"] = (cl["centroid_norm"] * n + fp["centroid_norm"]) / (n + 1)
                if fp["pitch_hz"] is not None:
                    cl["pitch_hz"] = (
                        fp["pitch_hz"]
                        if cl["pitch_hz"] is None
                        else (cl["pitch_hz"] * n + fp["pitch_hz"]) / (n + 1)
                    )
                cl["count"] = n + 1
                assigned = cl["label"]

        if prev_speaker is not None and assigned != prev_speaker:
            speaker_changes += 1
            if prev_end is not None and (start_s - prev_end) < 0.20:
                rapid_switches += 1

        labeled.append(
            {
                "start": round(start_s, 3),
                "end": round(end_s, 3),
                "speaker": assigned,
                "text": seg.get("text", ""),
                "confidence": seg.get("confidence"),
                "pitch_hz": fp["pitch_hz"],
                "distance_to_prev": round(dist_to_prev, 4),
            }
        )
        prev_speaker = assigned
        prev_end = end_s
        prev_fp = fp

    count = len(clusters) if clusters else (1 if labeled else 0)
    if rapid_switches >= 2:
        overlap_risk = "high"
    elif rapid_switches == 1 or speaker_changes >= 3:
        overlap_risk = "medium"
    else:
        overlap_risk = "low"

    return {
        **base_report,
        "multiple_speakers_detected": count >= 2,
        "estimated_speakers_count": count,
        "speaker_changes": speaker_changes,
        "speaker_overlap_risk": overlap_risk,
        "labeled_segments": labeled,
    }
