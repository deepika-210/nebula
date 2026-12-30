from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any, Optional

from faster_whisper import WhisperModel
from pydantic import BaseModel, Field

try:
    from preprocess_audio import isolate_vocals_from_music, load_audio_mono, measure_audio_quality
    from schemas import ExtractionResult
except ImportError:
    from src.preprocess_audio import isolate_vocals_from_music, load_audio_mono, measure_audio_quality
    from src.schemas import ExtractionResult

_MODEL_CACHE: dict[tuple[str, str, str], WhisperModel] = {}

LOW_WORD_PROB_THRESHOLD = 0.65

_MONTH_NAMES = (
    "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    "jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
)


class WordConfidence(BaseModel):
    word: str
    start: float
    end: float
    probability: float = Field(ge=0.0, le=1.0)


class TranscriptSegment(BaseModel):
    start: float
    end: float
    text: str
    avg_logprob: float
    logprob_confidence: float = Field(ge=0.0, le=1.0)
    no_speech_prob: float = Field(ge=0.0, le=1.0)
    mean_word_probability: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    min_word_probability: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    confidence: float = Field(ge=0.0, le=1.0)
    words: list[WordConfidence] = Field(default_factory=list)


class TranscriptResult(BaseModel):
    file: str
    language: str
    text: str
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    avg_logprob: Optional[float] = None
    logprob_confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    mean_word_probability: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    min_word_probability: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    no_speech_prob: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    segments: list[TranscriptSegment] = Field(default_factory=list)
    low_confidence_words: list[dict[str, Any]] = Field(default_factory=list)
    extracted_fields: dict[str, Any] = Field(default_factory=dict)
    missing_reasons: dict[str, str] = Field(default_factory=dict)
    audio_quality: dict[str, Any] = Field(default_factory=dict)
    extraction_notes: list[str] = Field(default_factory=list)


def _get_whisper_model(
    model_size: str = "base",
    device: str = "cpu",
    compute_type: str = "int8",
) -> WhisperModel:
    """Cache WhisperModel instances so batch runs and two-pass checks stay fast."""
    key = (model_size, device, compute_type)
    if key not in _MODEL_CACHE:
        _MODEL_CACHE[key] = WhisperModel(model_size, device=device, compute_type=compute_type)
    return _MODEL_CACHE[key]


def _is_non_speech_tag_only(text: str) -> bool:
    """Return True if text is empty or only music/noise tags like '[Music]' or '♪'."""
    cleaned = (text or "").strip()
    if not cleaned:
        return True
    stripped = re.sub(
        r"\[[^\]]*(?:music|noise|silence|applause|laughter|inaudible|instrumental|singing|beat)[^\]]*\]",
        " ",
        cleaned,
        flags=re.I,
    )
    stripped = re.sub(
        r"\([^)]*(?:music|noise|silence|applause|laughter|inaudible|instrumental|singing|beat)[^)]*\)",
        " ",
        stripped,
        flags=re.I,
    )
    stripped = re.sub(r"[♪♫🎵🎶]+", " ", stripped)
    stripped = re.sub(r"\s+", " ", stripped).strip()
    if not stripped:
        return True
    return bool(
        re.match(
            r"^(?:only\s+)?(?:background\s+)?(?:music|instrumental|silence|noise|no\s+speech(?:\s+detected)?)(?:\s+only)?\.?$",
            stripped,
            re.I,
        )
    )


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def _parse_money(raw: str) -> Optional[float]:
    cleaned = raw.replace(",", "").strip()
    try:
        value = float(cleaned)
    except ValueError:
        return None
    if not math.isfinite(value):
        return None
    return round(value, 2)


def extract_spoken_fields(transcript: str) -> tuple[dict[str, Any], dict[str, str], dict[str, str]]:
    """Conservatively extract structured fields from a transcript using regex.

    Never guesses or hallucinates absent values: missing fields stay None with a
    human-readable reason in missing_reasons.
    """
    text = (transcript or "").strip()
    fields: dict[str, Any] = {
        "merchant": None,
        "transaction_date": None,
        "due_date": None,
        "order_id": None,
        "subtotal": None,
        "tax": None,
        "total": None,
        "email": None,
        "phone": None,
    }
    evidence: dict[str, str] = {}
    missing_reasons: dict[str, str] = {}

    if not text:
        for key in fields:
            missing_reasons[key] = "No readable speech detected in audio"
        return fields, evidence, missing_reasons

    # Amounts (supports optional currency marker and negative sign so validation can flag it)
    money_pat = r"(?:rs\.?|inr|\$|usd|eur|€|₹)?\s*(-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|-?\d+(?:\.\d{1,2})?)"

    subtotal_m = re.search(rf"\bsub\s*-?\s*total\b(?:\s*(?:is|of|was|:))?\s*{money_pat}", text, re.I)
    if subtotal_m:
        fields["subtotal"] = _parse_money(subtotal_m.group(1))
        evidence["subtotal"] = subtotal_m.group(0).strip()

    tax_m = re.search(rf"\b(?:tax|gst|vat)\b(?:\s*(?:\([^)]*\)|is|of|was|:))?\s*{money_pat}", text, re.I)
    if tax_m:
        fields["tax"] = _parse_money(tax_m.group(1))
        evidence["tax"] = tax_m.group(0).strip()

    total_m = re.search(
        rf"\b(?:grand\s+total|total\s+due|total\s+amount|total)\b(?:\s*(?:is|of|was|:))?\s*{money_pat}",
        text,
        re.I,
    )
    if total_m:
        fields["total"] = _parse_money(total_m.group(1))
        evidence["total"] = total_m.group(0).strip()

    # Order / Invoice / Bill ID
    order_m = re.search(
        r"\b(?:order|invoice|bill|receipt)\s*(?:id|number|no\.?|#)\s*(?:is|:)?\s*#?\s*([a-z0-9][a-z0-9-]{2,20})\b",
        text,
        re.I,
    )
    if order_m:
        candidate = order_m.group(1).strip()
        if any(ch.isdigit() for ch in candidate):
            fields["order_id"] = candidate.upper()
            evidence["order_id"] = order_m.group(0).strip()

    # Dates (explicit ISO, numeric DMY/MDY, or Month DD YYYY)
    date_pat = rf"(\d{{4}}[-/]\d{{1,2}}[-/]\d{{1,2}}|\d{{1,2}}[-/]\d{{1,2}}[-/]\d{{2,4}}|(?:{_MONTH_NAMES})\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{4}})"
    due_m = re.search(rf"\bdue(?:\s+date)?(?:\s+(?:is|on|:))?\s+{date_pat}", text, re.I)
    if due_m:
        fields["due_date"] = due_m.group(1).strip()
        evidence["due_date"] = due_m.group(0).strip()

    issue_m = re.search(
        rf"\b(?:issue|invoice|receipt|order)?\s*date(?:\s+(?:is|on|:))?\s+{date_pat}",
        text,
        re.I,
    )
    if issue_m:
        fields["transaction_date"] = issue_m.group(1).strip()
        evidence["transaction_date"] = issue_m.group(0).strip()
    elif not due_m:
        any_date_m = re.search(date_pat, text, re.I)
        if any_date_m:
            fields["transaction_date"] = any_date_m.group(1).strip()
            evidence["transaction_date"] = any_date_m.group(0).strip()

    # Email
    email_m = re.search(r"\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b", text, re.I)
    if email_m:
        fields["email"] = email_m.group(0).strip().lower()
        evidence["email"] = email_m.group(0).strip()

    # Phone (at least 10 digits)
    phone_m = re.search(r"(?<!\w)(?:\+?\d[\d\s-]{8,14}\d)(?!\w)", text)
    if phone_m:
        digits = re.sub(r"\D", "", phone_m.group(0))
        if 10 <= len(digits) <= 13:
            fields["phone"] = phone_m.group(0).strip()
            evidence["phone"] = phone_m.group(0).strip()

    # Conservative merchant / vendor phrase extraction
    merchant_m = re.search(
        r"\b(?:merchant|store|shop|vendor|company)\s*(?:is|name|:)\s*([A-Za-z0-9&'. ]{2,40}?)(?=[.,;\n]|\b(?:total|subtotal|tax|date|order|invoice|bill)\b|$)",
        text,
        re.I,
    )
    if merchant_m:
        fields["merchant"] = merchant_m.group(1).strip()
        evidence["merchant"] = merchant_m.group(0).strip()

    for key, value in fields.items():
        if value is None:
            missing_reasons[key] = "Not explicitly spoken in transcript"

    return fields, evidence, missing_reasons


def transcribe_audio(
    audio_path: str | Path,
    model_size: str = "base",
    device: str = "cpu",
    compute_type: str = "int8",
    language: Optional[str] = "en",
    word_timestamps: bool = True,
) -> TranscriptResult:
    """Transcribe WAV/MP3/M4A audio using cached Faster-Whisper with measurable confidence."""
    audio_path = Path(audio_path)
    audio, sr, _decoder = load_audio_mono(audio_path, target_sr=16000)
    quality = measure_audio_quality(audio, sr)

    notes: list[str] = []
    if quality["is_silent"]:
        notes.append("Input audio is effectively silent; skipping ASR to avoid hallucination.")
        fields, _, missing_reasons = extract_spoken_fields("")
        return TranscriptResult(
            file=audio_path.name,
            language=language or "unknown",
            text="",
            confidence=0.0,
            no_speech_prob=1.0,
            extracted_fields=fields,
            missing_reasons=missing_reasons,
            audio_quality=quality,
            extraction_notes=notes,
        )

    def _run_whisper_pass(
        waveform,
        no_speech_threshold: float,
        log_prob_threshold: float,
    ):
        raw_segments, info = model.transcribe(
            waveform,
            beam_size=5,
            language=language,
            word_timestamps=word_timestamps,
            # Higher thresholds prevent music/noise from dropping real spoken words
            no_speech_threshold=no_speech_threshold,
            log_prob_threshold=log_prob_threshold,
            condition_on_previous_text=False,
        )
        segs_out: list[TranscriptSegment] = []
        word_probs_all: list[float] = []
        low_words: list[dict[str, Any]] = []
        parts: list[str] = []

        for seg in raw_segments:
            seg_text = (seg.text or "").strip()
            if not seg_text or _is_non_speech_tag_only(seg_text):
                continue
            parts.append(seg_text)

            avg_lp = float(getattr(seg, "avg_logprob", -1.0))
            lp_conf = _clamp01(math.exp(avg_lp))
            no_speech = _clamp01(float(getattr(seg, "no_speech_prob", 0.0)))

            words_out: list[WordConfidence] = []
            seg_word_probs: list[float] = []
            for w in getattr(seg, "words", None) or []:
                w_text = (getattr(w, "word", "") or "").strip()
                if not w_text:
                    continue
                w_prob = _clamp01(float(getattr(w, "probability", lp_conf)))
                w_start = round(float(getattr(w, "start", seg.start)), 3)
                w_end = round(float(getattr(w, "end", seg.end)), 3)
                words_out.append(
                    WordConfidence(word=w_text, start=w_start, end=w_end, probability=round(w_prob, 4))
                )
                seg_word_probs.append(w_prob)
                word_probs_all.append(w_prob)
                if w_prob < LOW_WORD_PROB_THRESHOLD:
                    low_words.append(
                        {
                            "word": w_text,
                            "start": w_start,
                            "end": w_end,
                            "probability": round(w_prob, 4),
                        }
                    )

            mean_wp = round(sum(seg_word_probs) / len(seg_word_probs), 4) if seg_word_probs else None
            min_wp = round(min(seg_word_probs), 4) if seg_word_probs else None
            word_or_lp = mean_wp if mean_wp is not None else lp_conf
            speech_presence = _clamp01(1.0 - no_speech)
            seg_conf = _clamp01((0.5 * word_or_lp + 0.5 * lp_conf) * (0.5 + 0.5 * speech_presence))

            segs_out.append(
                TranscriptSegment(
                    start=round(float(seg.start), 3),
                    end=round(float(seg.end), 3),
                    text=seg_text,
                    avg_logprob=round(avg_lp, 4),
                    logprob_confidence=round(lp_conf, 4),
                    no_speech_prob=round(no_speech, 4),
                    mean_word_probability=mean_wp,
                    min_word_probability=min_wp,
                    confidence=round(seg_conf, 4),
                    words=words_out,
                )
            )
        return info, segs_out, word_probs_all, low_words, " ".join(parts).strip()

    model = _get_whisper_model(model_size=model_size, device=device, compute_type=compute_type)
    info, segments_out, all_word_probs, low_conf_words, full_text = _run_whisper_pass(
        audio,
        no_speech_threshold=0.85,
        log_prob_threshold=-1.5,
    )

    # Automatic Pass 2 vocal-focus retry if non-silent audio yielded empty / music-only output
    if (not segments_out or _is_non_speech_tag_only(full_text)) and not quality["is_silent"]:
        vocal_audio = isolate_vocals_from_music(audio, sr)
        r_info, r_segs, r_wps, r_low, r_text = _run_whisper_pass(
            vocal_audio,
            no_speech_threshold=0.95,
            log_prob_threshold=-2.0,
        )
        if r_segs and not _is_non_speech_tag_only(r_text):
            info, segments_out, all_word_probs, low_conf_words, full_text = (
                r_info,
                r_segs,
                r_wps,
                r_low,
                r_text,
            )
            notes.append(
                "Pass 1 returned empty/music-only; recovered speech using vocal-focus bandpass + HPSS retry."
            )

    if not segments_out or _is_non_speech_tag_only(full_text):
        notes.append("Whisper detected no speech in audio (even after vocal-focus retry).")
        fields, _, missing_reasons = extract_spoken_fields("")
        return TranscriptResult(
            file=audio_path.name,
            language=getattr(info, "language", language or "unknown"),
            text="",
            confidence=0.0,
            no_speech_prob=1.0,
            extracted_fields=fields,
            missing_reasons=missing_reasons,
            audio_quality=quality,
            extraction_notes=notes,
        )

    mean_avg_lp = sum(s.avg_logprob for s in segments_out) / len(segments_out)
    mean_lp_conf = sum(s.logprob_confidence for s in segments_out) / len(segments_out)
    mean_no_speech = sum(s.no_speech_prob for s in segments_out) / len(segments_out)
    mean_wp_all = sum(all_word_probs) / len(all_word_probs) if all_word_probs else mean_lp_conf
    min_wp_all = min(all_word_probs) if all_word_probs else mean_lp_conf
    overall_conf = sum(s.confidence for s in segments_out) / len(segments_out)

    if low_conf_words:
        notes.append(
            f"{len(low_conf_words)} word(s) scored below {LOW_WORD_PROB_THRESHOLD:.2f} probability."
        )

    fields, _, missing_reasons = extract_spoken_fields(full_text)

    return TranscriptResult(
        file=audio_path.name,
        language=getattr(info, "language", language or "en"),
        text=full_text,
        confidence=round(_clamp01(overall_conf), 4),
        avg_logprob=round(mean_avg_lp, 4),
        logprob_confidence=round(_clamp01(mean_lp_conf), 4),
        mean_word_probability=round(_clamp01(mean_wp_all), 4),
        min_word_probability=round(_clamp01(min_wp_all), 4),
        no_speech_prob=round(_clamp01(mean_no_speech), 4),
        segments=segments_out,
        low_confidence_words=low_conf_words,
        extracted_fields=fields,
        missing_reasons=missing_reasons,
        audio_quality=quality,
        extraction_notes=notes,
    )


def to_extraction_result(
    transcript: TranscriptResult,
    source_file: str | Path,
    input_format: Optional[str] = None,
) -> ExtractionResult:
    """Convert TranscriptResult into the team's unified Pydantic ExtractionResult."""
    fields = transcript.extracted_fields or {}
    path = Path(source_file)
    fmt = input_format or (path.suffix.lstrip(".").lower() if path.suffix else None)

    subtotal = fields.get("subtotal")
    tax = fields.get("tax")
    total = fields.get("total")
    # Pydantic ExtractionResult requires ge=0; leave negative values out of schema
    # while independent validator (src/audio_validate.py) still flags them explicitly.
    safe_subtotal = subtotal if isinstance(subtotal, (int, float)) and subtotal >= 0 else None
    safe_tax = tax if isinstance(tax, (int, float)) and tax >= 0 else None
    safe_total = total if isinstance(total, (int, float)) and total >= 0 else None

    return ExtractionResult(
        source_type="audio",
        source_file=path.name,
        raw_text=transcript.text,
        input_format=fmt,
        merchant=fields.get("merchant"),
        transaction_date=fields.get("transaction_date"),
        subtotal=safe_subtotal,
        tax=safe_tax,
        total=safe_total,
        confidence=round(_clamp01(transcript.confidence), 4),
    )


if __name__ == "__main__":
    processed_dir = Path("data/processed/audio")
    clean_files = sorted(processed_dir.glob("*_clean.wav"))

    if not clean_files:
        print(f"No cleaned files in {processed_dir}. Run preprocess_audio.py first!")
    else:
        for file_path in clean_files:
            result = transcribe_audio(file_path)
            print(
                f"\n[{result.file}] ({result.language}) "
                f"conf={result.confidence:.3f} "
                f"word_prob={result.mean_word_probability} "
                f"no_speech={result.no_speech_prob}"
            )
            print(f"Transcript: {result.text}")
