"""Unit tests for Part 1 (Synonym & Label Normalization) and Part 2 (Local Regex Extraction)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from label_normalizer import normalize_label, normalize_label_with_meta
from templates import (
    clear_ollama_health_cache,
    clear_store_cache,
    compute_heading_hash,
    compute_layout_signature,
    extract_document_structure,
    extract_with_active_template,
    process_document,
    reset_circuit_breakers,
    save_store,
)


class TestPart1LabelNormalizer(unittest.TestCase):
    def test_exact_matches(self) -> None:
        self.assertEqual(normalize_label("Net Payable"), "grand_total")
        self.assertEqual(normalize_label("Total (INR)"), "grand_total")
        self.assertEqual(normalize_label("Tax (18%)"), "tax")
        self.assertEqual(normalize_label("Sub-Total"), "subtotal")
        self.assertEqual(normalize_label("INV NO"), "invoice_no")
        self.assertEqual(normalize_label("Payment Due"), "due_date")
        self.assertEqual(normalize_label("Bill Date"), "issue_date")

        meta = normalize_label_with_meta("Net Payable")
        self.assertEqual(meta["match_step"], "exact")

    def test_partial_substring_matches_longest_first(self) -> None:
        # Must map to subtotal, NOT tax
        self.assertEqual(normalize_label("Net Amount Before Tax (USD)"), "subtotal")
        self.assertEqual(normalize_label("Total Balance Due Today"), "grand_total")
        meta = normalize_label_with_meta("Total Balance Due Today")
        self.assertEqual(meta["match_step"], "partial")

    def test_fuzzy_typo_tolerant_match(self) -> None:
        meta = normalize_label_with_meta("Net Payble")
        self.assertEqual(meta["canonical"], "grand_total")
        self.assertEqual(meta["match_step"], "fuzzy")
        self.assertEqual(normalize_label("Invoce Nuber"), "invoice_no")

    def test_unknown_label_returns_none(self) -> None:
        meta = normalize_label_with_meta("Department Floor Code")
        self.assertIsNone(meta["canonical"])
        self.assertEqual(meta["match_step"], "none")


class TestPart2LocalTemplateExtraction(unittest.TestCase):
    def setUp(self) -> None:
        reset_circuit_breakers()
        clear_ollama_health_cache()
        clear_store_cache()

    def tearDown(self) -> None:
        reset_circuit_breakers()
        clear_ollama_health_cache()
        clear_store_cache()

    def _active_invoice_template(self, sample_doc: str) -> dict:
        struct = extract_document_structure(sample_doc)
        return {
            "template_id": "tpl_active_cloud_v1",
            "status": "ACTIVE",
            "headings": struct["headings"],
            "labels": struct["labels"],
            "field_rules": {
                "invoice_no": {"source_label": "Invoice No", "type": "string"},
                "client": {"source_label": "Client", "type": "string"},
                "issue_date": {"source_label": "Issue Date", "type": "date"},
                "due_date": {"source_label": "Due Date", "type": "date"},
                "subtotal": {"source_label": "Subtotal", "type": "number"},
                "tax": {"source_label": "GST", "type": "number"},
                "grand_total": {"source_label": "Net Payable", "type": "number"},
            },
            "layout_signature": compute_layout_signature(
                struct["headings"], struct["labels"]
            ),
            "heading_hash": compute_heading_hash(struct["headings"]),
            "created_from": "seed.txt",
            "created_by": "seed",
            "reused_count": 0,
            "created_at": "2027-01-02T00:00:00+00:00",
        }

    def test_active_template_skips_gemini_and_extracts_regex_json(self) -> None:
        doc = (
            "SKYLINE CLOUD SYSTEMS\n"
            "Tax Invoice\n"
            "Invoice No: SKY-2027-0042\n"
            "Client: Acme Robotics\n"
            "Issue Date: 10 Dec 2026\n"
            "Due Date: 21/12/2026\n"
            "Subtotal: Rs. 10,000/-\n"
            "GST: ₹ 1, 800.00\n"
            "Net Payable: ₹11,800.00\n"
        )
        tpl = self._active_invoice_template(doc)

        gemini_calls = 0
        ollama_calls = 0

        def fail_if_called_gemini(_raw: str) -> dict:
            nonlocal gemini_calls
            gemini_calls += 1
            raise AssertionError("Gemini MUST NOT be called for ACTIVE template!")

        def fail_if_called_ollama(_raw: str) -> dict:
            nonlocal ollama_calls
            ollama_calls += 1
            raise AssertionError("Ollama MUST NOT be called for ACTIVE template!")

        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "store.json"
            save_store([tpl], store_path)

            res = process_document(
                doc,
                source_name="repeat_skyline.txt",
                store_path=store_path,
                gemini_api_key="dummy-key",
                ollama_fn=fail_if_called_ollama,
                gemini_fn=fail_if_called_gemini,
            )

        self.assertEqual(res["action"], "MATCHED_ACTIVE")
        self.assertEqual(res["extraction_source"], "local_template")
        self.assertFalse(res["llm_called"])
        self.assertEqual(gemini_calls, 0)
        self.assertEqual(ollama_calls, 0)
        self.assertIsInstance(res["processing_time_ms"], float)

        fields = res["extracted_fields"]
        self.assertEqual(fields["invoice_no"], "SKY-2027-0042")
        self.assertEqual(fields["client"], "Acme Robotics")
        self.assertEqual(fields["issue_date"], "2026-12-10")
        self.assertEqual(fields["due_date"], "2026-12-21")
        self.assertEqual(fields["subtotal"], 10000.0)
        self.assertEqual(fields["tax"], 1800.0)
        self.assertEqual(fields["grand_total"], 11800.0)
        self.assertTrue(res["arithmetic_check"]["checked"])
        self.assertTrue(res["arithmetic_check"]["passed"])

    def test_unseen_layout_routes_to_llm_fallback(self) -> None:
        gemini_calls = 0

        def offline_ollama(_raw: str) -> dict:
            raise ConnectionError("offline")

        def fake_gemini(_raw: str) -> dict:
            nonlocal gemini_calls
            gemini_calls += 1
            return {
                "template_id": "tpl_new_vendor",
                "headings": ["ORBIT HARDWARE LABS", "Purchase Invoice"],
                "labels": ["Bill No", "Final Amount", "Bill Date"],
                "field_rules": [
                    {"field": "invoice_no", "source_label": "Bill No", "type": "string"},
                    {"field": "grand_total", "source_label": "Final Amount", "type": "number"},
                    {"field": "issue_date", "source_label": "Bill Date", "type": "date"},
                ],
            }

        unseen_doc = (
            "ORBIT HARDWARE LABS\n"
            "Purchase Invoice\n"
            "Bill No: ORB-900\n"
            "Bill Date: 2027-01-02\n"
            "Final Amount: $450.00\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "store.json"
            res = process_document(
                unseen_doc,
                source_name="unseen.txt",
                store_path=store_path,
                llm_provider="auto",
                gemini_api_key="dummy-key",
                ollama_fn=offline_ollama,
                gemini_fn=fake_gemini,
            )

        self.assertEqual(res["action"], "CREATED_DRAFT")
        self.assertTrue(res["llm_called"])
        self.assertEqual(res["extraction_source"], "gemini")
        self.assertEqual(gemini_calls, 1)

    def test_corrupted_critical_field_triggers_llm_fallback(self) -> None:
        seed_doc = (
            "SKYLINE CLOUD SYSTEMS\n"
            "Tax Invoice\n"
            "Invoice No: SKY-2027-0001\n"
            "Client: Acme\n"
            "Issue Date: 2027-01-01\n"
            "Due Date: 2027-01-15\n"
            "Subtotal: $100.00\n"
            "GST: $18.00\n"
            "Net Payable: $118.00\n"
        )
        tpl = self._active_invoice_template(seed_doc)
        corrupted_doc = (
            "SKYLINE CLOUD SYSTEMS\n"
            "Tax Invoice\n"
            "Invoice No: SKY-2027-0009\n"
            "Client: Acme\n"
            "Issue Date: 2027-01-01\n"
            "Due Date: 2027-01-15\n"
            "Subtotal: $100.00\n"
            "GST: $18.00\n"
            "Net Payable: ###CORRUPT###\n"
        )
        local_res = extract_with_active_template(tpl, corrupted_doc)
        self.assertTrue(local_res["needs_llm_fallback"])
        self.assertIn("grand_total", local_res["missing_critical_fields"])


if __name__ == "__main__":
    unittest.main()
