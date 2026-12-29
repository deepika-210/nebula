from __future__ import annotations

import difflib
import re
from typing import Any, Optional

TRANSCRIPT_SIMILARITY_THRESHOLD = 0.85
AUTO_ACCEPT_CONFIDENCE_THRESHOLD = 0.75

_COMPARE_FIELDS = (
    "merchant",
    "transaction_date",
    "due_date",
    "order_id",
    "subtotal",
    "tax",
    "total",
    "email",
    "phone",
)


def _norm_text(text: str) -> str:
    lowered = (text or "").lower()
    lowered = re.sub(r"[^\w\s]", "", lowered)
    return re.sub(r"\s+", " ", lowered).strip()


def _values_equal(a: Any, b: Any) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(float(a) - float(b)) <= 0.01
    return _norm_text(str(a)) == _norm_text(str(b))


def _first_segment_evidence(segments: Optional[list[dict[str, Any]]], fallback_text: str) -> dict[str, Any]:
    if segments:
        first = segments[0]
        last = segments[-1]
        return {
            "source_text": fallback_text,
            "start": first.get("start", 0.0),
            "end": last.get("end", 0.0),
        }
    return {"source_text": fallback_text, "start": None, "end": None}


def detect_audio_conflicts(
    raw_transcript: str,
    clean_transcript: str,
    raw_fields: Optional[dict[str, Any]] = None,
    clean_fields: Optional[dict[str, Any]] = None,
    raw_segments: Optional[list[dict[str, Any]]] = None,
    clean_segments: Optional[list[dict[str, Any]]] = None,
    label_a: str = "raw_audio",
    label_b: str = "preprocessed_audio",
) -> dict[str, Any]:
    """Compare two extraction passes (raw vs. preprocessed audio) and preserve disagreements."""
    raw_fields = raw_fields or {}
    clean_fields = clean_fields or {}

    norm_a = _norm_text(raw_transcript)
    norm_b = _norm_text(clean_transcript)

    if not norm_a and not norm_b:
        transcript_similarity = 0.0
    elif norm_a == norm_b:
        transcript_similarity = 1.0
    else:
        transcript_similarity = difflib.SequenceMatcher(None, norm_a, norm_b).ratio()

    conflicts: list[dict[str, Any]] = []
    field_agreements: dict[str, float] = {}

    if (norm_a or norm_b) and transcript_similarity < TRANSCRIPT_SIMILARITY_THRESHOLD:
        conflicts.append(
            {
                "type": "transcript_pass_disagreement",
                "field": "transcript",
                "value_a": raw_transcript.strip(),
                "value_b": clean_transcript.strip(),
                "source_a": label_a,
                "source_b": label_b,
                "similarity": round(transcript_similarity, 4),
                "explanation": (
                    f"Transcript differed between {label_a} and {label_b} "
                    f"(similarity {transcript_similarity * 100:.1f}%, "
                    f"threshold {TRANSCRIPT_SIMILARITY_THRESHOLD * 100:.0f}%)."
                ),
                "evidence": {
                    label_a: _first_segment_evidence(raw_segments, raw_transcript.strip()),
                    label_b: _first_segment_evidence(clean_segments, clean_transcript.strip()),
                },
            }
        )

    for field in _COMPARE_FIELDS:
        val_a = raw_fields.get(field)
        val_b = clean_fields.get(field)
        if val_a is None and val_b is None:
            continue
        if val_a is not None and val_b is not None:
            if _values_equal(val_a, val_b):
                field_agreements[field] = 1.0
            else:
                field_agreements[field] = 0.0
                conflicts.append(
                    {
                        "type": "cross_attempt_field_conflict",
                        "field": field,
                        "value_a": val_a,
                        "value_b": val_b,
                        "source_a": label_a,
                        "source_b": label_b,
                        "explanation": (
                            f"Field '{field}' disagreed across passes: "
                            f"{label_a}='{val_a}' vs {label_b}='{val_b}'."
                        ),
                        "evidence": {
                            label_a: _first_segment_evidence(raw_segments, raw_transcript.strip()),
                            label_b: _first_segment_evidence(clean_segments, clean_transcript.strip()),
                        },
                    }
                )
        else:
            field_agreements[field] = 0.5
            present_label = label_a if val_a is not None else label_b
            missing_label = label_b if val_a is not None else label_a
            conflicts.append(
                {
                    "type": "cross_attempt_missing_conflict",
                    "field": field,
                    "value_a": val_a,
                    "value_b": val_b,
                    "source_a": label_a,
                    "source_b": label_b,
                    "explanation": (
                        f"Field '{field}' was extracted in {present_label} "
                        f"but missing in {missing_label}."
                    ),
                    "evidence": {
                        label_a: _first_segment_evidence(raw_segments, raw_transcript.strip()),
                        label_b: _first_segment_evidence(clean_segments, clean_transcript.strip()),
                    },
                }
            )

    return {
        "pass_agreement": round(transcript_similarity, 4),
        "field_agreements": field_agreements,
        "conflicts": conflicts,
    }


def detect_cross_source_conflicts(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Detect conflicting field values across two or more separate audio transcripts."""
    conflicts: list[dict[str, Any]] = []
    if len(records) < 2:
        return conflicts

    for field in _COMPARE_FIELDS:
        seen: dict[str, list[tuple[str, Any, str]]] = {}
        for rec in records:
            val = (rec.get("fields") or {}).get(field)
            if val is None:
                continue
            key = _norm_text(str(val))
            seen.setdefault(key, []).append(
                (str(rec.get("file", "unknown")), val, str(rec.get("transcript", "")))
            )
        if len(seen) > 1:
            entries = [items[0] for items in seen.values()]
            a_file, a_val, a_txt = entries[0]
            b_file, b_val, b_txt = entries[1]
            conflicts.append(
                {
                    "type": "cross_source_conflict",
                    "field": field,
                    "value_a": a_val,
                    "value_b": b_val,
                    "source_a": a_file,
                    "source_b": b_file,
                    "explanation": (
                        f"Cross-source disagreement on '{field}': "
                        f"{a_file}='{a_val}' vs {b_file}='{b_val}'."
                    ),
                    "evidence": {
                        a_file: {"source_text": a_txt},
                        b_file: {"source_text": b_txt},
                    },
                }
            )
    return conflicts


def decide_automation_boundary(
    confidence_score: float,
    validation: dict[str, Any],
    conflicts: list[dict[str, Any]],
    threshold: float = AUTO_ACCEPT_CONFIDENCE_THRESHOLD,
) -> dict[str, Any]:
    """Explicit human-in-the-loop rule: AUTO_ACCEPT vs NEEDS_HUMAN_REVIEW."""
    reasons: list[str] = []
    if validation.get("status") != "PASSED":
        rule_names = [r.get("rule", "UNKNOWN") for r in validation.get("failed_rules") or []]
        reasons.append(f"Validation FAILED ({', '.join(rule_names) or 'rule violation'})")
    if conflicts:
        reasons.append(f"{len(conflicts)} conflict(s) detected across passes/sources")
    if confidence_score < threshold:
        reasons.append(
            f"Confidence {confidence_score * 100:.1f}% is below threshold {threshold * 100:.0f}%"
        )
    for w in validation.get("warnings") or []:
        rule = w.get("rule", "")
        if rule == "AUDIO_MULTIPLE_SPEAKERS" and w.get("speaker_overlap_risk") in ("medium", "high"):
            reasons.append(f"Multi-speaker overlap risk ({w.get('speaker_overlap_risk')}) needs review")
        elif rule == "AUDIO_ECHO_DETECTED" and float(w.get("echo_score", 0.0)) >= 0.65:
            reasons.append(f"Strong echo detected (score={float(w.get('echo_score', 0.0)):.2f})")

    decision = "AUTO_ACCEPT" if not reasons else "NEEDS_HUMAN_REVIEW"
    return {
        "decision": decision,
        "confidence_threshold": threshold,
        "reasons": reasons if reasons else ["Passed validation with zero conflicts and high confidence"],
    }
