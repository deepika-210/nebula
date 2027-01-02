from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any, Optional

MATH_TOLERANCE = 0.05
_EMAIL_RE = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$", re.I)


def _parse_strict_date(raw: Any) -> tuple[Optional[date], Optional[str]]:
    """Parse common date strings strictly without silently rolling invalid dates."""
    if raw is None:
        return None, None
    text = str(raw).strip()
    if not text:
        return None, None

    cleaned = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", text, flags=re.I)

    # ISO YYYY-MM-DD / YYYY/MM/DD
    iso_m = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$", cleaned)
    if iso_m:
        y, m, d = int(iso_m.group(1)), int(iso_m.group(2)), int(iso_m.group(3))
        try:
            return date(y, m, d), None
        except ValueError:
            return None, f"Impossible calendar date: '{text}'"

    # DD/MM/YYYY or DD-MM-YYYY
    dmy_m = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$", cleaned)
    if dmy_m:
        a, b, y = int(dmy_m.group(1)), int(dmy_m.group(2)), int(dmy_m.group(3))
        if y < 100:
            y += 2000
        # Reject impossible month/day combinations immediately
        if not (1 <= a <= 31 and 1 <= b <= 31):
            return None, f"Impossible calendar date: '{text}'"
        if a > 12 and b <= 12:
            d, m = a, b
        elif b > 12 and a <= 12:
            m, d = a, b
        elif a > 12 and b > 12:
            return None, f"Impossible calendar date: '{text}'"
        else:
            # Ambiguous day/month (e.g. 04/05/2026) — default DMY (India) safely
            d, m = a, b
        try:
            return date(y, m, d), None
        except ValueError:
            return None, f"Impossible calendar date: '{text}'"

    # Named month formats (e.g. "Dec 19, 2026" or "December 19 2026")
    for fmt in ("%b %d, %Y", "%b %d %Y", "%B %d, %Y", "%B %d %Y"):
        try:
            return datetime.strptime(cleaned, fmt).date(), None
        except ValueError:
            continue

    return None, f"Unrecognized date format: '{text}'"


def validate_audio_extraction(
    transcript: str,
    fields: Optional[dict[str, Any]] = None,
    missing_reasons: Optional[dict[str, str]] = None,
    required_fields: Optional[list[str]] = None,
    confidence_score: Optional[float] = None,
    audio_quality: Optional[dict[str, Any]] = None,
    before_quality: Optional[dict[str, Any]] = None,
    speakers_info: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Run independent deterministic validation rules on audio extraction output.

    The extraction model NEVER grades itself. Rules check silence, extreme audio
    conditions (clipping, noise, echo, volume/duration extremes), multi-speaker
    flags, schema/type constraints, required fields, non-negative amounts,
    arithmetic totals, calendar dates, date ordering, and contact formats.
    """
    fields = dict(fields or {})
    missing_reasons = dict(missing_reasons or {})
    required_fields = list(required_fields or [])

    failed_rules: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    missing_fields: list[dict[str, str]] = []

    text = (transcript or "").strip()
    if not text:
        failed_rules.append(
            {
                "rule": "AUDIO_NO_SPEECH",
                "field": "transcript",
                "message": "No readable speech detected (silent, corrupted, or unintelligible audio).",
            }
        )

    # Extreme audio condition checks (use before_quality for raw clipping/echo/duration facts)
    raw_q = before_quality or audio_quality or {}
    post_q = audio_quality or before_quality or {}

    if raw_q:
        duration = float(raw_q.get("duration_seconds", 0.0))
        is_silent = bool(raw_q.get("is_silent", False))
        if not is_silent and 0.0 < duration < 0.25:
            failed_rules.append(
                {
                    "rule": "AUDIO_TOO_SHORT",
                    "field": "audio",
                    "message": f"Audio duration ({duration:.2f}s) is below minimum 0.25s.",
                }
            )
        elif duration > 600.0:
            warnings.append(
                {
                    "rule": "AUDIO_VERY_LONG",
                    "field": "audio",
                    "message": f"Audio duration ({duration:.1f}s) exceeds 10 minutes; review long segments.",
                }
            )

        if not is_silent and float(raw_q.get("silence_ratio", 0.0)) >= 0.85:
            failed_rules.append(
                {
                    "rule": "AUDIO_EXCESSIVE_SILENCE",
                    "field": "audio",
                    "message": (
                        f"Audio is {float(raw_q['silence_ratio']) * 100:.0f}% silence "
                        f"(limit: 85%)."
                    ),
                }
            )

        clip_ratio = float(raw_q.get("clipping_ratio", 0.0))
        if clip_ratio >= 0.02:
            failed_rules.append(
                {
                    "rule": "AUDIO_SEVERE_CLIPPING",
                    "field": "audio",
                    "message": (
                        f"Severe clipping detected ({clip_ratio * 100:.1f}% samples maxed out); "
                        "spoken words may be distorted."
                    ),
                }
            )
        elif clip_ratio >= 0.005:
            warnings.append(
                {
                    "rule": "AUDIO_CLIPPING_WARNING",
                    "field": "audio",
                    "message": f"Moderate clipping detected ({clip_ratio * 100:.1f}% samples).",
                }
            )

        post_snr = float(post_q.get("estimated_snr_db", 10.0))
        if not is_silent and post_snr < 3.0:
            failed_rules.append(
                {
                    "rule": "AUDIO_SEVERE_NOISE",
                    "field": "audio",
                    "message": f"Severe background noise remains after cleaning (SNR ~{post_snr:.1f} dB).",
                }
            )

        if raw_q.get("has_echo"):
            delay = raw_q.get("echo_delay_ms")
            delay_txt = f" (~{delay:.0f} ms)" if delay else ""
            warnings.append(
                {
                    "rule": "AUDIO_ECHO_DETECTED",
                    "field": "audio",
                    "message": (
                        f"Echo/reverb detected (score={float(raw_q.get('echo_score', 0.0)):.2f}{delay_txt}); "
                        "mild tail suppression applied."
                    ),
                    "echo_score": float(raw_q.get("echo_score", 0.0)),
                }
            )

        if not is_silent and float(raw_q.get("dbfs", -20.0)) < -32.0:
            warnings.append(
                {
                    "rule": "AUDIO_VERY_QUIET",
                    "field": "audio",
                    "message": f"Input audio was very quiet ({float(raw_q['dbfs']):.1f} dBFS); gain boost applied.",
                }
            )

        if not is_silent and float(raw_q.get("dynamic_range_db", 0.0)) >= 18.0:
            warnings.append(
                {
                    "rule": "AUDIO_EXTREME_VOLUME_SWINGS",
                    "field": "audio",
                    "message": (
                        f"Extreme volume swings ({float(raw_q['dynamic_range_db']):.1f} dB dynamic range); "
                        "soft compression applied."
                    ),
                }
            )

    if speakers_info and speakers_info.get("multiple_speakers_detected"):
        risk = speakers_info.get("speaker_overlap_risk", "low")
        cnt = int(speakers_info.get("estimated_speakers_count", 2))
        warnings.append(
            {
                "rule": "AUDIO_MULTIPLE_SPEAKERS",
                "field": "speakers",
                "message": (
                    f"Estimated {cnt} speakers detected (overlap risk: {risk}). "
                    "Verify speaker attribution and any cross-speaker entity conflicts."
                ),
                "speaker_overlap_risk": risk,
            }
        )

    # Check required fields strictly (never invent missing values)
    for req in required_fields:
        if fields.get(req) is None or str(fields.get(req)).strip() == "":
            reason = missing_reasons.get(req, "Not found in transcript")
            missing_fields.append({"field": req, "reason": reason})
            failed_rules.append(
                {
                    "rule": f"MISSING_REQUIRED_{req.upper()}",
                    "field": req,
                    "message": f"Required field '{req}' is missing ({reason}).",
                }
            )

    # Non-negative amount guards
    for money_field in ("subtotal", "tax", "total"):
        val = fields.get(money_field)
        if val is None:
            continue
        if not isinstance(val, (int, float)) or isinstance(val, bool):
            failed_rules.append(
                {
                    "rule": "TYPE_NUMERIC_AMOUNT",
                    "field": money_field,
                    "message": f"Field '{money_field}' must be numeric, got '{val}'.",
                }
            )
        elif val < 0:
            failed_rules.append(
                {
                    "rule": "TYPE_NON_NEGATIVE_AMOUNT",
                    "field": money_field,
                    "message": f"Field '{money_field}' cannot be negative ({val}).",
                }
            )

    # Mathematical check: subtotal + tax == total
    subtotal = fields.get("subtotal")
    tax = fields.get("tax")
    total = fields.get("total")
    if (
        isinstance(subtotal, (int, float))
        and isinstance(tax, (int, float))
        and isinstance(total, (int, float))
    ):
        expected = round(subtotal + tax, 2)
        if abs(expected - total) > MATH_TOLERANCE:
            failed_rules.append(
                {
                    "rule": "MATH_SUBTOTAL_TAX_TOTAL",
                    "field": "total",
                    "message": (
                        f"Total {total:.2f} does not match subtotal ({subtotal:.2f}) + "
                        f"tax ({tax:.2f}) = {expected:.2f}."
                    ),
                    "expected": expected,
                    "found": round(total, 2),
                }
            )

    # Strict calendar date checks and logical ordering
    issue_dt, issue_err = _parse_strict_date(fields.get("transaction_date"))
    if issue_err:
        failed_rules.append(
            {
                "rule": "LOGIC_INVALID_DATE",
                "field": "transaction_date",
                "message": issue_err,
            }
        )

    due_dt, due_err = _parse_strict_date(fields.get("due_date"))
    if due_err:
        failed_rules.append(
            {
                "rule": "LOGIC_INVALID_DATE",
                "field": "due_date",
                "message": due_err,
            }
        )

    if issue_dt is not None and due_dt is not None and issue_dt > due_dt:
        failed_rules.append(
            {
                "rule": "LOGIC_ISSUE_AFTER_DUE",
                "field": "due_date",
                "message": (
                    f"Issue date ({issue_dt.isoformat()}) is later than "
                    f"due date ({due_dt.isoformat()})."
                ),
            }
        )

    # Contact format validation
    email = fields.get("email")
    if email is not None and not _EMAIL_RE.match(str(email).strip()):
        failed_rules.append(
            {
                "rule": "FORMAT_INVALID_EMAIL",
                "field": "email",
                "message": f"Invalid email format: '{email}'.",
            }
        )

    phone = fields.get("phone")
    if phone is not None:
        digits = re.sub(r"\D", "", str(phone))
        if not (10 <= len(digits) <= 13):
            failed_rules.append(
                {
                    "rule": "FORMAT_INVALID_PHONE",
                    "field": "phone",
                    "message": f"Invalid phone number length: '{phone}'.",
                }
            )

    status = "FAILED" if failed_rules else "PASSED"
    high_conf_failure = bool(
        status == "FAILED"
        and confidence_score is not None
        and confidence_score >= 0.75
    )

    return {
        "status": status,
        "failed_rules": failed_rules,
        "warnings": warnings,
        "missing_fields": missing_fields,
        "high_confidence_failure": high_conf_failure,
    }
