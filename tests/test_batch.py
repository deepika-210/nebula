"""Parametrized unit and edge-case tests for batch processing (batch.py)."""

from __future__ import annotations

import sys
from io import BytesIO
from pathlib import Path

import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "src"
for p in (str(ROOT_DIR), str(SRC_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from batch import run_batch
from batch_store import get_failed_jobs, init_db
from process_record import process_record


def _make_text_pdf(lines: list[str]) -> bytes:
    """Create a valid minimal single-page PDF with selectable text."""
    ops: list[str] = []
    y = 750
    for line in lines:
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        ops.append(f"BT /F1 11 Tf 48 {y} Td ({safe}) Tj ET")
        y -= 18
    stream = "\n".join(ops).encode("latin-1")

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


def _valid_invoice_pdf(invoice_no: str, subtotal: float = 100.0, tax: float = 18.0) -> bytes:
    total = round(subtotal + tax, 2)
    return _make_text_pdf(
        [
            "TAX INVOICE",
            "Apex Cloud Systems",
            f"Invoice Number: {invoice_no}",
            "Bill To: Test Buyer",
            "Date: 2026-11-10",
            "Due Date: 2026-11-20",
            f"SUBTOTAL: INR {subtotal:.2f}",
            f"TAX: INR {tax:.2f}",
            f"TOTAL: INR {total:.2f}",
        ]
    )


@pytest.mark.parametrize(
    ("bad_name", "bad_bytes", "workers"),
    [
        ("02_corrupt_empty.pdf", b"", 1),
        ("02_corrupt_header.pdf", b"not a valid pdf file", 1),
        ("02_corrupt_truncated.pdf", b"%PDF-1.4\n1 0 obj\n<< /Broken", 2),
        ("02_corrupt_ext.txt", b"plain text note", 4),
    ],
)
def test_corrupted_file_in_middle_does_not_stop_batch(
    tmp_path: Path, bad_name: str, bad_bytes: bytes, workers: int
):
    samples = tmp_path / "samples"
    samples.mkdir()
    db_path = tmp_path / "batch.db"

    (samples / "01_before.pdf").write_bytes(_valid_invoice_pdf("INV-001", 200.0, 36.0))
    (samples / bad_name).write_bytes(bad_bytes)
    (samples / "03_after.pdf").write_bytes(_valid_invoice_pdf("INV-003", 300.0, 54.0))

    summary = run_batch(samples, db_path=db_path, workers=workers, quiet=True)

    assert summary["processed_this_run"] == 3
    assert summary["accepted"] == 2
    assert summary["failed"] == 1
    assert summary["sent_to_review"] == 0
    assert summary["duplicates_skipped"] == 0
    assert summary["db_totals"]["queued"] == 0
    assert summary["db_totals"]["done"] == 2
    assert summary["db_totals"]["failed"] == 1

    conn = init_db(db_path)
    try:
        failed = get_failed_jobs(conn, summary["batch_id"])
        assert len(failed) == 1
        assert failed[0]["filename"] == bad_name
        assert failed[0]["error_reason"]
    finally:
        conn.close()


@pytest.mark.parametrize(
    ("first_limit", "workers"),
    [
        (2, 1),
        (3, 2),
        (2, 4),
    ],
)
def test_stopped_and_resumed_batch_skips_done_and_failed(
    tmp_path: Path, first_limit: int, workers: int
):
    samples = tmp_path / "samples"
    samples.mkdir()
    db_path = tmp_path / "batch.db"

    (samples / "01_doc.pdf").write_bytes(_valid_invoice_pdf("INV-101", 100.0, 18.0))
    (samples / "02_bad.pdf").write_bytes(b"corrupted pdf bytes")
    (samples / "03_doc.pdf").write_bytes(_valid_invoice_pdf("INV-103", 200.0, 36.0))
    (samples / "04_doc.pdf").write_bytes(_valid_invoice_pdf("INV-104", 300.0, 54.0))
    (samples / "05_doc.pdf").write_bytes(_valid_invoice_pdf("INV-105", 400.0, 72.0))

    # First run stops halfway.
    first = run_batch(samples, db_path=db_path, workers=workers, max_files=first_limit, quiet=True)
    assert first["processed_this_run"] == first_limit
    assert first["db_totals"]["queued"] == 5 - first_limit

    # Second run resumes ONLY unfinished QUEUED files; DONE and FAILED are skipped.
    second = run_batch(samples, db_path=db_path, workers=workers, quiet=True)
    assert second["processed_this_run"] == 5 - first_limit
    assert second["skipped_done"] + second["skipped_failed"] == first_limit
    assert second["db_totals"]["queued"] == 0
    assert second["db_totals"]["done"] == 4
    assert second["db_totals"]["failed"] == 1

    # Third run without --retry-failed processes zero files.
    third = run_batch(samples, db_path=db_path, workers=workers, quiet=True)
    assert third["processed_this_run"] == 0
    assert third["skipped_done"] == 4
    assert third["skipped_failed"] == 1

    # Fourth run with --retry-failed re-attempts only the 1 FAILED file.
    fourth = run_batch(samples, db_path=db_path, workers=workers, retry_failed=True, quiet=True)
    assert fourth["processed_this_run"] == 1
    assert fourth["failed"] == 1


@pytest.mark.parametrize("workers", [1, 2, 4])
def test_duplicate_file_submitted_twice(tmp_path: Path, workers: int):
    samples = tmp_path / "samples"
    samples.mkdir()
    db_path = tmp_path / "batch.db"

    content = _valid_invoice_pdf("INV-DUP-001", 500.0, 90.0)
    (samples / "a_original.pdf").write_bytes(content)
    (samples / "b_copy.pdf").write_bytes(content)
    (samples / "c_unique.pdf").write_bytes(_valid_invoice_pdf("INV-UNQ-002", 250.0, 45.0))

    summary = run_batch(samples, db_path=db_path, workers=workers, quiet=True)
    assert summary["processed_this_run"] == 3
    assert summary["accepted"] == 2
    assert summary["duplicates_skipped"] == 1
    assert summary["failed"] == 0
    assert summary["sent_to_review"] == 0

    # Submitting the exact same duplicate content under a new filename in a resumed run
    # must also be detected as a duplicate via persisted SHA-256 hashes.
    (samples / "d_late_copy.pdf").write_bytes(content)
    resumed = run_batch(samples, db_path=db_path, workers=workers, quiet=True)
    assert resumed["processed_this_run"] == 1
    assert resumed["duplicates_skipped"] == 1
    assert resumed["accepted"] == 0


@pytest.mark.parametrize(
    ("subtotal", "tax", "wrong_total"),
    [
        (1000.0, 180.0, 1250.0),
        (500.0, 50.0, 600.0),
        (2500.0, 450.0, 2800.0),
    ],
)
def test_clear_sample_with_wrong_total(
    tmp_path: Path, subtotal: float, tax: float, wrong_total: float
):
    pdf_path = tmp_path / f"wrong_{int(subtotal)}.pdf"
    pdf_path.write_bytes(
        _make_text_pdf(
            [
                "TAX INVOICE",
                "Clear Print Corp",
                "Invoice Number: INV-MATH-01",
                "Bill To: Audit Corp",
                "Date: 2026-11-12",
                f"SUBTOTAL: INR {subtotal:.2f}",
                f"TAX: INR {tax:.2f}",
                f"TOTAL: INR {wrong_total:.2f}",
            ]
        )
    )

    result = process_record(pdf_path)
    assert result["batch_status"] == "DONE"
    assert result["route"] == "NEEDS_HUMAN_REVIEW"
    assert result["confidence"] >= 0.85
    assert result["validation"]["status"] == "FAILED"
    assert result["validation"]["high_confidence_failure"] is True
    rule_names = [r["rule"] for r in result["validation"]["failed_rules"]]
    assert "MATH_SUBTOTAL_TAX_TOTAL" in rule_names


@pytest.mark.parametrize(
    "doc_lines",
    [
        [
            "TAX INVOICE / FEE RECEIPT",
            "Northstar Academic Trust",
            "Invoice No: AMB-001",
            "Bill To: Student Dept",
            "Roll Number: NR-1001",
            "Date: 2026-11-15",
            "SUBTOTAL: INR 1000.00",
            "TAX: INR 180.00",
            "TOTAL: INR 1180.00",
        ],
        [
            "INVOICE & PURCHASE ORDER",
            "Meridian Logistics",
            "Invoice Number: AMB-002",
            "Ship To: Main Depot",
            "Vendor Code: VND-22",
            "Date: 2026-11-15",
            "SUBTOTAL: INR 2000.00",
            "TAX: INR 360.00",
            "TOTAL: INR 2360.00",
        ],
    ],
)
def test_ambiguous_template_match_routed_to_review(tmp_path: Path, doc_lines: list[str]):
    pdf_path = tmp_path / "ambiguous.pdf"
    pdf_path.write_bytes(_make_text_pdf(doc_lines))

    result = process_record(pdf_path)
    assert result["batch_status"] == "DONE"
    assert result["validation"]["status"] == "PASSED"
    assert result["template"]["ambiguous"] is True
    assert result["route"] == "NEEDS_HUMAN_REVIEW"
    assert any("Ambiguous template" in r for r in result["reasons"])
