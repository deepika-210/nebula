"""Part 1: Local synonym & label normalization with 3-step lookup.

Maps common invoice/receipt label variants to canonical field keys using:
  1. Exact normalized match
  2. Partial / substring match (longest synonym first)
  3. Typo-tolerant fuzzy match via ``difflib.get_close_matches(..., cutoff=0.78)``

Only returns ``None`` when all 3 local steps miss, signaling that the caller
should fall back to an LLM (Ollama / Gemini).
"""

from __future__ import annotations

import difflib
import re
from typing import Any

SYNONYM_MAP: dict[str, list[str]] = {
    "grand_total": [
        "net payable",
        "amount due",
        "balance due",
        "total (inr)",
        "total due",
        "total paid",
        "grand total",
        "final amount",
        "payable amount",
        "printed grand total",
        "printed total",
        "amount charged",
        "final total",
        "total amount",
        "total",
    ],
    "subtotal": [
        "sub total",
        "sub-total",
        "amount before tax",
        "taxable amount",
        "gross amount",
        "combined subtotal",
        "items subtotal",
        "net subtotal",
        "subtotal",
    ],
    "tax": [
        "tax (18%)",
        "total tax",
        "sales tax",
        "tax gst",
        "cgst",
        "sgst",
        "igst",
        "gst",
        "vat",
        "tax",
    ],
    "invoice_no": [
        "invoice number",
        "receipt number",
        "invoice no",
        "receipt no",
        "order id",
        "inv no",
        "bill no",
        "ref no",
    ],
    "due_date": [
        "payment due",
        "valid until",
        "expiry date",
        "last date",
        "due date",
        "pay by",
        "due on",
    ],
    "issue_date": [
        "date of issue",
        "invoice date",
        "receipt date",
        "issue date",
        "bill date",
        "dated",
        "date",
    ],
}


def _clean(text: str) -> str:
    """Lowercase and strip punctuation/extra whitespace."""
    cleaned = re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


# Precompute normalized lookup tables once at import time
_EXACT_LOOKUP: dict[str, str] = {}
_PARTIAL_CANDIDATES: list[tuple[str, str]] = []
_ALL_NORMALIZED_SYNONYMS: list[str] = []

for _canonical, _synonyms in SYNONYM_MAP.items():
    for _syn in _synonyms:
        _norm = _clean(_syn)
        if not _norm:
            continue
        _EXACT_LOOKUP.setdefault(_norm, _canonical)
        _PARTIAL_CANDIDATES.append((_norm, _canonical))
        _ALL_NORMALIZED_SYNONYMS.append(_norm)

# Also allow canonical names themselves as exact hits
for _canonical in SYNONYM_MAP:
    _norm_canon = _clean(_canonical)
    _EXACT_LOOKUP.setdefault(_norm_canon, _canonical)

# Sort longest-first so "amount before tax" beats "tax" on partial substring checks
_PARTIAL_CANDIDATES.sort(key=lambda pair: len(pair[0]), reverse=True)
_ALL_NORMALIZED_SYNONYMS = sorted(set(_ALL_NORMALIZED_SYNONYMS))


def normalize_label_with_meta(
    raw_label: str,
    *,
    cutoff: float = 0.78,
) -> dict[str, Any]:
    """Run the 3-step local label lookup and return canonical key + match step."""
    cleaned = _clean(raw_label)
    if not cleaned:
        return {"canonical": None, "match_step": "none", "matched_synonym": None}

    # Step 1: Exact normalized match (also try stripping trailing percentage e.g. "tax 18")
    if cleaned in _EXACT_LOOKUP:
        return {
            "canonical": _EXACT_LOOKUP[cleaned],
            "match_step": "exact",
            "matched_synonym": cleaned,
        }
    stripped_pct = re.sub(r"\s+\d+(?:\.\d+)?$", "", cleaned).strip()
    if stripped_pct in _EXACT_LOOKUP:
        return {
            "canonical": _EXACT_LOOKUP[stripped_pct],
            "match_step": "exact",
            "matched_synonym": stripped_pct,
        }

    # Step 2: Partial / substring match (longest synonym first, word-boundary safe)
    for syn_norm, canonical in _PARTIAL_CANDIDATES:
        if len(syn_norm) < 3:
            continue
        if re.search(rf"(?<!\w){re.escape(syn_norm)}(?!\w)", cleaned):
            return {
                "canonical": canonical,
                "match_step": "partial",
                "matched_synonym": syn_norm,
            }

    # Step 3: Typo-tolerant fuzzy match via difflib
    matches = difflib.get_close_matches(
        cleaned,
        _ALL_NORMALIZED_SYNONYMS,
        n=1,
        cutoff=cutoff,
    )
    if matches:
        best = matches[0]
        return {
            "canonical": _EXACT_LOOKUP[best],
            "match_step": "fuzzy",
            "matched_synonym": best,
        }

    return {"canonical": None, "match_step": "none", "matched_synonym": None}


def normalize_label(raw_label: str, *, cutoff: float = 0.78) -> str | None:
    """Return canonical field key using exact -> partial -> fuzzy lookup, else ``None``."""
    return normalize_label_with_meta(raw_label, cutoff=cutoff)["canonical"]
