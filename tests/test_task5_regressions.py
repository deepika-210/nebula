"""Regression tests capturing real Week 3 Task 5 failures & round-2 fixes.

Guards against regressions on:
  1. `s2_lgas3p_clean.wav` (fused token `s3` + homophone `by` -> `lay`)
  2. `04_math_mismatch_fee_receipt.pdf` (`Printed Total` alias + math check)
  3. `10_multipage_tax_mismatch.pdf` (`Printed Grand Total` alias + tax/subtotal check)
  4. Currency/date normalisation, >1800px image resize, and store mtime caching
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from src.audio_postprocess import repair_asr_command_transcript
from src.image_utils import MAX_IMAGE_SIDE, resize_bgr_if_needed
from templates import (
    check_arithmetic_consistency,
    clear_store_cache,
    load_store,
    normalize_currency_amount,
    normalize_date_iso,
    resolve_label_alias,
    save_store,
    verify_template_rules,
)


class TestTask5Regressions(unittest.TestCase):
    def test_real_failure_s2_lgas3p_audio_recognition(self) -> None:
        # From reports/task5_error_breakdown.json: `by green at s3 please`
        self.assertEqual(
            repair_asr_command_transcript("by green at s3 please"),
            "lay green at s three please",
        )

    def test_real_failure_04_math_mismatch_alias_and_check(self) -> None:
        # From reports/task5_error_breakdown.json: `Printed Total: 9,500.00`
        raw_text = (
            "METRO INSTITUTE OF ENGINEERING\n"
            "Receipt No: ERR-2026-041\n"
            "Roll Number: EN23-112\n"
            "Student Name: Karan Malhotra\n"
            "Issue Date: 2026-11-12\n"
            "Due Date: 2026-11-28\n"
            "Sum of Items (Actual): 10,000.00\n"
            "Printed Total: 9,500.00\n"
        )
        template = {
            "field_rules": {
                "receipt_no": {"source_label": "Receipt No", "type": "string"},
                "total": {"source_label": "Total Paid", "type": "number"},
            }
        }
        ver = verify_template_rules(template, raw_text)
        self.assertTrue(ver["passed"])
        self.assertEqual(ver["extracted_values"]["total"], "9,500.00")

        math_res = check_arithmetic_consistency(
            total=ver["extracted_values"]["total"],
            line_items=[7000.0, 1800.0, 700.0, 500.0],
        )
        self.assertTrue(math_res["checked"])
        self.assertFalse(math_res["passed"])
        self.assertEqual(math_res["expected_total"], 10000.0)
        self.assertEqual(math_res["actual_total"], 9500.0)

    def test_real_failure_10_multipage_tax_mismatch_alias_and_check(self) -> None:
        # From reports/task5_error_breakdown.json: `Printed Grand Total: $6,120.00`
        self.assertEqual(resolve_label_alias("Printed Grand Total"), "total")
        self.assertEqual(resolve_label_alias("Net Payable"), "total")
        self.assertEqual(resolve_label_alias("Amount Charged"), "total")
        self.assertEqual(resolve_label_alias("Bill Date"), "issue_date")

        math_res = check_arithmetic_consistency(
            subtotal="$5,400.00",
            tax="$620.00",
            total="$6,120.00",
        )
        self.assertTrue(math_res["checked"])
        self.assertFalse(math_res["passed"])
        self.assertEqual(math_res["expected_total"], 6020.0)

    def test_currency_and_date_normalisation(self) -> None:
        self.assertEqual(normalize_currency_amount("Rs. 15,500/-"), 15500.0)
        self.assertEqual(normalize_currency_amount("₹ 1, 250.50"), 1250.5)
        self.assertEqual(normalize_currency_amount("$3,850.00"), 3850.0)
        self.assertEqual(normalize_currency_amount("60.000"), 60000.0)
        self.assertEqual(normalize_date_iso("10 Dec 2026"), "2026-12-10")
        self.assertEqual(normalize_date_iso("12/11/2026"), "2026-11-12")
        self.assertEqual(normalize_date_iso("2026/12/01"), "2026-12-01")

    def test_oversized_image_resize_cap_1800(self) -> None:
        self.assertEqual(MAX_IMAGE_SIDE, 1800)
        large = np.zeros((3600, 2400, 3), dtype=np.uint8)
        resized = resize_bgr_if_needed(large)
        self.assertEqual(resized.shape[0], 1800)
        self.assertEqual(resized.shape[1], 1200)

    def test_store_mtime_cache_returns_fresh_data_on_change(self) -> None:
        clear_store_cache()
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "store.json"
            save_store([{"template_id": "t1", "status": "DRAFT"}], p)
            first = load_store(p)
            self.assertEqual(first[0]["template_id"], "t1")
            # Mutate returned copy — cached entry must remain untouched
            first[0]["template_id"] = "mutated"
            self.assertEqual(load_store(p)[0]["template_id"], "t1")
            # Overwrite file with new content
            p.write_text(
                json.dumps([{"template_id": "t2", "status": "ACTIVE"}]),
                encoding="utf-8",
            )
            self.assertEqual(load_store(p)[0]["template_id"], "t2")
        clear_store_cache()


if __name__ == "__main__":
    unittest.main()
