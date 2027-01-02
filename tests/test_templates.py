"""Unit tests for standalone Week 3 Task 4 dynamic templates (Ollama)."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout
from pathlib import Path

from approve import approve_template
from templates import (
    OLLAMA_OFFLINE_MSG,
    compute_layout_signature,
    extract_document_structure,
    load_store,
    process_document,
    save_store,
    verify_template_rules,
)


def _sample_doc(inv_no: str, total: str, date_str: str = "2026-12-10") -> str:
    return (
        "ACME FREIGHT LOGISTICS\n"
        "Commercial Shipping Invoice\n"
        f"Invoice No: {inv_no}\n"
        f"Issue Date: {date_str}\n"
        "Customer: Helios Labs\n"
        f"Amount Due: {total}\n"
    )


class TestDynamicTemplates(unittest.TestCase):
    def test_80_docs_create_only_one_draft(self) -> None:
        calls = 0

        def fake_ollama(_raw: str) -> dict:
            nonlocal calls
            calls += 1
            return {
                "template_id": "tpl_acme_freight",
                "headings": ["ACME FREIGHT LOGISTICS", "Commercial Shipping Invoice"],
                "labels": ["Invoice No", "Issue Date", "Customer", "Amount Due"],
                "field_rules": {
                    "invoice_no": {"source_label": "Invoice No", "type": "string"},
                    "issue_date": {"source_label": "Issue Date", "type": "date"},
                    "customer": {"source_label": "Customer", "type": "string"},
                    "total": {"source_label": "Amount Due", "type": "number"},
                },
            }

        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "store.json"
            first = process_document(
                _sample_doc("AF-1000", "450.00"),
                source_name="doc_00.txt",
                store_path=store_path,
                ollama_fn=fake_ollama,
            )
            self.assertEqual(first["action"], "CREATED_DRAFT")

            for i in range(1, 80):
                res = process_document(
                    _sample_doc(f"AF-{1000 + i}", f"{450 + i}.00"),
                    source_name=f"doc_{i:02d}.txt",
                    store_path=store_path,
                    ollama_fn=fake_ollama,
                )
                self.assertEqual(res["action"], "REUSED_DRAFT")

            store = load_store(store_path)
            self.assertEqual(calls, 1)
            self.assertEqual(len(store), 1)
            self.assertEqual(store[0]["status"], "DRAFT")
            self.assertEqual(store[0]["reused_count"], 79)

    def test_ollama_offline_fallback_does_not_crash(self) -> None:
        def offline_ollama(_raw: str) -> dict:
            raise urllib.error.URLError("Connection refused")

        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "store.json"
            active_doc = (
                "EVERGREEN INSTITUTE\n"
                "Fee Receipt\n"
                "Receipt No: R-101\n"
                "Total Paid: 5000.00\n"
            )
            struct = extract_document_structure(active_doc)
            save_store(
                [
                    {
                        "template_id": "tpl_active_fee",
                        "status": "ACTIVE",
                        "headings": struct["headings"],
                        "labels": struct["labels"],
                        "field_rules": {
                            "receipt_no": {"source_label": "Receipt No", "type": "string"},
                            "total": {"source_label": "Total Paid", "type": "number"},
                        },
                        "layout_signature": compute_layout_signature(
                            struct["headings"], struct["labels"]
                        ),
                        "created_from": "seed.txt",
                        "reused_count": 0,
                        "created_at": "2027-01-02T00:00:00+00:00",
                    }
                ],
                store_path,
            )

            buf = io.StringIO()
            with redirect_stdout(buf):
                unmatched = process_document(
                    _sample_doc("AF-999", "880.00"),
                    source_name="new_layout.txt",
                    store_path=store_path,
                    ollama_fn=offline_ollama,
                )

            self.assertEqual(unmatched["action"], "OLLAMA_UNAVAILABLE")
            self.assertIn(OLLAMA_OFFLINE_MSG, buf.getvalue())

            # ACTIVE template continues matching while Ollama is offline
            matched = process_document(
                active_doc,
                source_name="repeat_fee.txt",
                store_path=store_path,
                ollama_fn=offline_ollama,
            )
            self.assertEqual(matched["action"], "MATCHED_ACTIVE")
            self.assertEqual(matched["template_id"], "tpl_active_fee")
            self.assertEqual(matched["reused_count"], 1)

    def test_verify_rejects_hallucinated_label_and_bad_type(self) -> None:
        raw = _sample_doc("AF-200", "NOT_A_NUMBER", date_str="invalid-date")
        template = {
            "field_rules": {
                "invoice_no": {"source_label": "Invoice No", "type": "string"},
                "ghost_field": {"source_label": "Secret Tax Code", "type": "string"},
                "total": {"source_label": "Amount Due", "type": "number"},
                "issue_date": {"source_label": "Issue Date", "type": "date"},
            }
        }
        report = verify_template_rules(template, raw)
        self.assertFalse(report["passed"])
        self.assertIn("invoice_no", report["valid_rules"])
        rejected_fields = {r["field"] for r in report["rejected_rules"]}
        self.assertEqual(rejected_fields, {"ghost_field", "total", "issue_date"})

    def test_approve_cli_promotes_draft_to_active(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "store.json"
            sample_a = Path(tmp) / "s1.txt"
            sample_b = Path(tmp) / "s2.txt"
            sample_a.write_text(_sample_doc("AF-1", "100.00"), encoding="utf-8")
            sample_b.write_text(_sample_doc("AF-2", "200.00"), encoding="utf-8")

            save_store(
                [
                    {
                        "template_id": "tpl_draft_test",
                        "status": "DRAFT",
                        "headings": ["ACME FREIGHT LOGISTICS"],
                        "labels": ["Invoice No", "Amount Due"],
                        "field_rules": {
                            "invoice_no": {"source_label": "Invoice No", "type": "string"},
                            "total": {"source_label": "Amount Due", "type": "number"},
                        },
                        "layout_signature": "sig_test_1234",
                        "created_from": "s1.txt",
                        "reused_count": 3,
                        "created_at": "2027-01-02T00:00:00+00:00",
                    }
                ],
                store_path,
            )

            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = approve_template(
                    "tpl_draft_test",
                    store_path=store_path,
                    sample_paths=[str(sample_a), str(sample_b)],
                    input_fn=lambda _prompt: "y",
                )

            self.assertEqual(rc, 0)
            self.assertIn("at least 5 unseen labelled documents", buf.getvalue())
            store = load_store(store_path)
            self.assertEqual(store[0]["status"], "ACTIVE")
            self.assertIn("approved_at", store[0])

    def test_ollama_offline_falls_back_to_gemini_and_deduplicates(self) -> None:
        gemini_calls = 0

        def offline_ollama(_raw: str) -> dict:
            raise urllib.error.URLError("Connection refused")

        def fake_gemini(_raw: str) -> dict:
            nonlocal gemini_calls
            gemini_calls += 1
            return {
                "template_id": "tpl_clinic_bill",
                "headings": ["SUNRISE CLINIC", "Patient Receipt"],
                "labels": ["Invoice No", "Issue Date", "Patient", "Total"],
                "field_rules": [
                    {"field": "invoice_no", "source_label": "Invoice No", "type": "string"},
                    {"field": "issue_date", "source_label": "Issue Date", "type": "date"},
                    {"field": "patient", "source_label": "Patient", "type": "string"},
                    {"field": "total", "source_label": "Total", "type": "number"},
                ],
            }

        def clinic_doc(n: int) -> str:
            return (
                "SUNRISE CLINIC\n"
                "Patient Receipt\n"
                f"Invoice No: CL-{n}\n"
                "Issue Date: 2027-01-02\n"
                "Patient: Maya Rao\n"
                f"Total: {150 + n}.00\n"
            )

        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "store.json"
            first = process_document(
                clinic_doc(1),
                source_name="clinic_1.txt",
                store_path=store_path,
                llm_provider="auto",
                gemini_api_key="test-key-placeholder",
                ollama_fn=offline_ollama,
                gemini_fn=fake_gemini,
            )
            self.assertEqual(first["action"], "CREATED_DRAFT")
            self.assertEqual(first["created_by"], "gemini")

            for i in range(2, 81):
                res = process_document(
                    clinic_doc(i),
                    source_name=f"clinic_{i}.txt",
                    store_path=store_path,
                    llm_provider="auto",
                    gemini_api_key="test-key-placeholder",
                    ollama_fn=offline_ollama,
                    gemini_fn=fake_gemini,
                )
                self.assertEqual(res["action"], "REUSED_DRAFT")

            store = load_store(store_path)
            self.assertEqual(gemini_calls, 1)
            self.assertEqual(len(store), 1)
            self.assertEqual(store[0]["status"], "DRAFT")
            self.assertEqual(store[0]["created_by"], "gemini")
            self.assertEqual(store[0]["reused_count"], 79)

    def test_ollama_offline_and_no_gemini_key_is_graceful(self) -> None:
        def offline_ollama(_raw: str) -> dict:
            raise urllib.error.URLError("Connection refused")

        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "store.json"
            buf = io.StringIO()
            with redirect_stdout(buf):
                res = process_document(
                    _sample_doc("AF-777", "999.00"),
                    source_name="unseen.txt",
                    store_path=store_path,
                    llm_provider="auto",
                    gemini_api_key="",
                    ollama_fn=offline_ollama,
                )
            self.assertEqual(res["action"], "OLLAMA_UNAVAILABLE")
            self.assertIn("Ollama is not running", buf.getvalue())
            self.assertEqual(load_store(store_path), [])


if __name__ == "__main__":
    unittest.main()
