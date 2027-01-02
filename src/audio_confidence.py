from __future__ import annotations

import re
from typing import Any, Optional

WEIGHTS = {
    "speech_prob": 0.40,
    "format_match": 0.25,
    "input_quality": 0.20,
    "pass_agreement": 0.15,
}
FORMULA_TEXT = (
    "0.40 * speech_prob + 0.25 * format_match + "
    "0.20 * input_quality + 0.15 * pass_agreement"
)
UNCERTAIN_THRESHOLD = 0.70

_EMAIL_RE = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$", re.I)
_ORDER_ID_RE = re.compile(r"^[A-Z0-9][A-Z0-9-]{2,20}$")
_DATE_SHAPE_RE = re.compile(
    r"^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})$"
)


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def score_input_quality(audio_quality: Optional[dict[str, Any]]) -> dict[str, Any]:
    """Convert measured audio quality metrics into an explainable 0.0-1.0 score."""
    if not audio_quality:
        return {"score": 0.5, "notes": ["No audio quality metrics provided"]}

    if audio_quality.get("is_silent"):
        return {"score": 0.0, "notes": ["Audio is effectively silent"]}

    snr_db = float(audio_quality.get("estimated_snr_db", 0.0))
    clipping_ratio = float(audio_quality.get("clipping_ratio", 0.0))
    silence_ratio = float(audio_quality.get("silence_ratio", 0.0))
    has_echo = bool(audio_quality.get("has_echo", False))
    echo_score = float(audio_quality.get("echo_score", 0.0))
    dbfs = float(audio_quality.get("dbfs", -20.0))
    duration = float(audio_quality.get("duration_seconds", 1.0))

    # Map estimated SNR cleanly: 0 dB -> 0.2, 20 dB+ -> 1.0
    snr_score = _clamp01(0.2 + 0.8 * (snr_db / 20.0))
    clip_penalty = min(0.45, clipping_ratio * 10.0)
    # Only penalize excessive dead air above 70%
    silence_penalty = max(0.0, (silence_ratio - 0.70) * 0.8)
    echo_penalty = min(0.25, echo_score * 0.30) if has_echo else 0.0
    quiet_penalty = min(0.20, max(0.0, (-32.0 - dbfs) * 0.01)) if dbfs < -32.0 else 0.0
    short_penalty = 0.25 if 0.0 < duration < 0.25 else 0.0

    score = _clamp01(
        snr_score - clip_penalty - silence_penalty - echo_penalty - quiet_penalty - short_penalty
    )
    notes: list[str] = []
    if snr_db < 8.0:
        notes.append(f"Low estimated SNR ({snr_db:.1f} dB)")
    if clipping_ratio >= 0.005:
        notes.append(f"Clipping detected ({clipping_ratio * 100:.1f}% samples)")
    if has_echo:
        delay = audio_quality.get("echo_delay_ms")
        delay_txt = f" (~{delay:.0f} ms)" if delay else ""
        notes.append(f"Echo/reverb detected (score={echo_score:.2f}{delay_txt})")
    if dbfs < -32.0:
        notes.append(f"Very quiet recording ({dbfs:.1f} dBFS)")
    elif dbfs > -8.0:
        notes.append(f"Very loud recording ({dbfs:.1f} dBFS)")
    if silence_ratio >= 0.70:
        notes.append(f"High silence ratio ({silence_ratio * 100:.0f}%)")
    if 0.0 < duration < 0.25:
        notes.append(f"Ultra-short clip ({duration:.2f}s)")
    if not notes:
        notes.append(f"Healthy signal quality (SNR ~{snr_db:.1f} dB)")

    return {"score": round(score, 4), "notes": notes}


def _score_field_format(field_name: str, value: Any) -> float:
    """Regex/type format score (0.0-1.0) independent of semantic correctness."""
    if value is None:
        return 0.0
    if field_name in ("subtotal", "tax", "total"):
        return 1.0 if isinstance(value, (int, float)) else 0.3
    text = str(value).strip()
    if not text:
        return 0.0
    if field_name == "email":
        return 1.0 if _EMAIL_RE.match(text) else 0.2
    if field_name == "phone":
        digits = re.sub(r"\D", "", text)
        return 1.0 if 10 <= len(digits) <= 13 else 0.3
    if field_name == "order_id":
        return 1.0 if _ORDER_ID_RE.match(text.upper()) else 0.4
    if field_name in ("transaction_date", "due_date"):
        return 1.0 if _DATE_SHAPE_RE.match(text) else 0.3
    return 0.9 if len(text) >= 2 else 0.4


def _lookup_field_word_prob(
    value: Any,
    segments: list[dict[str, Any]],
    fallback_prob: float,
) -> float:
    """Find Whisper word probabilities corresponding to tokens in an extracted field."""
    if value is None or not segments:
        return _clamp01(fallback_prob)
    tokens = [t for t in re.findall(r"[a-z0-9]+", str(value).lower()) if t]
    if not tokens:
        return _clamp01(fallback_prob)

    matched_probs: list[float] = []
    for seg in segments:
        for w in seg.get("words") or []:
            w_norm = re.sub(r"[^a-z0-9]+", "", str(w.get("word", "")).lower())
            if w_norm and w_norm in tokens:
                matched_probs.append(_clamp01(float(w.get("probability", fallback_prob))))

    if not matched_probs:
        return _clamp01(fallback_prob)
    # Use mean blended slightly with min so one very blurry word lowers the field score
    return _clamp01(0.7 * (sum(matched_probs) / len(matched_probs)) + 0.3 * min(matched_probs))


def compute_audio_confidence(
    speech_confidence: float,
    audio_quality: Optional[dict[str, Any]] = None,
    fields: Optional[dict[str, Any]] = None,
    segments: Optional[list[dict[str, Any]]] = None,
    pass_agreement: float = 1.0,
    field_agreements: Optional[dict[str, float]] = None,
    speakers_info: Optional[dict[str, Any]] = None,
    is_empty: bool = False,
) -> dict[str, Any]:
    """Compute documented overall and per-field confidence scores.

    Important: confidence reflects extraction reliability signals ONLY — it is
    strictly independent of validation.status (a clear clip with wrong math
    still receives high confidence while validation fails).
    """
    fields = fields or {}
    segments = segments or []
    field_agreements = field_agreements or {}

    if is_empty:
        return {
            "score": 0.0,
            "score_pct": 0.0,
            "formula": FORMULA_TEXT,
            "weights": dict(WEIGHTS),
            "signals": {
                "speech_prob": 0.0,
                "format_match": 0.0,
                "input_quality": 0.0,
                "pass_agreement": 0.0,
            },
            "quality_notes": ["No speech detected in audio"],
            "per_field": {k: None for k in fields},
            "uncertain_fields": [],
        }

    speech_sig = _clamp01(speech_confidence)
    quality_info = score_input_quality(audio_quality)
    quality_sig = _clamp01(quality_info["score"])
    agreement_sig = _clamp01(pass_agreement)

    quality_notes = list(quality_info["notes"])
    if speakers_info and speakers_info.get("multiple_speakers_detected"):
        risk = speakers_info.get("speaker_overlap_risk", "low")
        cnt = speakers_info.get("estimated_speakers_count", 2)
        quality_notes.append(f"Multiple speakers estimated (~{cnt}, overlap risk: {risk})")
        if risk == "high":
            speech_sig = _clamp01(speech_sig * 0.85)
        elif risk == "medium":
            speech_sig = _clamp01(speech_sig * 0.93)

    populated = [(k, v) for k, v in fields.items() if v is not None]
    if populated:
        format_sig = sum(_score_field_format(k, v) for k, v in populated) / len(populated)
    else:
        # Plain speech clips (e.g. CHiME-1 commands) with no structured entities still
        # get a neutral transcript format score rather than being artificially zeroed.
        format_sig = 0.85

    overall = _clamp01(
        WEIGHTS["speech_prob"] * speech_sig
        + WEIGHTS["format_match"] * format_sig
        + WEIGHTS["input_quality"] * quality_sig
        + WEIGHTS["pass_agreement"] * agreement_sig
    )

    per_field: dict[str, Optional[float]] = {}
    uncertain_fields: list[str] = []
    for k, v in fields.items():
        if v is None:
            per_field[k] = None
            continue
        f_speech = _lookup_field_word_prob(v, segments, speech_sig)
        f_fmt = _score_field_format(k, v)
        f_agree = _clamp01(field_agreements.get(k, agreement_sig))
        f_score = _clamp01(
            WEIGHTS["speech_prob"] * f_speech
            + WEIGHTS["format_match"] * f_fmt
            + WEIGHTS["input_quality"] * quality_sig
            + WEIGHTS["pass_agreement"] * f_agree
        )
        per_field[k] = round(f_score, 4)
        if f_score < UNCERTAIN_THRESHOLD:
            uncertain_fields.append(k)

    return {
        "score": round(overall, 4),
        "score_pct": round(overall * 100.0, 1),
        "formula": FORMULA_TEXT,
        "weights": dict(WEIGHTS),
        "signals": {
            "speech_prob": round(speech_sig, 4),
            "format_match": round(format_sig, 4),
            "input_quality": round(quality_sig, 4),
            "pass_agreement": round(agreement_sig, 4),
        },
        "quality_notes": quality_notes,
        "per_field": per_field,
        "uncertain_fields": uncertain_fields,
    }
