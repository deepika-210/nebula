"""Deterministic record processor wrapping ingestion, template matching, and validation.

Provides ``process_record()`` as the single per-file entry point used by
``batch.py``. It tracks routing decisions separately from batch job status so
callers can persist:

- ``batch_status``: ``DONE`` | ``FAILED`` (or ``QUEUED`` before execution)
- ``route``: ``AUTO_ACCEPT`` | ``NEEDS_HUMAN_REVIEW`` | ``DUPLICATE_SKIPPED`` | ``FAILED``
"""

from __future__ import annotations

import hashlib
import re
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from image_utils import extract_pdf_pages
from ingest import IngestionError, validate_and_classify

MATH_TOLERANCE = 0.05
AUTO_ACCEPT_CONFIDENCE_THRESHOLD = 0.75
TEMPLATE_AMBIGUITY_MARGIN = 0.15

# Template keyword signatures used to classify extracted document text.
TEMPLATE_SIGNATURES: dict[str, tuple[str, ...]] = {
    "invoice": (
        "invoice",
        "invoice number",
        "invoice no",
        "bill to",
        "due date",
        "po number",
        "tax invoice",
    ),
    "fee_receipt": (
        "fee receipt",
        "tuition fee",
        "roll number",
        "student name",
        "semester",
        "admission no",
        "academic year",
    ),
    "retail_receipt": (
        "receipt",
        "cashier",
        "pos",
        "thank you for shopping",
        "change due",
        "tendered",
        "store #",
    ),
    "purchase_order": (
        "purchase order",
        "ship to",
        "vendor code",
        "delivery date",
        "requisition",
        "buyer",
    ),
}

_DATE_PATTERNS = (
    re.compile(r"\b(\d{4}[-/]\d{1,2}[-/]\d{1,2})\b"),
    re.compile(r"\b(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\b"),
)
_AMOUNT_RE = re.compile(r"[-+]?(?:₹|INR|USD|EUR|GBP|\$|€|£)?\s*(\d[\d,]*(?:\.\d{1,2})?)")


def compute_sha256(file_path: str | Path, chunk_size: int = 65536) -> str:
    """Compute the SHA-256 hex digest of a file's raw bytes."""
    digest = hashlib.sha256()
    with Path(file_path).open("rb") as fh:
        while True:
            chunk = fh.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def _parse_number(raw: str) -> float | None:
    text = raw.strip().replace(",", "")
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _extract_labeled_amount(lines: list[str], label_re: re.Pattern[str]) -> float | None:
    for line in lines:
        match = label_re.search(line)
        if not match:
            continue
        tail = line[match.end() :]
        # Remove inline tax/discount percentage labels such as "(GST 18%)" or "18%"
        # so the parser extracts the monetary amount instead of the rate.
        tail = re.sub(r"\([^)]*%[^)]*\)", " ", tail)
        tail = re.sub(r"\b\d+(?:\.\d+)?\s*%", " ", tail)
        neg = bool(re.search(r"^\s*[:=-]?\s*-\s*\d", tail))
        amt_match = _AMOUNT_RE.search(tail)
        if amt_match:
            val = _parse_number(amt_match.group(1))
            if val is not None:
                return -val if neg else val
    return None


def _parse_strict_date(raw: str | None) -> tuple[date | None, str | None]:
    if not raw:
        return None, None
    text = raw.strip()
    iso_m = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$", text)
    if iso_m:
        y, m, d = int(iso_m.group(1)), int(iso_m.group(2)), int(iso_m.group(3))
        try:
            return date(y, m, d), None
        except ValueError:
            return None, f"Impossible calendar date: '{text}'"

    dmy_m = re.match(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$", text)
    if dmy_m:
        a, b, y = int(dmy_m.group(1)), int(dmy_m.group(2)), int(dmy_m.group(3))
        if y < 100:
            y += 2000
        if not (1 <= a <= 31 and 1 <= b <= 31):
            return None, f"Impossible calendar date: '{text}'"
        if a > 12 and b <= 12:
            d, m = a, b
        elif b > 12 and a <= 12:
            m, d = a, b
        elif a > 12 and b > 12:
            return None, f"Impossible calendar date: '{text}'"
        else:
            d, m = a, b
        try:
            return date(y, m, d), None
        except ValueError:
            return None, f"Impossible calendar date: '{text}'"
    return None, f"Unrecognized date format: '{text}'"


def match_template(text: str, margin: float = TEMPLATE_AMBIGUITY_MARGIN) -> dict[str, Any]:
    """Score document text against known templates and flag ambiguous matches."""
    lowered = (text or "").lower()
    # Avoid generic substring collisions like "fee receipt" triggering retail "receipt".
    retail_text = re.sub(r"\bfee\s+receipt\b", " ", lowered)

    scores: dict[str, float] = {}
    matched_keywords: dict[str, list[str]] = {}

    for template_name, keywords in TEMPLATE_SIGNATURES.items():
        haystack = retail_text if template_name == "retail_receipt" else lowered
        hits = [kw for kw in keywords if kw in haystack]
        matched_keywords[template_name] = hits
        scores[template_name] = round(len(hits) / max(len(keywords), 1), 4)

    ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
    top_name, top_score = ranked[0]
    second_name, second_score = ranked[1] if len(ranked) > 1 else ("", 0.0)

    if top_score <= 0.0:
        return {
            "template_name": "unknown",
            "score": 0.0,
            "ambiguous": False,
            "runner_up": None,
            "runner_up_score": 0.0,
            "scores": scores,
            "matched_keywords": matched_keywords,
            "reason": "No template markers matched.",
        }

    top_hits = len(matched_keywords[top_name])
    second_hits = len(matched_keywords[second_name]) if second_name else 0
    # Ambiguous when two distinct templates both have meaningful marker overlap
    # or their normalized scores sit within the ambiguity margin.
    is_ambiguous = second_score > 0.0 and (
        (top_score - second_score) <= margin or (top_hits >= 2 and second_hits >= 2)
    )
    reason = None
    if is_ambiguous:
        reason = (
            f"Ambiguous template match: '{top_name}' ({top_score:.2f}, {top_hits} hits) vs "
            f"'{second_name}' ({second_score:.2f}, {second_hits} hits)."
        )

    return {
        "template_name": top_name if not is_ambiguous else "ambiguous",
        "score": top_score,
        "ambiguous": is_ambiguous,
        "runner_up": second_name if second_score > 0 else None,
        "runner_up_score": second_score,
        "scores": scores,
        "matched_keywords": matched_keywords,
        "reason": reason,
    }


def parse_document_fields(raw_text: str) -> dict[str, Any]:
    """Deterministically extract structured fields from plain document text."""
    lines = [line.strip() for line in (raw_text or "").splitlines() if line.strip()]
    merchant = None
    for line in lines[:5]:
        if re.search(r"^(invoice|receipt|tax invoice|fee receipt|purchase order|date|bill to)\b", line, re.I):
            continue
        if len(line) >= 3:
            merchant = line[:120]
            break

    invoice_id = None
    for line in lines:
        m = re.search(r"\b(?:invoice|receipt|po)\s*(?:no|number|#|id)\s*[:\-]?\s*([A-Za-z0-9\-/]+)", line, re.I)
        if m:
            invoice_id = m.group(1).strip()
            break

    transaction_date = None
    due_date = None
    for line in lines:
        if re.search(r"\bdue\s+date\b", line, re.I):
            for pat in _DATE_PATTERNS:
                dm = pat.search(line)
                if dm:
                    due_date = dm.group(1)
                    break
        elif transaction_date is None and re.search(r"\b(?:date|issued|txn\s*date)\b", line, re.I):
            for pat in _DATE_PATTERNS:
                dm = pat.search(line)
                if dm:
                    transaction_date = dm.group(1)
                    break

    if transaction_date is None:
        for line in lines:
            for pat in _DATE_PATTERNS:
                dm = pat.search(line)
                if dm:
                    transaction_date = dm.group(1)
                    break
            if transaction_date:
                break

    subtotal = _extract_labeled_amount(lines, re.compile(r"\bsub\s*-?\s*total\b", re.I))
    tax = _extract_labeled_amount(lines, re.compile(r"\b(?:tax|gst|vat|cgst|sgst|igst)\b", re.I))
    discount = _extract_labeled_amount(lines, re.compile(r"\bdiscount\b", re.I))
    total = _extract_labeled_amount(lines, re.compile(r"\b(?:grand\s+total|total\s+due|amount\s+due|total)\b", re.I))

    currency = "INR"
    if "$" in raw_text or re.search(r"\bUSD\b", raw_text, re.I):
        currency = "USD"
    elif "€" in raw_text or re.search(r"\bEUR\b", raw_text, re.I):
        currency = "EUR"
    elif "£" in raw_text or re.search(r"\bGBP\b", raw_text, re.I):
        currency = "GBP"

    return {
        "merchant": merchant,
        "invoice_id": invoice_id,
        "transaction_date": transaction_date,
        "due_date": due_date,
        "currency": currency,
        "subtotal": subtotal,
        "tax": tax,
        "discount": discount,
        "total": total,
    }


def validate_fields(
    fields: dict[str, Any],
    raw_text: str,
    confidence: float,
    template_info: dict[str, Any],
) -> dict[str, Any]:
    """Run independent deterministic checks on extracted fields.

    Confidence is deliberately NOT lowered when arithmetic fails so that a
    clear sample with a wrong total surfaces as ``high_confidence_failure=True``.
    """
    failed_rules: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    if not (raw_text or "").strip():
        failed_rules.append(
            {
                "rule": "EMPTY_EXTRACTED_TEXT",
                "field": "raw_text",
                "message": "No readable text was extracted from the document.",
            }
        )

    for money_field in ("subtotal", "tax", "discount", "total"):
        val = fields.get(money_field)
        if val is not None and val < 0:
            failed_rules.append(
                {
                    "rule": "TYPE_NON_NEGATIVE_AMOUNT",
                    "field": money_field,
                    "message": f"Field '{money_field}' cannot be negative ({val}).",
                }
            )

    subtotal = fields.get("subtotal")
    tax = fields.get("tax")
    discount = fields.get("discount") or 0.0
    total = fields.get("total")

    if subtotal is not None and total is not None:
        expected_total = round(subtotal + (tax or 0.0) - discount, 2)
        if abs(expected_total - total) > MATH_TOLERANCE:
            failed_rules.append(
                {
                    "rule": "MATH_SUBTOTAL_TAX_TOTAL",
                    "field": "total",
                    "expected": expected_total,
                    "found": total,
                    "message": (
                        f"Total {total:.2f} does not match expected "
                        f"subtotal + tax - discount = {expected_total:.2f}."
                    ),
                }
            )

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

    if issue_dt and due_dt and issue_dt > due_dt:
        failed_rules.append(
            {
                "rule": "LOGIC_ISSUE_AFTER_DUE",
                "field": "due_date",
                "message": f"Issue date ({issue_dt.isoformat()}) is after due date ({due_dt.isoformat()}).",
            }
        )

    if template_info.get("ambiguous"):
        warnings.append(
            {
                "rule": "AMBIGUOUS_TEMPLATE_MATCH",
                "field": "template",
                "message": template_info.get("reason") or "Multiple templates matched closely.",
            }
        )

    status = "PASSED" if not failed_rules else "FAILED"
    high_conf_failure = status == "FAILED" and confidence >= AUTO_ACCEPT_CONFIDENCE_THRESHOLD
    return {
        "status": status,
        "failed_rules": failed_rules,
        "warnings": warnings,
        "high_confidence_failure": high_conf_failure,
    }


def _compute_text_confidence(raw_text: str, fields: dict[str, Any]) -> float:
    """Estimate extraction clarity purely from text readability & field presence."""
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return 0.0
    alnum = sum(1 for ch in cleaned if ch.isalnum())
    readability = min(1.0, alnum / 40.0)
    key_fields = ("subtotal", "tax", "total", "transaction_date")
    found = sum(1 for k in key_fields if fields.get(k) is not None)
    field_score = found / len(key_fields)
    return round(min(1.0, 0.55 * readability + 0.45 * field_score), 4)


def _decide_route(
    confidence: float,
    validation: dict[str, Any],
    template_info: dict[str, Any],
    threshold: float = AUTO_ACCEPT_CONFIDENCE_THRESHOLD,
) -> tuple[str, list[str]]:
    reasons: list[str] = []
    if validation.get("status") != "PASSED":
        rule_names = [r.get("rule", "UNKNOWN") for r in validation.get("failed_rules") or []]
        reasons.append(f"Validation FAILED ({', '.join(rule_names)})")
    if template_info.get("ambiguous"):
        reasons.append(template_info.get("reason") or "Ambiguous template match")
    if confidence < threshold:
        reasons.append(f"Confidence {confidence * 100:.1f}% is below threshold {threshold * 100:.0f}%")
    if reasons:
        return "NEEDS_HUMAN_REVIEW", reasons
    return "AUTO_ACCEPT", ["Passed ingestion, template match, and validation with high confidence"]


def process_record(
    file_path: str | Path,
    *,
    content_hash: str | None = None,
    existing_hashes: set[str] | None = None,
    do_preprocess: bool = True,
    confidence_threshold: float = AUTO_ACCEPT_CONFIDENCE_THRESHOLD,
) -> dict[str, Any]:
    """Process a single file through ingestion, extraction, template match, and validation.

    Never raises for expected bad/corrupted inputs; instead returns a structured
    dictionary with ``batch_status='FAILED'`` and ``error_reason``.
    """
    path = Path(file_path)
    now_iso = datetime.now(timezone.utc).isoformat()

    try:
        meta = validate_and_classify(path)
    except IngestionError as exc:
        return {
            "file_path": str(path),
            "filename": path.name,
            "content_hash": content_hash,
            "batch_status": "FAILED",
            "route": "FAILED",
            "is_duplicate": False,
            "confidence": 0.0,
            "validation": {
                "status": "FAILED",
                "failed_rules": [{"rule": "INGESTION_ERROR", "field": "file", "message": str(exc)}],
                "warnings": [],
                "high_confidence_failure": False,
            },
            "template": None,
            "fields": {},
            "reasons": [str(exc)],
            "error_reason": str(exc),
            "processed_at": now_iso,
        }
    except Exception as exc:
        reason = f"Unexpected error during ingestion: {exc}"
        return {
            "file_path": str(path),
            "filename": path.name,
            "content_hash": content_hash,
            "batch_status": "FAILED",
            "route": "FAILED",
            "is_duplicate": False,
            "confidence": 0.0,
            "validation": {
                "status": "FAILED",
                "failed_rules": [{"rule": "UNEXPECTED_ERROR", "field": "file", "message": reason}],
                "warnings": [],
                "high_confidence_failure": False,
            },
            "template": None,
            "fields": {},
            "reasons": [reason],
            "error_reason": reason,
            "processed_at": now_iso,
        }

    file_hash = content_hash or compute_sha256(path)
    if existing_hashes is not None and file_hash in existing_hashes:
        return {
            "file_path": str(path),
            "filename": path.name,
            "content_hash": file_hash,
            "batch_status": "DONE",
            "route": "DUPLICATE_SKIPPED",
            "is_duplicate": True,
            "confidence": 1.0,
            "validation": {
                "status": "SKIPPED",
                "failed_rules": [],
                "warnings": [{"rule": "DUPLICATE_CONTENT", "field": "file", "message": "Duplicate SHA-256 content already processed."}],
                "high_confidence_failure": False,
            },
            "template": None,
            "fields": {},
            "reasons": [f"Duplicate content hash {file_hash[:12]} already processed"],
            "error_reason": None,
            "processed_at": now_iso,
        }

    media_type = meta["media_type"]

    try:
        if media_type == "pdf" and meta.get("pdf_type") == "text":
            pages = extract_pdf_pages(path)
            raw_text = "\n".join((p.get("text") or "").strip() for p in pages if p.get("text"))
            fields = parse_document_fields(raw_text)
            confidence = _compute_text_confidence(raw_text, fields)
            template_info = match_template(raw_text)
            validation = validate_fields(fields, raw_text, confidence, template_info)
            route, reasons = _decide_route(confidence, validation, template_info, threshold=confidence_threshold)

            return {
                "file_path": str(path),
                "filename": path.name,
                "media_type": media_type,
                "pdf_type": meta.get("pdf_type"),
                "page_count": meta.get("page_count"),
                "content_hash": file_hash,
                "batch_status": "DONE",
                "route": route,
                "is_duplicate": False,
                "confidence": confidence,
                "validation": validation,
                "template": template_info,
                "fields": fields,
                "reasons": reasons,
                "error_reason": None,
                "processed_at": now_iso,
            }

        # Fallback to existing unified pipeline for scanned/hybrid PDFs, images, and audio.
        from pipeline import run_pipeline

        pipeline_out = run_pipeline(str(path), do_preprocess=do_preprocess, quiet=True)
        res = pipeline_out.get("result") or {}
        raw_text = str(res.get("raw_text") or res.get("text") or "")
        fields = {
            "merchant": res.get("merchant"),
            "transaction_date": res.get("transaction_date"),
            "currency": res.get("currency", "INR"),
            "subtotal": res.get("subtotal"),
            "tax": res.get("tax"),
            "total": res.get("total"),
        }
        conf_val = res.get("confidence")
        if isinstance(conf_val, dict):
            confidence = float(conf_val.get("score") or 0.0)
        elif isinstance(conf_val, (int, float)):
            confidence = float(conf_val)
        else:
            confidence = _compute_text_confidence(raw_text, fields)

        template_info = match_template(raw_text)
        validation = validate_fields(fields, raw_text, confidence, template_info)
        route, reasons = _decide_route(confidence, validation, template_info, threshold=confidence_threshold)

        return {
            "file_path": str(path),
            "filename": path.name,
            "media_type": media_type,
            "content_hash": file_hash,
            "batch_status": "DONE",
            "route": route,
            "is_duplicate": False,
            "confidence": confidence,
            "validation": validation,
            "template": template_info,
            "fields": fields,
            "reasons": reasons,
            "error_reason": None,
            "processed_at": now_iso,
        }
    except Exception as exc:
        reason = f"Processing error: {exc}"
        return {
            "file_path": str(path),
            "filename": path.name,
            "media_type": media_type,
            "content_hash": file_hash,
            "batch_status": "FAILED",
            "route": "FAILED",
            "is_duplicate": False,
            "confidence": 0.0,
            "validation": {
                "status": "FAILED",
                "failed_rules": [{"rule": "PROCESSING_ERROR", "field": "file", "message": reason}],
                "warnings": [],
                "high_confidence_failure": False,
            },
            "template": None,
            "fields": {},
            "reasons": [reason],
            "error_reason": reason,
            "processed_at": now_iso,
        }
