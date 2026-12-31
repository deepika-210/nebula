"""Generate 500 deterministic fictional test documents for batch stress testing.

Mix across 500 files:
- 400 clean valid invoices / fee receipts / retail receipts / POs (AUTO_ACCEPT)
-  40 clear samples with wrong totals (NEEDS_HUMAN_REVIEW, MATH_SUBTOTAL_TAX_TOTAL)
-  25 ambiguous template matches (NEEDS_HUMAN_REVIEW, mixed markers)
-  20 exact duplicates of earlier valid files (DUPLICATE_SKIPPED)
-  15 corrupted / bad / unsupported files (FAILED)

Usage:
    python scripts/generate_500_docs.py --out data/batch_500
"""

from __future__ import annotations

import argparse
import json
import random
from io import BytesIO
from pathlib import Path

MERCHANTS = [
    "Apex Cloud Systems Pvt Ltd",
    "Northstar Academic Trust",
    "BlueLeaf Office Supplies",
    "Meridian Logistics Corp",
    "Solstice Medical Billing",
    "Crestview Retail Mart",
    "Horizon Engineering Works",
    "Silverline Telecom Ltd",
]


def build_text_pdf_bytes(lines: list[str]) -> bytes:
    """Create a valid minimal single-page PDF containing selectable embedded text."""
    ops: list[str] = []
    y = 750
    for line in lines:
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        ops.append(f"BT /F1 11 Tf 48 {y} Td ({safe}) Tj ET")
        y -= 18
    stream = "\n".join(ops).encode("latin-1", errors="replace")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        (
            f"5 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("latin-1")
            + stream
            + b"\nendstream\nendobj\n"
        ),
    ]

    buf = BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(buf.tell())
        buf.write(obj)
    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    buf.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buf.write(f"{offset:010d} 00000 n \n".encode("latin-1"))
    buf.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    )
    return buf.getvalue()


def _valid_lines(idx: int, rng: random.Random) -> list[str]:
    merchant = MERCHANTS[idx % len(MERCHANTS)]
    subtotal = float(rng.randint(500, 15000))
    tax = round(subtotal * 0.18, 2)
    total = round(subtotal + tax, 2)
    day = (idx % 28) + 1
    due_day = min(28, day + 7)
    kind = idx % 3
    if kind == 0:
        header = [
            "TAX INVOICE",
            merchant,
            f"Invoice Number: INV-2026-{idx:04d}",
            "Bill To: Fictional Client Holdings",
            f"Date: 2026-11-{day:02d}",
            f"Due Date: 2026-11-{due_day:02d}",
        ]
    elif kind == 1:
        header = [
            "FEE RECEIPT",
            merchant,
            f"Receipt No: FEE-2026-{idx:04d}",
            f"Student Name: Learner {idx:03d}",
            f"Roll Number: NR-{idx:04d}",
            "Semester: Fall 2026",
            f"Date: 2026-11-{day:02d}",
        ]
    else:
        header = [
            "PURCHASE ORDER",
            merchant,
            f"PO Number: PO-2026-{idx:04d}",
            "Ship To: Central Warehouse B",
            f"Vendor Code: VND-{idx % 90 + 10}",
            f"Date: 2026-11-{day:02d}",
        ]
    return header + [
        f"SUBTOTAL: INR {subtotal:.2f}",
        f"TAX (GST 18%): INR {tax:.2f}",
        f"TOTAL: INR {total:.2f}",
    ]


def _wrong_total_lines(idx: int, rng: random.Random) -> list[str]:
    merchant = MERCHANTS[idx % len(MERCHANTS)]
    subtotal = float(rng.randint(1000, 10000))
    tax = round(subtotal * 0.18, 2)
    wrong_total = round(subtotal + tax + rng.choice([-250.0, 175.0, 500.0]), 2)
    day = (idx % 28) + 1
    return [
        "TAX INVOICE",
        merchant,
        f"Invoice Number: BAD-MATH-{idx:04d}",
        "Bill To: Fictional Audit Account",
        f"Date: 2026-11-{day:02d}",
        f"SUBTOTAL: INR {subtotal:.2f}",
        f"TAX: INR {tax:.2f}",
        f"TOTAL: INR {wrong_total:.2f}",
    ]


def _ambiguous_lines(idx: int, rng: random.Random) -> list[str]:
    merchant = MERCHANTS[idx % len(MERCHANTS)]
    subtotal = float(rng.randint(800, 5000))
    tax = round(subtotal * 0.10, 2)
    total = round(subtotal + tax, 2)
    day = (idx % 28) + 1
    return [
        "TAX INVOICE / FEE RECEIPT",
        merchant,
        f"Invoice No: AMB-{idx:04d}",
        "Bill To: Student Services Dept",
        f"Roll Number: NR-{idx:04d}",
        f"Date: 2026-11-{day:02d}",
        f"SUBTOTAL: INR {subtotal:.2f}",
        f"TAX: INR {tax:.2f}",
        f"TOTAL: INR {total:.2f}",
    ]


def generate_dataset(out_dir: Path, seed: int = 42) -> dict[str, int]:
    """Generate 500 fictional test documents and return category counts."""
    rng = random.Random(seed)
    out_dir.mkdir(parents=True, exist_ok=True)

    counts = {
        "valid": 0,
        "wrong_total": 0,
        "ambiguous_template": 0,
        "duplicate": 0,
        "corrupted": 0,
    }
    valid_bytes_pool: list[bytes] = []

    for i in range(1, 401):
        data = build_text_pdf_bytes(_valid_lines(i, rng))
        valid_bytes_pool.append(data)
        (out_dir / f"doc_{i:03d}_valid.pdf").write_bytes(data)
        counts["valid"] += 1

    for i in range(401, 441):
        data = build_text_pdf_bytes(_wrong_total_lines(i, rng))
        (out_dir / f"doc_{i:03d}_wrong_total.pdf").write_bytes(data)
        counts["wrong_total"] += 1

    for i in range(441, 466):
        data = build_text_pdf_bytes(_ambiguous_lines(i, rng))
        (out_dir / f"doc_{i:03d}_ambiguous.pdf").write_bytes(data)
        counts["ambiguous_template"] += 1

    for j, i in enumerate(range(466, 486)):
        dup_bytes = valid_bytes_pool[j]
        (out_dir / f"doc_{i:03d}_duplicate.pdf").write_bytes(dup_bytes)
        counts["duplicate"] += 1

    for j, i in enumerate(range(486, 501)):
        mod = j % 4
        if mod == 0:
            (out_dir / f"doc_{i:03d}_empty.pdf").write_bytes(b"")
        elif mod == 1:
            (out_dir / f"doc_{i:03d}_bad_header.pdf").write_text("CORRUPTED NOT A PDF", encoding="utf-8")
        elif mod == 2:
            (out_dir / f"doc_{i:03d}_truncated.pdf").write_bytes(b"%PDF-1.4\n1 0 obj\n<< /Truncated")
        else:
            (out_dir / f"doc_{i:03d}_unsupported.txt").write_text("unsupported note", encoding="utf-8")
        counts["corrupted"] += 1

    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate 500 fictional test documents for batch stress testing.")
    parser.add_argument("--out", default="data/batch_500", help="Output folder (default: data/batch_500)")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed")
    args = parser.parse_args()

    out_dir = Path(args.out)
    counts = generate_dataset(out_dir, seed=args.seed)
    print(json.dumps({"output_dir": str(out_dir), "total": sum(counts.values()), "counts": counts}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
