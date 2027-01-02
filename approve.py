"""Human CLI approval tool for DRAFT templates (Week 3 Task 4).

Usage:
    python approve.py <template_id>
    python approve.py <template_id> --samples doc1.txt doc2.txt doc3.txt
    python approve.py <template_id> --yes

Reminder: Keep 1 document layout hidden during development and validate each
approved template on at least 5 unseen labelled documents before relying on it
in production.
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

from templates import (
    DEFAULT_STORE_PATH,
    load_store,
    save_store,
    verify_template_rules,
)

DEFAULT_SAMPLES_DIR = Path(__file__).resolve().parent / "templates" / "samples"


def _discover_samples(template_id: str, explicit: list[str] | None) -> list[Path]:
    if explicit:
        return [Path(p) for p in explicit if Path(p).exists()]

    tpl_dir = DEFAULT_SAMPLES_DIR / template_id
    if tpl_dir.is_dir():
        files = sorted(p for p in tpl_dir.iterdir() if p.is_file() and p.suffix.lower() in {".txt", ".md"})
        if files:
            return files[:3]

    if DEFAULT_SAMPLES_DIR.is_dir():
        files = sorted(
            p for p in DEFAULT_SAMPLES_DIR.iterdir() if p.is_file() and p.suffix.lower() in {".txt", ".md"}
        )
        return files[:3]

    return []


def approve_template(
    template_id: str,
    *,
    store_path: str | Path = DEFAULT_STORE_PATH,
    sample_paths: list[str] | None = None,
    auto_yes: bool = False,
    input_fn=input,
) -> int:
    templates = load_store(store_path)
    target = next((t for t in templates if t.get("template_id") == template_id), None)

    if target is None:
        print(f"Error: Template '{template_id}' not found in {store_path}.")
        return 1

    print("=" * 68)
    print(f"Template ID : {target['template_id']}")
    print(f"Status      : {target.get('status')}")
    print(f"Signature   : {target.get('layout_signature')}")
    print(f"Created From: {target.get('created_from')}")
    print(f"Reused Count: {target.get('reused_count', 0)}")
    print("=" * 68)

    if str(target.get("status") or "").upper() == "ACTIVE":
        print(f"Template '{template_id}' is already ACTIVE.")
        return 0

    samples = _discover_samples(template_id, sample_paths)
    if not samples:
        print(
            "Warning: No sample documents found. Pass --samples <file1> <file2> "
            f"or add .txt files under {DEFAULT_SAMPLES_DIR / template_id}."
        )
    else:
        print(f"\nTesting extraction rules against {len(samples)} sample document(s):\n")
        for idx, sp in enumerate(samples, start=1):
            raw = sp.read_text(encoding="utf-8", errors="replace")
            report = verify_template_rules(target, raw)
            badge = "PASS" if report["passed"] else "FAIL"
            print(f"[{idx}] {sp.name} — {badge}")
            for field, val in report["extracted_values"].items():
                print(f"    - {field}: {val!r}")
            for rej in report["rejected_rules"]:
                print(f"    ! REJECTED {rej['field']} ({rej['source_label']}): {rej['reason']}")
            print()

    print(
        "NOTE: Keep 1 document layout hidden during development and validate "
        "each approved template on at least 5 unseen labelled documents."
    )

    if auto_yes:
        choice = "y"
    else:
        choice = input_fn(
            f"\nFlip '{template_id}' from DRAFT -> ACTIVE? (y/n): "
        ).strip().lower()

    if choice in {"y", "yes"}:
        target["status"] = "ACTIVE"
        target["approved_at"] = datetime.now(timezone.utc).isoformat()
        save_store(templates, store_path)
        print(f"Approved: '{template_id}' is now ACTIVE in {store_path}.")
        return 0

    print(f"Cancelled: '{template_id}' remains DRAFT.")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Human CLI approval tool for DRAFT dynamic templates."
    )
    parser.add_argument("template_id", help="Template ID to review and approve")
    parser.add_argument(
        "--samples",
        nargs="+",
        help="Paths to 2-3 sample text documents to test extraction rules against",
    )
    parser.add_argument(
        "--store",
        default=str(DEFAULT_STORE_PATH),
        help="Path to templates JSON store (default: templates/store.json)",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Skip interactive prompt and approve immediately",
    )
    args = parser.parse_args()
    sys.exit(
        approve_template(
            args.template_id,
            store_path=args.store,
            sample_paths=args.samples,
            auto_yes=args.yes,
        )
    )


if __name__ == "__main__":
    main()
