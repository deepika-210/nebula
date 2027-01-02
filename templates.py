"""Standalone dynamic document template engine (Week 3 Task 4).

Provides match -> deduplicate/reuse -> create (local Ollama) -> verify logic
backed by a temporary JSON store (``templates/store.json``) so it stays
completely decoupled from ``src/pipeline.py``, ``src/batch_store.py``, and
``batch.py``.

Usage:
    python templates.py --status
    python templates.py --list
"""

from __future__ import annotations

import argparse
import copy
import difflib
import hashlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from label_normalizer import (
    normalize_label,
    normalize_label_with_meta,
)

DEFAULT_STORE_PATH = Path(__file__).resolve().parent / "templates" / "store.json"
DEFAULT_LLM_PROVIDER = os.getenv("LLM_PROVIDER", "auto").strip().lower()
DEFAULT_OLLAMA_HOST = os.getenv("OLLAMA_HOST", "http://localhost:11434").rstrip("/")
DEFAULT_OLLAMA_URL = os.getenv(
    "OLLAMA_URL", f"{DEFAULT_OLLAMA_HOST}/api/generate"
)
DEFAULT_OLLAMA_TAGS_URL = os.getenv(
    "OLLAMA_TAGS_URL", f"{DEFAULT_OLLAMA_HOST}/api/tags"
)
DEFAULT_OLLAMA_VERSION_URL = f"{DEFAULT_OLLAMA_HOST}/api/version"
DEFAULT_OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")
DEFAULT_OLLAMA_KEEP_ALIVE = os.getenv("OLLAMA_KEEP_ALIVE", "24h")
DEFAULT_GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
DEFAULT_MATCH_THRESHOLD = 0.72
DEFAULT_LABEL_VERIFY_THRESHOLD = 0.78
OLLAMA_HEALTH_CACHE_TTL_SECONDS = 45.0
OLLAMA_HEALTH_TIMEOUT_SECONDS = 1.5
CIRCUIT_BREAKER_TTL_SECONDS = 60.0

_OLLAMA_HEALTH_CACHE: dict[str, tuple[float, bool]] = {}
_STORE_CACHE: dict[str, tuple[int, int, list[dict[str, Any]]]] = {}
_LLM_CIRCUIT_OPEN_UNTIL: dict[str, float] = {}
_LAYOUT_LOCKS: dict[str, threading.Lock] = {}
_LAYOUT_LOCKS_GUARD = threading.Lock()


def _get_layout_lock(layout_sig: str) -> threading.Lock:
    """Return a per-fingerprint lock so concurrent unseen uploads call LLM once."""
    with _LAYOUT_LOCKS_GUARD:
        lock = _LAYOUT_LOCKS.get(layout_sig)
        if lock is None:
            lock = threading.Lock()
            _LAYOUT_LOCKS[layout_sig] = lock
        return lock


def is_circuit_open(provider: str) -> bool:
    """Return True if the 60s circuit breaker is open for ``provider``."""
    until = _LLM_CIRCUIT_OPEN_UNTIL.get(provider, 0.0)
    return time.monotonic() < until


def open_circuit(provider: str, ttl_seconds: float = CIRCUIT_BREAKER_TTL_SECONDS) -> None:
    """Trip the circuit breaker for ``provider`` for ``ttl_seconds`` (default 60s)."""
    _LLM_CIRCUIT_OPEN_UNTIL[provider] = time.monotonic() + ttl_seconds


def reset_circuit_breakers() -> None:
    """Reset all LLM circuit breakers (useful in tests)."""
    _LLM_CIRCUIT_OPEN_UNTIL.clear()


def compute_heading_hash(headings: list[str]) -> str:
    """Deterministic O(1) SHA-256 hash on normalized document headings."""
    norm = "|".join(sorted(_normalize_token(h) for h in headings[:3] if h and h.strip()))
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


def lookup_template_by_hash(
    headings: list[str],
    labels: list[str],
    templates: list[dict[str, Any]],
    *,
    include_drafts: bool = True,
) -> dict[str, Any] | None:
    """O(1) dict lookup by SHA-256 layout signature (or heading hash) before difflib."""
    doc_sig = compute_layout_signature(headings, labels)
    heading_sig = compute_heading_hash(headings)

    active_by_sig: dict[str, dict[str, Any]] = {}
    draft_by_sig: dict[str, dict[str, Any]] = {}
    active_by_heading: dict[str, dict[str, Any]] = {}

    for tpl in templates:
        status = str(tpl.get("status") or "").upper()
        if status == "PENDING_TEMPLATE":
            continue
        sig = str(tpl.get("layout_signature") or "")
        h_sig = str(tpl.get("heading_hash") or compute_heading_hash(tpl.get("headings") or []))
        if status == "ACTIVE":
            if sig:
                active_by_sig[sig] = tpl
            if h_sig:
                active_by_heading[h_sig] = tpl
        elif status == "DRAFT" and include_drafts and sig:
            draft_by_sig[sig] = tpl

    if doc_sig in active_by_sig:
        return active_by_sig[doc_sig]
    if include_drafts and doc_sig in draft_by_sig:
        return draft_by_sig[doc_sig]
    # Heading hash fast-path only if labels overlap sensibly (>= 50% of template labels)
    if heading_sig in active_by_heading and labels:
        cand = active_by_heading[heading_sig]
        tpl_norm = {_normalize_token(l) for l in cand.get("labels", []) if l}
        doc_norm = {_normalize_token(l) for l in labels if l}
        if tpl_norm and len(tpl_norm & doc_norm) / len(tpl_norm) >= 0.5:
            return cand
    return None

# Lightweight local label-alias dictionary so common synonym variations match
# locally without invoking Ollama or Gemini.
LABEL_ALIASES: dict[str, set[str]] = {
    "total": {
        "total",
        "total paid",
        "total due",
        "grand total",
        "printed total",
        "printed grand total",
        "net payable",
        "amount charged",
        "amount due",
        "balance due",
        "final total",
        "total amount",
    },
    "subtotal": {
        "subtotal",
        "sub total",
        "sub-total",
        "combined subtotal",
        "items subtotal",
        "net subtotal",
    },
    "tax": {
        "tax",
        "gst",
        "vat",
        "sales tax",
        "tax gst",
        "total tax",
    },
    "issue_date": {
        "issue date",
        "invoice date",
        "bill date",
        "date",
        "dated",
        "receipt date",
    },
    "due_date": {
        "due date",
        "payment due",
        "pay by",
        "expiry date",
    },
    "invoice_no": {
        "invoice no",
        "invoice number",
        "inv no",
        "bill no",
        "receipt no",
        "receipt number",
    },
}

_ALIAS_TO_CANONICAL: dict[str, str] = {
    alias: canonical
    for canonical, aliases in LABEL_ALIASES.items()
    for alias in aliases
}

OLLAMA_FORMAT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "template_id": {"type": "string"},
        "headings": {"type": "array", "items": {"type": "string"}},
        "labels": {"type": "array", "items": {"type": "string"}},
        "field_rules": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "field": {"type": "string"},
                    "source_label": {"type": "string"},
                    "type": {"type": "string", "enum": ["string", "number", "date"]},
                },
                "required": ["field", "source_label", "type"],
            },
        },
    },
    "required": ["headings", "labels", "field_rules"],
}

_TOTAL_LINE_RE = re.compile(
    r"(?:\b(?:total|subtotal|sub-total|grand\s+total|tax|gst|vat|amount\s+due|"
    r"balance|net\s+pay|paid)\b|[$€£₹]\s*\d|\b\d{1,3}(?:,\d{3})*(?:\.\d{2})\b)",
    re.IGNORECASE,
)

OLLAMA_OFFLINE_MSG = (
    "Ollama is not running — skipping draft generation; "
    "ACTIVE templates continue to work."
)
BOTH_LLM_OFFLINE_MSG = (
    "Ollama is offline and GEMINI_API_KEY is not configured — skipping draft "
    "generation; ACTIVE templates continue to work."
)

ALLOWED_FIELD_TYPES = {"string", "number", "date"}

_NUMBER_RE = re.compile(
    r"^[+-]?(?:[$€£₹]\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*[A-Z]{3})?$"
)
_DATE_PATTERNS = [
    re.compile(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}$"),
    re.compile(r"^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$"),
    re.compile(
        r"^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}$",
        re.IGNORECASE,
    ),
    re.compile(
        r"^\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*,?\s+\d{4}$",
        re.IGNORECASE,
    ),
]


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_token(text: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def clear_store_cache() -> None:
    """Clear the in-memory mtime-checked template store cache."""
    _STORE_CACHE.clear()


def resolve_label_alias(label: str) -> str:
    """Map common invoice/receipt label synonyms to a canonical field key."""
    norm = _normalize_token(label)
    if norm in _ALIAS_TO_CANONICAL:
        return _ALIAS_TO_CANONICAL[norm]
    # Handle percentage-suffixed labels like "tax 10" or "gst 18"
    stripped = re.sub(r"\s+\d+(?:\.\d+)?$", "", norm).strip()
    if stripped in _ALIAS_TO_CANONICAL:
        return _ALIAS_TO_CANONICAL[stripped]
    # Delegate to Part 1 3-step local normalizer (exact -> partial -> fuzzy difflib)
    part1_hit = normalize_label(label)
    if part1_hit is not None:
        return "total" if part1_hit == "grand_total" else part1_hit
    return norm


def normalize_currency_amount(value: Any) -> float | None:
    """Strip currency symbols/words/commas/stray OCR whitespace and parse float."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if not text:
        return None
    # Remove currency codes/symbols, '/-', and stray whitespace inside tokens
    text = re.sub(r"(?i)(?<!\w)(?:INR|USD|EUR|GBP|Rs\.?|MRP)(?!\w)", "", text)
    text = re.sub(r"[$€£₹]", "", text)
    text = text.replace("/-", "")
    text = re.sub(r"\s+", "", text).strip()
    if not text:
        return None
    # Indonesian / European dot-thousands (e.g. 60.000 -> 60000)
    if re.fullmatch(r"[+-]?\d{1,3}(?:\.\d{3})+", text):
        text = text.replace(".", "")
    else:
        text = text.replace(",", "")
    try:
        return float(text)
    except ValueError:
        return None


def normalize_date_iso(value: Any) -> str | None:
    """Standardize common date formats to ``YYYY-MM-DD``."""
    if value is None:
        return None
    s = re.sub(r"\s+", " ", str(value)).strip()
    if not s:
        return None
    # Strip ordinal suffixes (1st, 2nd, 3rd, 4th)
    s_clean = re.sub(r"\b(\d{1,2})(?:st|nd|rd|th)\b", r"\1", s, flags=re.I)
    for fmt in (
        "%Y-%m-%d",
        "%Y/%m/%d",
        "%d/%m/%Y",
        "%d-%m-%Y",
        "%m/%d/%Y",
        "%d %b %Y",
        "%d %B %Y",
        "%b %d, %Y",
        "%B %d, %Y",
        "%b %d %Y",
        "%d-%b-%Y",
    ):
        try:
            return datetime.strptime(s_clean, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def check_arithmetic_consistency(
    subtotal: Any = None,
    tax: Any = None,
    total: Any = None,
    *,
    line_items: list[float] | None = None,
    tolerance_pct: float = 0.005,
) -> dict[str, Any]:
    """Sanity-check ``subtotal + tax ≈ total`` (or ``sum(line_items) ≈ total``)."""
    tot_n = normalize_currency_amount(total)
    sub_n = normalize_currency_amount(subtotal)
    tax_n = normalize_currency_amount(tax) if tax is not None else 0.0

    if tot_n is None:
        return {"checked": False, "passed": True, "reason": "No total value present"}

    # Check subtotal + tax ≈ total when subtotal is present
    if sub_n is not None:
        expected = round(sub_n + (tax_n or 0.0), 2)
        diff = round(abs(expected - tot_n), 2)
        tol = max(0.01, abs(tot_n) * tolerance_pct)
        passed = diff <= tol
        return {
            "checked": True,
            "passed": passed,
            "expected_total": expected,
            "actual_total": tot_n,
            "diff": diff,
            "reason": (
                "OK"
                if passed
                else f"subtotal ({sub_n:.2f}) + tax ({(tax_n or 0.0):.2f}) = {expected:.2f} != total ({tot_n:.2f})"
            ),
        }

    # Check sum(line_items) ≈ total when itemized amounts are supplied
    if line_items:
        item_sum = round(sum(float(x) for x in line_items), 2)
        diff = round(abs(item_sum - tot_n), 2)
        tol = max(0.01, abs(tot_n) * tolerance_pct)
        passed = diff <= tol
        return {
            "checked": True,
            "passed": passed,
            "expected_total": item_sum,
            "actual_total": tot_n,
            "diff": diff,
            "reason": (
                "OK"
                if passed
                else f"sum(items) = {item_sum:.2f} != printed total ({tot_n:.2f})"
            ),
        }

    return {"checked": False, "passed": True, "reason": "Insufficient numeric fields"}


def load_store(store_path: str | Path = DEFAULT_STORE_PATH) -> list[dict[str, Any]]:
    """Load templates from JSON store using an in-memory ``mtime`` cache."""
    path = Path(store_path)
    if not path.exists():
        return []
    key = str(path.resolve())
    try:
        st = path.stat()
        cached = _STORE_CACHE.get(key)
        if cached is not None and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
            return copy.deepcopy(cached[2])
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            templates = data
        elif isinstance(data, dict) and isinstance(data.get("templates"), list):
            templates = data["templates"]
        else:
            templates = []
        _STORE_CACHE[key] = (st.st_mtime_ns, st.st_size, copy.deepcopy(templates))
        return templates
    except (json.JSONDecodeError, OSError):
        return []


def save_store(
    templates: list[dict[str, Any]],
    store_path: str | Path = DEFAULT_STORE_PATH,
) -> None:
    """Atomically write template list to ``store_path`` and refresh cache."""
    path = Path(store_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(".json.tmp")
    payload = json.dumps(templates, indent=2, ensure_ascii=False) + "\n"
    tmp_path.write_text(payload, encoding="utf-8")
    tmp_path.replace(path)
    try:
        st = path.stat()
        _STORE_CACHE[str(path.resolve())] = (
            st.st_mtime_ns,
            st.st_size,
            copy.deepcopy(templates),
        )
    except OSError:
        _STORE_CACHE.pop(str(path.resolve()), None)


def extract_document_structure(raw_text: str) -> dict[str, Any]:
    """Extract headings, ``Label: Value`` pairs, and labels from raw text."""
    lines = [ln.strip() for ln in (raw_text or "").splitlines() if ln.strip()]
    headings: list[str] = []
    labels: list[str] = []
    kv_pairs: dict[str, str] = {}

    for idx, line in enumerate(lines):
        # Explicit key-value separator (`Label: Value` or `Label = Value`)
        # Allows `%`, `$`, `,` inside labels like `Tax (10%):` or `Subtotal (Actual 5,400.00):`
        m = re.match(r"^([A-Za-z][A-Za-z0-9\s/#&().,%$-]{1,48}?)\s*[:=]\s*(.*)$", line)
        if m:
            label = m.group(1).strip()
            value = m.group(2).strip()
            if label and label.lower() not in {"http", "https"}:
                if label not in labels:
                    labels.append(label)
                kv_pairs[label] = value
                continue

        # Early banner / title-like lines act as headings
        if idx < 5 and len(line) <= 70:
            alpha = [ch for ch in line if ch.isalpha()]
            upper_ratio = (
                sum(1 for ch in alpha if ch.isupper()) / len(alpha) if alpha else 0.0
            )
            if upper_ratio >= 0.6 or idx < 2:
                headings.append(line)

    return {
        "headings": headings,
        "labels": labels,
        "kv_pairs": kv_pairs,
        "lines": lines,
    }


def compute_layout_signature(headings: list[str], labels: list[str]) -> str:
    """Compute a deterministic layout/label fingerprint for deduplication.

    Normalizes and sorts unique labels (plus top heading tokens) so documents
    sharing the same template layout hash to the exact same signature even if
    field values differ completely.
    """
    norm_labels = sorted({_normalize_token(lbl) for lbl in labels if lbl.strip()})
    norm_headings = sorted(
        {_normalize_token(h) for h in headings[:2] if h.strip()}
    )
    skeleton = json.dumps(
        {"headings": norm_headings, "labels": norm_labels},
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(skeleton.encode("utf-8")).hexdigest()[:16]


def _similarity_score(
    doc_headings: list[str],
    doc_labels: list[str],
    doc_sig: str,
    template: dict[str, Any],
) -> float:
    tpl_sig = str(template.get("layout_signature") or "")
    if tpl_sig and tpl_sig == doc_sig:
        return 1.0

    tpl_headings = " | ".join(
        sorted(_normalize_token(h) for h in template.get("headings", []) if h)
    )
    inc_headings = " | ".join(
        sorted(_normalize_token(h) for h in doc_headings if h)
    )
    heading_sim = (
        difflib.SequenceMatcher(None, tpl_headings, inc_headings).ratio()
        if tpl_headings and inc_headings
        else 0.0
    )

    tpl_labels_list = sorted(
        {_normalize_token(lbl) for lbl in template.get("labels", []) if lbl}
    )
    inc_labels_list = sorted(
        {_normalize_token(lbl) for lbl in doc_labels if lbl}
    )
    if not tpl_labels_list or not inc_labels_list:
        return round(heading_sim, 4)

    # Compare each template label against closest incoming label via difflib
    per_label_scores: list[float] = []
    for t_lbl in tpl_labels_list:
        best = max(
            difflib.SequenceMatcher(None, t_lbl, i_lbl).ratio()
            for i_lbl in inc_labels_list
        )
        per_label_scores.append(best)
    label_sim = sum(per_label_scores) / len(per_label_scores)

    # Weighted toward labels (structure of extracted fields) + headings
    if tpl_headings and inc_headings:
        score = 0.7 * label_sim + 0.3 * heading_sim
    else:
        score = label_sim
    return round(score, 4)


def match_template(
    raw_text: str,
    store: list[dict[str, Any]] | None = None,
    *,
    store_path: str | Path = DEFAULT_STORE_PATH,
    threshold: float = DEFAULT_MATCH_THRESHOLD,
    include_drafts: bool = True,
) -> tuple[dict[str, Any] | None, float]:
    """Return ``(best_template, score)`` using ``difflib.SequenceMatcher``.

    ``ACTIVE`` templates are always evaluated and preferred over ``DRAFT``
    templates when both clear ``threshold``.
    """
    templates = store if store is not None else load_store(store_path)
    struct = extract_document_structure(raw_text)
    doc_sig = compute_layout_signature(struct["headings"], struct["labels"])

    # O(1) SHA-256 hash lookup BEFORE difflib fuzzy matching
    exact_hit = lookup_template_by_hash(
        struct["headings"],
        struct["labels"],
        templates,
        include_drafts=include_drafts,
    )
    if exact_hit is not None:
        return exact_hit, 1.0

    best_active: tuple[dict[str, Any] | None, float] = (None, 0.0)
    best_draft: tuple[dict[str, Any] | None, float] = (None, 0.0)

    for tpl in templates:
        status = str(tpl.get("status") or "").upper()
        if status == "PENDING_TEMPLATE":
            continue
        if status == "DRAFT" and not include_drafts:
            continue
        score = _similarity_score(
            struct["headings"], struct["labels"], doc_sig, tpl
        )
        if status == "ACTIVE" and score > best_active[1]:
            best_active = (tpl, score)
        elif status == "DRAFT" and score > best_draft[1]:
            best_draft = (tpl, score)

    if best_active[0] is not None and best_active[1] >= threshold:
        return best_active
    if best_draft[0] is not None and best_draft[1] >= threshold:
        return best_draft

    best_overall = max(best_active[1], best_draft[1])
    return None, best_overall


def _validate_value_type(value: str | None, expected_type: str) -> tuple[bool, str]:
    if value is None or str(value).strip() == "":
        return False, "Missing or blank value"
    v = str(value).strip()
    t = expected_type.lower().strip()

    if t == "number":
        if normalize_currency_amount(v) is not None:
            return True, "Valid number"
        return False, f"Value '{v}' is not a valid number"

    if t == "date":
        if normalize_date_iso(v) is not None or any(pat.match(v) for pat in _DATE_PATTERNS):
            return True, "Valid date"
        return False, f"Value '{v}' does not match a recognized date format"

    # Default string type
    if len(v) > 0:
        return True, "Valid string"
    return False, "Empty string"


def _find_source_label_in_text(
    source_label: str,
    struct: dict[str, Any],
    raw_text: str,
    threshold: float = DEFAULT_LABEL_VERIFY_THRESHOLD,
) -> tuple[bool, str | None, str | None, str]:
    """Check whether ``source_label`` actually exists in ``raw_text``."""
    target = _normalize_token(source_label)
    if not target:
        return False, None, None, "Empty source label"

    # 1. Exact case-insensitive / normalized label match
    for lbl, val in struct["kv_pairs"].items():
        if _normalize_token(lbl) == target:
            return True, lbl, val, "Exact label match"

    # 1b. Local alias-dictionary match (e.g. 'Grand Total' / 'Net Payable' -> 'Total Due')
    target_canon = resolve_label_alias(source_label)
    if target_canon in LABEL_ALIASES:
        for lbl, val in struct["kv_pairs"].items():
            if resolve_label_alias(lbl) == target_canon:
                return (
                    True,
                    lbl,
                    val,
                    f"Alias match ('{source_label}' -> '{lbl}' via '{target_canon}')",
                )

    # 2. Substring presence check in raw lines
    norm_raw = _normalize_token(raw_text)
    if target in norm_raw:
        # Try to pull value after the matched label on its line
        for lbl, val in struct["kv_pairs"].items():
            if target in _normalize_token(lbl):
                return True, lbl, val, "Substring label match"
        return True, source_label, None, "Text substring match (no value separator)"

    # 3. Fuzzy difflib check against extracted document labels
    best_lbl: str | None = None
    best_ratio = 0.0
    for lbl in struct["kv_pairs"]:
        ratio = difflib.SequenceMatcher(None, target, _normalize_token(lbl)).ratio()
        if ratio > best_ratio:
            best_ratio = ratio
            best_lbl = lbl

    if best_lbl is not None and best_ratio >= threshold:
        return (
            True,
            best_lbl,
            struct["kv_pairs"][best_lbl],
            f"Fuzzy difflib match ({best_ratio:.2f}) -> '{best_lbl}'",
        )

    return (
        False,
        None,
        None,
        f"Label '{source_label}' not found in document (best difflib={best_ratio:.2f})",
    )


_REGEX_DATE_IN_LINE = re.compile(
    r"(\d{4}[-/]\d{1,2}[-/]\d{1,2}"
    r"|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}"
    r"|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}"
    r"|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*,?\s+\d{4})",
    re.IGNORECASE,
)
_REGEX_CURRENCY_IN_LINE = re.compile(
    r"([+-]?(?:(?:Rs\.?|INR|USD|EUR|GBP)\s*|[$€£₹]\s*)?(?:\d{1,3}(?:,\s*\d{3})+|\d{1,3}(?:\.\d{3})+|\d+)(?:[.,]\d{1,2})?(?:\s*/-)?)",
    re.IGNORECASE,
)
_CRITICAL_LOCAL_FIELDS = {"grand_total", "total", "invoice_no", "receipt_no"}


def _extract_value_from_line(raw_value: str, expected_type: str) -> tuple[Any, bool]:
    """Extract and normalize a single field value using type-specific regex."""
    text = (raw_value or "").strip().lstrip(":-–— \t").strip()
    if not text:
        return None, False

    t = expected_type.lower().strip()
    if t == "number":
        m = _REGEX_CURRENCY_IN_LINE.search(text)
        candidate = m.group(1) if m else text
        parsed = normalize_currency_amount(candidate)
        return parsed, parsed is not None

    if t == "date":
        m = _REGEX_DATE_IN_LINE.search(text)
        candidate = m.group(1) if m else text
        iso = normalize_date_iso(candidate)
        return iso, iso is not None

    # String field: keep concise trimmed value on the same line
    cleaned = re.sub(r"\s+", " ", text).strip()
    return (cleaned, True) if cleaned else (None, False)


def extract_with_active_template(
    template: dict[str, Any],
    raw_text: str,
) -> dict[str, Any]:
    """Fast local Regex extraction for matched ``ACTIVE`` templates (skips LLM).

    Uses Part 1 synonym normalization + type-tailored regexes + arithmetic
    sanity check (``subtotal + tax ≈ grand_total``). Signals safe fallback to
    Gemini/Ollama if the document is empty/corrupted or critical fields fail.
    """
    t0 = time.perf_counter()
    struct = extract_document_structure(raw_text)
    field_rules = template.get("field_rules") or {}

    extracted_fields: dict[str, Any] = {}
    field_details: dict[str, dict[str, Any]] = {}
    missing_critical: list[str] = []

    for canonical_field, rule in field_rules.items():
        if isinstance(rule, dict):
            source_label = str(rule.get("source_label") or canonical_field)
            expected_type = str(rule.get("type") or "string").lower()
        else:
            source_label = str(rule)
            expected_type = "string"

        # Find matching line label (exact -> alias/Part 1 -> fuzzy difflib)
        found, matched_label, raw_val, match_note = _find_source_label_in_text(
            source_label, struct, raw_text
        )
        if not found or raw_val is None:
            # Scan raw lines using label + ':' / '-' / whitespace separator
            raw_val = None
            pat = re.compile(
                rf"^\s*{re.escape(source_label)}\s*[:\-–—\s]\s*(.+)$",
                re.IGNORECASE,
            )
            for line in struct["lines"]:
                lm = pat.match(line)
                if lm:
                    raw_val = lm.group(1)
                    matched_label = source_label
                    found = True
                    match_note = "Regex line match"
                    break

        value, ok = _extract_value_from_line(raw_val or "", expected_type) if found else (None, False)
        extracted_fields[canonical_field] = value
        norm_meta = normalize_label_with_meta(matched_label or source_label)
        field_details[canonical_field] = {
            "source_label": matched_label or source_label,
            "canonical_synonym": norm_meta["canonical"],
            "match_step": norm_meta["match_step"],
            "match_note": match_note,
            "type": expected_type,
            "extracted": value,
            "ok": ok,
        }

        if not ok and canonical_field in _CRITICAL_LOCAL_FIELDS:
            missing_critical.append(canonical_field)

    # Arithmetic sanity check (subtotal + tax ≈ grand_total / total)
    sub_val = extracted_fields.get("subtotal")
    tax_val = extracted_fields.get("tax")
    tot_val = (
        extracted_fields.get("grand_total")
        if extracted_fields.get("grand_total") is not None
        else extracted_fields.get("total")
    )
    arithmetic_check = check_arithmetic_consistency(
        subtotal=sub_val,
        tax=tax_val,
        total=tot_val,
    )

    is_empty = not (raw_text or "").strip() or len(struct["lines"]) == 0
    needs_llm_fallback = is_empty or len(missing_critical) > 0
    fallback_reason: str | None = None
    if is_empty:
        fallback_reason = "Document text is empty or corrupted."
    elif missing_critical:
        fallback_reason = (
            f"Critical field(s) failed regex extraction: {', '.join(missing_critical)}"
        )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    return {
        "extracted_fields": extracted_fields,
        "field_details": field_details,
        "arithmetic_check": arithmetic_check,
        "missing_critical_fields": missing_critical,
        "needs_llm_fallback": needs_llm_fallback,
        "fallback_reason": fallback_reason,
        "extraction_source": "local_template",
        "processing_time_ms": elapsed_ms,
    }


def verify_template_rules(
    template: dict[str, Any],
    raw_text: str,
    *,
    label_threshold: float = DEFAULT_LABEL_VERIFY_THRESHOLD,
) -> dict[str, Any]:
    """Verify every template rule exists in ``raw_text`` and matches its type."""
    struct = extract_document_structure(raw_text)
    field_rules = template.get("field_rules") or {}

    valid_rules: dict[str, dict[str, str]] = {}
    rejected_rules: list[dict[str, str]] = []
    extracted_values: dict[str, str | None] = {}

    for canonical_field, rule in field_rules.items():
        if isinstance(rule, dict):
            source_label = str(rule.get("source_label") or "")
            expected_type = str(rule.get("type") or "string").lower()
        else:
            source_label = str(rule)
            expected_type = "string"

        if expected_type not in ALLOWED_FIELD_TYPES:
            rejected_rules.append(
                {
                    "field": canonical_field,
                    "source_label": source_label,
                    "reason": f"Unsupported field type '{expected_type}'",
                }
            )
            continue

        found, matched_label, value, match_note = _find_source_label_in_text(
            source_label, struct, raw_text, threshold=label_threshold
        )
        if not found:
            rejected_rules.append(
                {
                    "field": canonical_field,
                    "source_label": source_label,
                    "reason": match_note,
                }
            )
            continue

        type_ok, type_note = _validate_value_type(value, expected_type)
        extracted_values[canonical_field] = value
        if not type_ok:
            rejected_rules.append(
                {
                    "field": canonical_field,
                    "source_label": matched_label or source_label,
                    "reason": f"Type mismatch for '{expected_type}': {type_note}",
                }
            )
            continue

        valid_rules[canonical_field] = {
            "source_label": source_label,
            "type": expected_type,
        }

    return {
        "valid_rules": valid_rules,
        "rejected_rules": rejected_rules,
        "extracted_values": extracted_values,
        "passed": len(rejected_rules) == 0 and len(valid_rules) > 0,
    }


def clear_ollama_health_cache() -> None:
    """Clear the in-memory Ollama availability cache (useful in tests)."""
    _OLLAMA_HEALTH_CACHE.clear()


def trim_text_for_llm(raw_text: str, *, header_lines: int = 60, max_chars: int = 4000) -> str:
    """Trim OCR text to header + key-value/total candidate lines for fast LLM drafts."""
    lines = [ln.strip() for ln in (raw_text or "").splitlines() if ln.strip()]
    selected: list[str] = []
    seen: set[str] = set()

    for idx, line in enumerate(lines):
        if idx < header_lines or ":" in line or _TOTAL_LINE_RE.search(line):
            key = line.lower()
            if key not in seen:
                seen.add(key)
                selected.append(line)

    trimmed = "\n".join(selected)
    return trimmed[:max_chars]


def check_ollama_version(
    ollama_host: str = DEFAULT_OLLAMA_HOST,
    timeout: float = OLLAMA_HEALTH_TIMEOUT_SECONDS,
    *,
    use_cache: bool = True,
    ttl_seconds: float = OLLAMA_HEALTH_CACHE_TTL_SECONDS,
) -> bool:
    """Cached connectivity check against ``${OLLAMA_HOST}/api/version``.

    Caches availability in memory for ``45`` seconds so repeated uploads do
    not stall waiting on connection timeouts when Ollama is offline.
    """
    host = ollama_host.rstrip("/")
    now = time.monotonic()
    if use_cache and host in _OLLAMA_HEALTH_CACHE:
        cached_at, cached_ok = _OLLAMA_HEALTH_CACHE[host]
        if now - cached_at < ttl_seconds:
            return cached_ok

    version_url = f"{host}/api/version"
    req = urllib.request.Request(version_url, method="GET")
    ok = False
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ok = 200 <= resp.status < 300
    except (urllib.error.URLError, TimeoutError, OSError):
        ok = False

    _OLLAMA_HEALTH_CACHE[host] = (now, ok)
    return ok


def check_ollama_status(
    tags_url: str = DEFAULT_OLLAMA_TAGS_URL,
    timeout: float = OLLAMA_HEALTH_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Check whether a local Ollama server is reachable and report LLM engine."""
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_configured = bool(gemini_key)
    gemini_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)
    provider = os.getenv("LLM_PROVIDER", DEFAULT_LLM_PROVIDER).strip().lower()
    host = re.sub(r"/api/tags/?$", "", tags_url).rstrip("/")

    # Use cached /api/version result first to avoid repeated timeout lag
    if not check_ollama_version(host, timeout=timeout):
        if gemini_configured and provider in {"auto", "gemini"}:
            return {
                "running": False,
                "active_engine": "gemini",
                "provider": provider,
                "gemini_configured": True,
                "gemini_model": gemini_model,
                "url": tags_url,
                "models": [],
                "message": f"Ollama offline — Gemini fallback ready ({gemini_model}).",
            }
        return {
            "running": False,
            "active_engine": "offline",
            "provider": provider,
            "gemini_configured": gemini_configured,
            "gemini_model": gemini_model,
            "url": tags_url,
            "models": [],
            "message": BOTH_LLM_OFFLINE_MSG if not gemini_configured else OLLAMA_OFFLINE_MSG,
        }

    req = urllib.request.Request(tags_url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            models = [m.get("name") for m in body.get("models", []) if m.get("name")]
            return {
                "running": True,
                "active_engine": "ollama",
                "provider": provider,
                "gemini_configured": gemini_configured,
                "gemini_model": gemini_model,
                "url": tags_url,
                "models": models,
                "message": f"Ollama online ({len(models)} model(s) available).",
            }
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        _OLLAMA_HEALTH_CACHE[host] = (time.monotonic(), False)
        return {
            "running": False,
            "active_engine": "gemini"
            if (gemini_configured and provider in {"auto", "gemini"})
            else "offline",
            "provider": provider,
            "gemini_configured": gemini_configured,
            "gemini_model": gemini_model,
            "url": tags_url,
            "models": [],
            "message": (
                f"Ollama offline — Gemini fallback ready ({gemini_model})."
                if (gemini_configured and provider in {"auto", "gemini"})
                else (BOTH_LLM_OFFLINE_MSG if not gemini_configured else OLLAMA_OFFLINE_MSG)
            ),
        }


def _build_draft_prompt(raw_text: str) -> str:
    trimmed = trim_text_for_llm(raw_text)
    return (
        "You are designing a reusable document extraction template. "
        "Return strict JSON ONLY matching the schema: template_id (snake_case string), "
        "headings (list of exact strings from document), "
        "labels (list of exact field labels from document), and "
        "field_rules (list of {field, source_label, type} where type is "
        "'string'|'number'|'date'). "
        "NEVER invent labels that do not appear in the document.\n\n"
        f"DOCUMENT:\n{trimmed}"
    )


def _normalize_proposal_rules(raw_rules: Any) -> dict[str, dict[str, str]]:
    """Accept either object map or list-of-rules schema from Gemini/Ollama."""
    normalized: dict[str, dict[str, str]] = {}
    if isinstance(raw_rules, dict):
        for field, rule in raw_rules.items():
            if isinstance(rule, dict):
                normalized[str(field)] = {
                    "source_label": str(rule.get("source_label") or ""),
                    "type": str(rule.get("type") or "string").lower(),
                }
            else:
                normalized[str(field)] = {
                    "source_label": str(rule),
                    "type": "string",
                }
    elif isinstance(raw_rules, list):
        for entry in raw_rules:
            if not isinstance(entry, dict):
                continue
            field = str(entry.get("field") or "").strip()
            source_label = str(entry.get("source_label") or "").strip()
            field_type = str(entry.get("type") or "string").lower()
            if field and source_label:
                normalized[field] = {
                    "source_label": source_label,
                    "type": field_type,
                }
    return normalized


def build_ollama_generate_payload(
    raw_text: str,
    *,
    model: str = DEFAULT_OLLAMA_MODEL,
    keep_alive: str | None = None,
) -> dict[str, Any]:
    """Build deterministic low-latency payload for Ollama ``/api/generate``."""
    return {
        "model": model,
        "prompt": _build_draft_prompt(raw_text),
        "keep_alive": keep_alive or os.getenv("OLLAMA_KEEP_ALIVE", DEFAULT_OLLAMA_KEEP_ALIVE),
        "stream": False,
        "options": {"temperature": 0},
        "format": OLLAMA_FORMAT_SCHEMA,
    }


def _default_ollama_call(
    raw_text: str,
    *,
    ollama_host: str = DEFAULT_OLLAMA_HOST,
    ollama_url: str | None = None,
    model: str = DEFAULT_OLLAMA_MODEL,
    timeout: float = 8.0,
) -> dict[str, Any]:
    target_url = ollama_url or f"{ollama_host.rstrip('/')}/api/generate"
    # Cached 45s /api/version check so offline Ollama fails immediately
    if not ollama_url and not check_ollama_version(
        ollama_host, timeout=min(timeout, OLLAMA_HEALTH_TIMEOUT_SECONDS)
    ):
        raise ConnectionError(f"Ollama unreachable at {ollama_host}/api/version")

    payload = json.dumps(
        build_ollama_generate_payload(raw_text, model=model)
    ).encode("utf-8")

    req = urllib.request.Request(
        target_url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        outer = json.loads(resp.read().decode("utf-8"))
    inner_text = outer.get("response", "{}")
    parsed = json.loads(inner_text)
    if not isinstance(parsed, dict):
        raise ValueError("Ollama JSON response was not an object.")
    return parsed


def _default_gemini_call(
    raw_text: str,
    *,
    api_key: str,
    model: str = DEFAULT_GEMINI_MODEL,
    timeout: float = 15.0,
) -> dict[str, Any]:
    """Call Gemini API using official ``google-genai`` SDK with strict JSON schema.

    Falls back to stdlib REST ``generateContent`` if ``google-genai`` is not
    installed in the current Python environment.
    """
    prompt = _build_draft_prompt(raw_text)
    json_schema: dict[str, Any] = {
        "type": "OBJECT",
        "properties": {
            "template_id": {"type": "STRING"},
            "headings": {"type": "ARRAY", "items": {"type": "STRING"}},
            "labels": {"type": "ARRAY", "items": {"type": "STRING"}},
            "field_rules": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "field": {"type": "STRING"},
                        "source_label": {"type": "STRING"},
                        "type": {"type": "STRING"},
                    },
                    "required": ["field", "source_label", "type"],
                },
            },
        },
        "required": ["template_id", "headings", "labels", "field_rules"],
    }

    try:
        from google import genai  # type: ignore[import-not-found]
        from google.genai import types  # type: ignore[import-not-found]
        from pydantic import BaseModel  # type: ignore[import-not-found]

        class _FieldRuleSchema(BaseModel):
            field: str
            source_label: str
            type: str

        class _TemplateDraftSchema(BaseModel):
            template_id: str
            headings: list[str]
            labels: list[str]
            field_rules: list[_FieldRuleSchema]

        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=_TemplateDraftSchema,
            ),
        )
        parsed = json.loads(response.text or "{}")
        if not isinstance(parsed, dict):
            raise ValueError("Gemini SDK JSON response was not an object.")
        return parsed
    except ImportError:
        # Clean stdlib REST fallback when google-genai SDK is not installed
        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:generateContent?key={api_key}"
        )
        payload = json.dumps(
            {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {
                    "responseMimeType": "application/json",
                    "responseSchema": json_schema,
                },
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            endpoint,
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            outer = json.loads(resp.read().decode("utf-8"))
        text = (
            outer.get("candidates", [{}])[0]
            .get("content", {})
            .get("parts", [{}])[0]
            .get("text", "{}")
        )
        parsed = json.loads(text)
        if not isinstance(parsed, dict):
            raise ValueError("Gemini REST JSON response was not an object.")
        return parsed


def draft_template_with_llm(
    raw_text: str,
    doc_metadata: dict[str, Any] | None = None,
    *,
    llm_provider: str | None = None,
    ollama_host: str | None = None,
    ollama_url: str | None = None,
    ollama_model: str | None = None,
    gemini_api_key: str | None = None,
    gemini_model: str | None = None,
    timeout: float = 8.0,
    ollama_fn: Callable[[str], dict[str, Any]] | None = None,
    gemini_fn: Callable[[str], dict[str, Any]] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Draft a template using Ollama first, falling back to Gemini API.

    Every suggested label and field data type is verified against ``raw_text``
    regardless of whether Ollama or Gemini produced the draft.
    """
    meta = doc_metadata or {}
    source_name = str(meta.get("source_name") or "unknown_doc")
    provider = (
        llm_provider
        or os.getenv("LLM_PROVIDER", DEFAULT_LLM_PROVIDER)
    ).strip().lower()
    host = (ollama_host or os.getenv("OLLAMA_HOST", DEFAULT_OLLAMA_HOST)).rstrip("/")
    o_model = ollama_model or os.getenv("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL)
    g_key = (
        gemini_api_key
        if gemini_api_key is not None
        else os.getenv("GEMINI_API_KEY", "").strip()
    )
    g_model = gemini_model or os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)

    struct = extract_document_structure(raw_text)
    signature = compute_layout_signature(struct["headings"], struct["labels"])

    proposal: dict[str, Any] | None = None
    created_by: str | None = None
    ollama_error: str | None = None
    gemini_error: str | None = None

    # 1. Try Ollama first when provider is `auto` or `ollama` (with 60s circuit breaker)
    if provider in {"auto", "ollama"}:
        if is_circuit_open("ollama"):
            ollama_error = "Ollama circuit breaker open (60s cooldown)."
        else:
            try:
                proposal = (
                    ollama_fn(raw_text)
                    if ollama_fn is not None
                    else _default_ollama_call(
                        raw_text,
                        ollama_host=host,
                        ollama_url=ollama_url,
                        model=o_model,
                        timeout=min(timeout, 8.0),
                    )
                )
                created_by = "ollama"
            except (
                urllib.error.URLError,
                ConnectionError,
                TimeoutError,
                OSError,
                json.JSONDecodeError,
                ValueError,
            ) as exc:
                ollama_error = str(exc)
                open_circuit("ollama")

    # 2. Fallback to Gemini API when Ollama failed (in auto mode) or provider == gemini
    if proposal is None and (
        provider == "gemini" or (provider == "auto" and g_key)
    ):
        if is_circuit_open("gemini"):
            gemini_error = "Gemini circuit breaker open (60s cooldown)."
        elif not g_key and gemini_fn is None:
            gemini_error = "GEMINI_API_KEY is not configured."
        else:
            try:
                if ollama_error:
                    print(
                        f"Ollama unreachable — falling back to Gemini API ({g_model})."
                    )
                proposal = (
                    gemini_fn(raw_text)
                    if gemini_fn is not None
                    else _default_gemini_call(
                        raw_text,
                        api_key=g_key,
                        model=g_model,
                        timeout=min(max(timeout, 8.0), 15.0),
                    )
                )
                created_by = "gemini"
            except (
                urllib.error.URLError,
                ConnectionError,
                TimeoutError,
                OSError,
                json.JSONDecodeError,
                ValueError,
                RuntimeError,
            ) as exc:
                gemini_error = str(exc)
                open_circuit("gemini")

    # 3. Graceful offline handling if neither engine succeeded
    if proposal is None or created_by is None:
        if not g_key and provider != "gemini":
            print(OLLAMA_OFFLINE_MSG)
        else:
            print(
                f"{BOTH_LLM_OFFLINE_MSG} "
                f"(ollama={ollama_error or 'skipped'}, gemini={gemini_error or 'skipped'})"
            )
        return None, {
            "ollama_offline": True,
            "gemini_configured": bool(g_key),
            "ollama_error": ollama_error,
            "gemini_error": gemini_error,
        }

    raw_id = str(proposal.get("template_id") or f"draft_{signature[:8]}")
    safe_id = (
        re.sub(r"[^a-z0-9_]+", "_", raw_id.lower()).strip("_")
        or f"draft_{signature[:8]}"
    )
    if not safe_id.startswith("tpl_"):
        safe_id = f"tpl_{safe_id}"

    candidate = {
        "template_id": safe_id,
        "status": "DRAFT",
        "headings": [str(h) for h in (proposal.get("headings") or struct["headings"])],
        "labels": [str(lbl) for lbl in (proposal.get("labels") or struct["labels"])],
        "field_rules": _normalize_proposal_rules(proposal.get("field_rules")),
        "layout_signature": signature,
        "created_from": source_name,
        "created_by": created_by,
        "reused_count": 0,
        "created_at": _utc_now(),
    }

    verification = verify_template_rules(candidate, raw_text)
    for rej in verification["rejected_rules"]:
        print(
            f"[template verify:{created_by}] Rejected '{rej['field']}' "
            f"(label='{rej['source_label']}'): {rej['reason']}"
        )

    candidate["field_rules"] = verification["valid_rules"]
    candidate["labels"] = sorted(
        {
            rule["source_label"]
            for rule in verification["valid_rules"].values()
            if rule.get("source_label")
        }
    ) or struct["labels"]
    if not candidate["field_rules"]:
        print(
            f"[template verify:{created_by}] No valid rules survived verification; "
            "skipping empty DRAFT save."
        )
        return None, verification

    print(
        f"[template draft] Created DRAFT '{candidate['template_id']}' "
        f"via {created_by} ({len(candidate['field_rules'])} verified field(s))."
    )
    return candidate, verification


def create_draft_with_ollama(
    raw_text: str,
    source_name: str = "unknown_doc",
    *,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    model: str = DEFAULT_OLLAMA_MODEL,
    timeout: float = 8.0,
    ollama_fn: Callable[[str], dict[str, Any]] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Backwards-compatible wrapper delegating to ``draft_template_with_llm``."""
    return draft_template_with_llm(
        raw_text,
        doc_metadata={"source_name": source_name},
        llm_provider="ollama",
        ollama_url=ollama_url,
        ollama_model=model,
        timeout=timeout,
        ollama_fn=ollama_fn,
    )


def process_document(
    raw_text: str,
    source_name: str = "unknown_doc",
    *,
    store_path: str | Path = DEFAULT_STORE_PATH,
    threshold: float = DEFAULT_MATCH_THRESHOLD,
    llm_provider: str | None = None,
    ollama_host: str | None = None,
    ollama_url: str | None = None,
    model: str | None = None,
    gemini_api_key: str | None = None,
    gemini_model: str | None = None,
    timeout: float = 8.0,
    ollama_fn: Callable[[str], dict[str, Any]] | None = None,
    gemini_fn: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Match, deduplicate/reuse, or draft a template for ``raw_text``.

    Guarantees that repeated documents sharing the same unmatched layout reuse
    a single ``DRAFT`` template (incrementing ``reused_count``) instead of
    invoking Ollama once per document.
    """
    t_start = time.perf_counter()
    struct = extract_document_structure(raw_text)
    doc_sig = compute_layout_signature(struct["headings"], struct["labels"])

    # In-memory deduplication lock keyed by layout fingerprint so concurrent
    # uploads of the same unseen layout trigger only 1 LLM draft call.
    with _get_layout_lock(doc_sig):
        templates = load_store(store_path)

        # 1. Check ACTIVE templates first (O(1) hash fast-path, then difflib)
        matched, score = match_template(
            raw_text,
            templates,
            threshold=threshold,
            include_drafts=False,
        )
        if matched is not None:
            local_ext = extract_with_active_template(matched, raw_text)
            if not local_ext["needs_llm_fallback"]:
                matched["reused_count"] = int(matched.get("reused_count", 0)) + 1
                verification = verify_template_rules(matched, raw_text)
                save_store(templates, store_path)
                elapsed_ms = round((time.perf_counter() - t_start) * 1000.0, 3)
                return {
                    "action": "MATCHED_ACTIVE",
                    "template_id": matched["template_id"],
                    "status": "ACTIVE",
                    "extraction_source": "local_template",
                    "llm_called": False,
                    "processing_time_ms": elapsed_ms,
                    "match_score": score,
                    "reused_count": matched["reused_count"],
                    "layout_signature": matched.get("layout_signature"),
                    "extracted_fields": local_ext["extracted_fields"],
                    "arithmetic_check": local_ext["arithmetic_check"],
                    "verification": verification,
                }
            # Critical field(s) failed regex extraction — fall through safely to LLM
            print(
                f"[template local] Safe LLM fallback for '{matched['template_id']}': "
                f"{local_ext['fallback_reason']}"
            )

        # 2. Deduplicate / reuse existing DRAFT template before calling LLM
        for tpl in templates:
            if (
                str(tpl.get("status") or "").upper() == "DRAFT"
                and tpl.get("layout_signature") == doc_sig
            ):
                tpl["reused_count"] = int(tpl.get("reused_count", 0)) + 1
                verification = verify_template_rules(tpl, raw_text)
                save_store(templates, store_path)
                return {
                    "action": "REUSED_DRAFT",
                    "template_id": tpl["template_id"],
                    "status": "DRAFT",
                    "match_score": 1.0,
                    "reused_count": tpl["reused_count"],
                    "layout_signature": doc_sig,
                    "verification": verification,
                }

        draft_match, draft_score = match_template(
            raw_text,
            [t for t in templates if str(t.get("status") or "").upper() == "DRAFT"],
            threshold=threshold,
            include_drafts=True,
        )
        if draft_match is not None:
            draft_match["reused_count"] = int(draft_match.get("reused_count", 0)) + 1
            verification = verify_template_rules(draft_match, raw_text)
            save_store(templates, store_path)
            return {
                "action": "REUSED_DRAFT",
                "template_id": draft_match["template_id"],
                "status": "DRAFT",
                "match_score": draft_score,
                "reused_count": draft_match["reused_count"],
                "layout_signature": draft_match.get("layout_signature"),
                "verification": verification,
            }

        # 3. No ACTIVE or DRAFT matched — draft via Ollama first, Gemini fallback
        new_draft, verification = draft_template_with_llm(
            raw_text,
            doc_metadata={"source_name": source_name},
            llm_provider=llm_provider,
            ollama_host=ollama_host,
            ollama_url=ollama_url,
            ollama_model=model,
            gemini_api_key=gemini_api_key,
            gemini_model=gemini_model,
            timeout=timeout,
            ollama_fn=ollama_fn,
            gemini_fn=gemini_fn,
        )
        if new_draft is None:
            is_offline = bool((verification or {}).get("ollama_offline"))
            if is_offline:
                pending_existing = next(
                    (
                        t
                        for t in templates
                        if str(t.get("status") or "").upper() == "PENDING_TEMPLATE"
                        and t.get("layout_signature") == doc_sig
                    ),
                    None,
                )
                if pending_existing is not None:
                    pending_existing["reused_count"] = (
                        int(pending_existing.get("reused_count", 0)) + 1
                    )
                    save_store(templates, store_path)
                    return {
                        "action": "OLLAMA_UNAVAILABLE",
                        "template_id": pending_existing["template_id"],
                        "status": "PENDING_TEMPLATE",
                        "created_by": pending_existing.get("created_by"),
                        "match_score": 1.0,
                        "reused_count": pending_existing["reused_count"],
                        "layout_signature": doc_sig,
                        "verification": verification,
                    }

                pending_entry = {
                    "template_id": f"pending_{doc_sig[:8]}",
                    "status": "PENDING_TEMPLATE",
                    "headings": struct["headings"],
                    "labels": struct["labels"],
                    "field_rules": {},
                    "layout_signature": doc_sig,
                    "heading_hash": compute_heading_hash(struct["headings"]),
                    "created_from": source_name,
                    "created_by": "offline_queue",
                    "reused_count": 0,
                    "created_at": _utc_now(),
                }
                templates.append(pending_entry)
                save_store(templates, store_path)
                return {
                    "action": "OLLAMA_UNAVAILABLE",
                    "template_id": pending_entry["template_id"],
                    "status": "PENDING_TEMPLATE",
                    "created_by": "offline_queue",
                    "match_score": draft_score,
                    "reused_count": 0,
                    "layout_signature": doc_sig,
                    "verification": verification,
                }

            return {
                "action": "DRAFT_REJECTED",
                "template_id": None,
                "status": None,
                "created_by": None,
                "match_score": draft_score,
                "reused_count": 0,
                "layout_signature": doc_sig,
                "verification": verification,
            }

        new_draft["heading_hash"] = compute_heading_hash(new_draft.get("headings") or struct["headings"])

        # Replace any matching PENDING_TEMPLATE placeholder once real DRAFT is created
        templates = [
            t
            for t in templates
            if not (
                str(t.get("status") or "").upper() == "PENDING_TEMPLATE"
                and t.get("layout_signature") == doc_sig
            )
        ]

        existing_ids = {t.get("template_id") for t in templates}
        if new_draft["template_id"] in existing_ids:
            new_draft["template_id"] = f"{new_draft['template_id']}_{doc_sig[:6]}"

        templates.append(new_draft)
        save_store(templates, store_path)
        elapsed_ms = round((time.perf_counter() - t_start) * 1000.0, 3)
        return {
            "action": "CREATED_DRAFT",
            "template_id": new_draft["template_id"],
            "status": "DRAFT",
            "created_by": new_draft.get("created_by"),
            "extraction_source": new_draft.get("created_by"),
            "llm_called": True,
            "processing_time_ms": elapsed_ms,
            "match_score": 1.0,
            "reused_count": 0,
            "layout_signature": new_draft["layout_signature"],
            "verification": verification,
        }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="NEXORA Week 3 Task 4 — Dynamic Template Engine (Ollama)"
    )
    parser.add_argument(
        "--store",
        default=str(DEFAULT_STORE_PATH),
        help="Path to JSON template store",
    )
    parser.add_argument("--status", action="store_true", help="Check local Ollama status")
    parser.add_argument("--list", action="store_true", help="List saved templates")
    args = parser.parse_args()

    if args.status:
        print(json.dumps(check_ollama_status(), indent=2))
        return

    if args.list:
        templates = load_store(args.store)
        if not templates:
            print("No templates found in store.")
            return
        for t in templates:
            print(
                f"{t['template_id']:36} | {t['status']:6} | "
                f"reused={t.get('reused_count', 0):3} | sig={t.get('layout_signature', '')}"
            )
        return

    parser.print_help()


if __name__ == "__main__":
    main()
