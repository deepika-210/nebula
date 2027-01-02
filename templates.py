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
import difflib
import hashlib
import json
import os
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

DEFAULT_STORE_PATH = Path(__file__).resolve().parent / "templates" / "store.json"
DEFAULT_OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434/api/generate")
DEFAULT_OLLAMA_TAGS_URL = os.getenv(
    "OLLAMA_TAGS_URL", "http://localhost:11434/api/tags"
)
DEFAULT_OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")
DEFAULT_MATCH_THRESHOLD = 0.72
DEFAULT_LABEL_VERIFY_THRESHOLD = 0.78

OLLAMA_OFFLINE_MSG = (
    "Ollama is not running — skipping draft generation; "
    "ACTIVE templates continue to work."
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


def load_store(store_path: str | Path = DEFAULT_STORE_PATH) -> list[dict[str, Any]]:
    """Load templates from JSON store, returning an empty list if absent."""
    path = Path(store_path)
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return data
        if isinstance(data, dict) and isinstance(data.get("templates"), list):
            return data["templates"]
        return []
    except (json.JSONDecodeError, OSError):
        return []


def save_store(
    templates: list[dict[str, Any]],
    store_path: str | Path = DEFAULT_STORE_PATH,
) -> None:
    """Atomically write template list to ``store_path``."""
    path = Path(store_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(".json.tmp")
    payload = json.dumps(templates, indent=2, ensure_ascii=False) + "\n"
    tmp_path.write_text(payload, encoding="utf-8")
    tmp_path.replace(path)


def extract_document_structure(raw_text: str) -> dict[str, Any]:
    """Extract headings, ``Label: Value`` pairs, and labels from raw text."""
    lines = [ln.strip() for ln in (raw_text or "").splitlines() if ln.strip()]
    headings: list[str] = []
    labels: list[str] = []
    kv_pairs: dict[str, str] = {}

    for idx, line in enumerate(lines):
        # Explicit key-value separator (`Label: Value` or `Label = Value`)
        m = re.match(r"^([A-Za-z][A-Za-z0-9\s/#&().-]{1,42}?)\s*[:=]\s*(.*)$", line)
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

    best_active: tuple[dict[str, Any] | None, float] = (None, 0.0)
    best_draft: tuple[dict[str, Any] | None, float] = (None, 0.0)

    for tpl in templates:
        status = str(tpl.get("status") or "").upper()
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
        compact = re.sub(r"\s+", " ", v)
        if _NUMBER_RE.match(compact):
            return True, "Valid number"
        # Allow numbers prefixed by currency symbol or words like 'INR 1200'
        stripped = re.sub(r"^(?:INR|USD|EUR|GBP|Rs\.?)\s*", "", compact, flags=re.I)
        if _NUMBER_RE.match(stripped):
            return True, "Valid number"
        return False, f"Value '{v}' is not a valid number"

    if t == "date":
        if any(pat.match(v) for pat in _DATE_PATTERNS):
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


def check_ollama_status(
    tags_url: str = DEFAULT_OLLAMA_TAGS_URL,
    timeout: float = 1.5,
) -> dict[str, Any]:
    """Check whether a local Ollama server is reachable."""
    req = urllib.request.Request(tags_url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            models = [m.get("name") for m in body.get("models", []) if m.get("name")]
            return {
                "running": True,
                "url": tags_url,
                "models": models,
                "message": f"Ollama online ({len(models)} model(s) available).",
            }
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        return {
            "running": False,
            "url": tags_url,
            "models": [],
            "message": OLLAMA_OFFLINE_MSG,
        }


def _default_ollama_call(
    raw_text: str,
    *,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    model: str = DEFAULT_OLLAMA_MODEL,
    timeout: float = 8.0,
) -> dict[str, Any]:
    prompt = (
        "You are designing a reusable document extraction template. "
        "Return strict JSON ONLY with keys: template_id (snake_case string), "
        "headings (list of exact strings from document), "
        "labels (list of exact field labels from document), and "
        "field_rules (object mapping canonical field name -> "
        '{"source_label": exact label in document, "type": "string"|"number"|"date"}). '
        "NEVER invent labels that do not appear in the document.\n\n"
        f"DOCUMENT:\n{raw_text[:4000]}"
    )
    payload = json.dumps(
        {
            "model": model,
            "prompt": prompt,
            "format": "json",
            "stream": False,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        ollama_url,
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


def create_draft_with_ollama(
    raw_text: str,
    source_name: str = "unknown_doc",
    *,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    model: str = DEFAULT_OLLAMA_MODEL,
    timeout: float = 8.0,
    ollama_fn: Callable[[str], dict[str, Any]] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Ask local Ollama to draft a template, then verify every suggested rule.

    Returns ``(draft_template, verification_report)``. If Ollama is offline or
    times out, prints a clear fallback message and returns ``(None, None)``
    without raising.
    """
    struct = extract_document_structure(raw_text)
    signature = compute_layout_signature(struct["headings"], struct["labels"])

    try:
        proposal = (
            ollama_fn(raw_text)
            if ollama_fn is not None
            else _default_ollama_call(
                raw_text,
                ollama_url=ollama_url,
                model=model,
                timeout=timeout,
            )
        )
    except (
        urllib.error.URLError,
        ConnectionError,
        TimeoutError,
        OSError,
        json.JSONDecodeError,
        ValueError,
    ) as exc:
        print(OLLAMA_OFFLINE_MSG)
        return None, {"error": str(exc), "ollama_offline": True}

    raw_id = str(proposal.get("template_id") or f"draft_{signature[:8]}")
    safe_id = re.sub(r"[^a-z0-9_]+", "_", raw_id.lower()).strip("_") or f"draft_{signature[:8]}"
    if not safe_id.startswith("tpl_"):
        safe_id = f"tpl_{safe_id}"

    candidate = {
        "template_id": safe_id,
        "status": "DRAFT",
        "headings": [str(h) for h in (proposal.get("headings") or struct["headings"])],
        "labels": [str(lbl) for lbl in (proposal.get("labels") or struct["labels"])],
        "field_rules": proposal.get("field_rules") or {},
        "layout_signature": signature,
        "created_from": source_name,
        "reused_count": 0,
        "created_at": _utc_now(),
    }

    verification = verify_template_rules(candidate, raw_text)
    for rej in verification["rejected_rules"]:
        print(
            f"[template verify] Rejected '{rej['field']}' "
            f"(label='{rej['source_label']}'): {rej['reason']}"
        )

    # Keep only verified rules in the saved DRAFT template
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
            "[template verify] No valid rules survived verification; "
            "skipping empty DRAFT save."
        )
        return None, verification

    return candidate, verification


def process_document(
    raw_text: str,
    source_name: str = "unknown_doc",
    *,
    store_path: str | Path = DEFAULT_STORE_PATH,
    threshold: float = DEFAULT_MATCH_THRESHOLD,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    model: str = DEFAULT_OLLAMA_MODEL,
    timeout: float = 8.0,
    ollama_fn: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Match, deduplicate/reuse, or draft a template for ``raw_text``.

    Guarantees that repeated documents sharing the same unmatched layout reuse
    a single ``DRAFT`` template (incrementing ``reused_count``) instead of
    invoking Ollama once per document.
    """
    templates = load_store(store_path)
    struct = extract_document_structure(raw_text)
    doc_sig = compute_layout_signature(struct["headings"], struct["labels"])

    # 1. Check ACTIVE templates first via difflib
    matched, score = match_template(
        raw_text,
        templates,
        threshold=threshold,
        include_drafts=False,
    )
    if matched is not None:
        matched["reused_count"] = int(matched.get("reused_count", 0)) + 1
        verification = verify_template_rules(matched, raw_text)
        save_store(templates, store_path)
        return {
            "action": "MATCHED_ACTIVE",
            "template_id": matched["template_id"],
            "status": "ACTIVE",
            "match_score": score,
            "reused_count": matched["reused_count"],
            "layout_signature": matched.get("layout_signature"),
            "verification": verification,
        }

    # 2. Deduplicate / reuse existing DRAFT template before calling Ollama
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

    # 3. No ACTIVE or DRAFT matched — ask local Ollama once
    new_draft, verification = create_draft_with_ollama(
        raw_text,
        source_name=source_name,
        ollama_url=ollama_url,
        model=model,
        timeout=timeout,
        ollama_fn=ollama_fn,
    )
    if new_draft is None:
        return {
            "action": "OLLAMA_UNAVAILABLE"
            if (verification or {}).get("ollama_offline")
            else "DRAFT_REJECTED",
            "template_id": None,
            "status": None,
            "match_score": draft_score,
            "reused_count": 0,
            "layout_signature": doc_sig,
            "verification": verification,
        }

    # Ensure unique template_id if slug already exists
    existing_ids = {t.get("template_id") for t in templates}
    if new_draft["template_id"] in existing_ids:
        new_draft["template_id"] = f"{new_draft['template_id']}_{doc_sig[:6]}"

    templates.append(new_draft)
    save_store(templates, store_path)
    return {
        "action": "CREATED_DRAFT",
        "template_id": new_draft["template_id"],
        "status": "DRAFT",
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
