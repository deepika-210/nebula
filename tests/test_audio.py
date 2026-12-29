from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from audio_confidence import WEIGHTS, compute_audio_confidence, score_input_quality
from audio_conflicts import (
    decide_automation_boundary,
    detect_audio_conflicts,
    detect_cross_source_conflicts,
)
from audio_validate import validate_audio_extraction
from evaluate_wer import normalize, normalize_spoken_digits
from extract_audio import TranscriptResult, extract_spoken_fields, to_extraction_result
from image_utils import AUDIO_EXTENSIONS
from ingest import IngestionError, validate_and_classify, validate_audio_readable
from preprocess_audio import measure_audio_quality, preprocess_audio_with_metrics


def _make_sine_wav(
    path: Path,
    sr: int = 16000,
    seconds: float = 1.0,
    amp: float = 0.25,
    pad_silence_s: float = 0.0,
) -> Path:
    t = np.linspace(0, seconds, int(sr * seconds), endpoint=False)
    tone = (amp * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    if pad_silence_s > 0:
        pad = np.zeros(int(sr * pad_silence_s), dtype=np.float32)
        wave = np.concatenate([pad, tone, pad])
    else:
        wave = tone
    sf.write(str(path), wave, sr)
    return path


class TestAudioFormatsAndIngest(unittest.TestCase):
    def test_audio_extensions_include_wav_mp3_m4a(self):
        self.assertTrue({".wav", ".mp3", ".m4a"}.issubset(AUDIO_EXTENSIONS))

    def test_empty_and_corrupt_audio_blocked(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)

            empty = tmp_path / "empty.wav"
            empty.write_bytes(b"")
            with self.assertRaises(IngestionError):
                validate_and_classify(empty, verify_audio=True)

            corrupt = tmp_path / "fake.wav"
            corrupt.write_bytes(b"not really audio data at all")
            with self.assertRaises(IngestionError):
                validate_and_classify(corrupt, verify_audio=True)

            fake_m4a = tmp_path / "fake.m4a"
            fake_m4a.write_bytes(b"RIFFgarbage")
            with self.assertRaises(IngestionError):
                validate_audio_readable(fake_m4a)

            bad_ext = tmp_path / "notes.txt"
            bad_ext.write_text("hello", encoding="utf-8")
            with self.assertRaises(IngestionError):
                validate_and_classify(bad_ext, verify_audio=True)

    def test_valid_wav_and_real_m4a_pass_ingest(self):
        with tempfile.TemporaryDirectory() as tmp:
            wav_path = _make_sine_wav(Path(tmp) / "ok.wav")
            meta = validate_and_classify(wav_path, verify_audio=True)
            self.assertEqual(meta["media_type"], "audio")
            self.assertEqual(meta["input_format"], "wav")
            self.assertEqual(meta["audio_info"]["decoder"], "soundfile")

        sample_m4a = ROOT / "data" / "audio" / "raw" / "20261219_115200_Trim2.m4a"
        if sample_m4a.is_file():
            meta_m4a = validate_and_classify(sample_m4a, verify_audio=True)
            self.assertEqual(meta_m4a["media_type"], "audio")
            self.assertEqual(meta_m4a["input_format"], "m4a")
            self.assertIn(meta_m4a["audio_info"]["decoder"], ("soundfile", "pyav"))


class TestAudioPreprocessAndMetrics(unittest.TestCase):
    def test_preprocess_trims_silence_and_normalizes(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = _make_sine_wav(
                tmp_path / "quiet_padded.wav",
                sr=22050,
                seconds=0.8,
                amp=0.05,
                pad_silence_s=0.6,
            )
            out, metrics = preprocess_audio_with_metrics(
                src,
                output_dir=tmp_path / "out",
                target_sr=16000,
                prop_decrease=0.25,
                trim_top_db=25,
                normalize=True,
            )
            self.assertTrue(out.is_file())
            self.assertEqual(metrics["after"]["sample_rate"], 16000)
            self.assertGreater(metrics["duration_trimmed_seconds"], 0.5)
            self.assertGreater(metrics["after"]["peak"], metrics["before"]["peak"])

    def test_silent_audio_handled_without_nans(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            silent = tmp_path / "silent.wav"
            sf.write(str(silent), np.zeros(16000, dtype=np.float32), 16000)
            out, metrics = preprocess_audio_with_metrics(silent, output_dir=tmp_path / "out")
            self.assertTrue(out.is_file())
            self.assertTrue(metrics["before"]["is_silent"])
            data, _ = sf.read(str(out))
            self.assertFalse(np.isnan(data).any())

    def test_clipping_lowers_quality_score(self):
        sr = 16000
        clean = (0.3 * np.sin(2 * np.pi * 440 * np.linspace(0, 1, sr))).astype(np.float32)
        clipped = np.clip(clean * 6.0, -1.0, 1.0)
        q_clean = score_input_quality(measure_audio_quality(clean, sr))
        q_clipped = score_input_quality(measure_audio_quality(clipped, sr))
        self.assertLess(q_clipped["score"], q_clean["score"])


class TestFieldExtractionAndSchema(unittest.TestCase):
    def test_extracts_spoken_fields_conservatively(self):
        transcript = (
            "Merchant is Nebula Mart. Order ID INV-48291. Date 2026-12-10. "
            "Due date 2026-12-20. Subtotal 500.00, tax 50.00, total 550.00. "
            "Email support@nebula.io."
        )
        fields, evidence, missing = extract_spoken_fields(transcript)
        self.assertEqual(fields["merchant"], "Nebula Mart")
        self.assertEqual(fields["order_id"], "INV-48291")
        self.assertEqual(fields["transaction_date"], "2026-12-10")
        self.assertEqual(fields["due_date"], "2026-12-20")
        self.assertEqual(fields["subtotal"], 500.0)
        self.assertEqual(fields["tax"], 50.0)
        self.assertEqual(fields["total"], 550.0)
        self.assertEqual(fields["email"], "support@nebula.io")
        self.assertIsNone(fields["phone"])
        self.assertIn("phone", missing)
        self.assertIn("total", evidence)

    def test_to_extraction_result_handles_negative_safely(self):
        tr = TranscriptResult(
            file="clip.wav",
            language="en",
            text="total is -50",
            confidence=0.9,
            extracted_fields={"total": -50.0, "merchant": None},
        )
        res = to_extraction_result(tr, "clip.wav")
        self.assertEqual(res.source_type, "audio")
        self.assertIsNone(res.total)  # Pydantic ge=0; validator catches -50.0 separately


class TestWeek2ConfidenceValidationConflicts(unittest.TestCase):
    def test_confidence_formula_and_separation(self):
        self.assertAlmostEqual(sum(WEIGHTS.values()), 1.0)
        conf = compute_audio_confidence(
            speech_confidence=0.95,
            audio_quality={
                "estimated_snr_db": 22.0,
                "clipping_ratio": 0.0,
                "silence_ratio": 0.2,
                "is_silent": False,
            },
            fields={"subtotal": 500.0, "tax": 50.0, "total": 600.0},
            pass_agreement=1.0,
        )
        self.assertGreater(conf["score"], 0.90)

        # Even with high confidence, wrong spoken math MUST fail validation
        val = validate_audio_extraction(
            transcript="subtotal 500 tax 50 total 600",
            fields={"subtotal": 500.0, "tax": 50.0, "total": 600.0},
            confidence_score=conf["score"],
        )
        self.assertEqual(val["status"], "FAILED")
        self.assertTrue(val["high_confidence_failure"])
        rule_names = [r["rule"] for r in val["failed_rules"]]
        self.assertIn("MATH_SUBTOTAL_TAX_TOTAL", rule_names)

    def test_silent_missing_negative_and_date_validation(self):
        silent_val = validate_audio_extraction(transcript="", fields={})
        self.assertEqual(silent_val["status"], "FAILED")
        self.assertIn("AUDIO_NO_SPEECH", [r["rule"] for r in silent_val["failed_rules"]])

        bad_val = validate_audio_extraction(
            transcript="date 2026-02-30 total -10",
            fields={
                "transaction_date": "2026-02-30",
                "total": -10.0,
                "order_id": None,
            },
            required_fields=["order_id"],
            missing_reasons={"order_id": "Not spoken"},
        )
        rules = {r["rule"] for r in bad_val["failed_rules"]}
        self.assertIn("LOGIC_INVALID_DATE", rules)
        self.assertIn("TYPE_NON_NEGATIVE_AMOUNT", rules)
        self.assertIn("MISSING_REQUIRED_ORDER_ID", rules)

        order_val = validate_audio_extraction(
            transcript="date 2026-12-20 due date 2026-12-10",
            fields={"transaction_date": "2026-12-20", "due_date": "2026-12-10"},
        )
        self.assertIn("LOGIC_ISSUE_AFTER_DUE", {r["rule"] for r in order_val["failed_rules"]})

    def test_cross_pass_and_cross_source_conflicts_and_boundary(self):
        clean_pass = detect_audio_conflicts(
            raw_transcript="order id inv 100 total 550",
            clean_transcript="order id inv 100 total 550",
            raw_fields={"order_id": "INV-100", "total": 550.0},
            clean_fields={"order_id": "INV-100", "total": 550.0},
        )
        self.assertEqual(clean_pass["pass_agreement"], 1.0)
        self.assertEqual(clean_pass["conflicts"], [])

        auto = decide_automation_boundary(
            confidence_score=0.90,
            validation={"status": "PASSED", "failed_rules": []},
            conflicts=[],
        )
        self.assertEqual(auto["decision"], "AUTO_ACCEPT")

        conflict_pass = detect_audio_conflicts(
            raw_transcript="order id 2026-A14 total 550",
            clean_transcript="order id 2026-A74 total 550",
            raw_fields={"order_id": "2026-A14", "total": 550.0},
            clean_fields={"order_id": "2026-A74", "total": 550.0},
            raw_segments=[{"start": 0.0, "end": 2.1, "text": "order id 2026-A14 total 550"}],
            clean_segments=[{"start": 0.0, "end": 1.9, "text": "order id 2026-A74 total 550"}],
        )
        field_conflicts = [c for c in conflict_pass["conflicts"] if c["field"] == "order_id"]
        self.assertEqual(len(field_conflicts), 1)
        self.assertEqual(field_conflicts[0]["value_a"], "2026-A14")
        self.assertEqual(field_conflicts[0]["value_b"], "2026-A74")

        review = decide_automation_boundary(
            confidence_score=0.90,
            validation={"status": "PASSED", "failed_rules": []},
            conflicts=conflict_pass["conflicts"],
        )
        self.assertEqual(review["decision"], "NEEDS_HUMAN_REVIEW")

        xs = detect_cross_source_conflicts(
            [
                {"file": "clip_a.wav", "transcript": "total 9500", "fields": {"total": 9500.0}},
                {"file": "clip_b.wav", "transcript": "total 10000", "fields": {"total": 10000.0}},
            ]
        )
        self.assertEqual(len(xs), 1)
        self.assertEqual(xs[0]["type"], "cross_source_conflict")


class TestWerNormalization(unittest.TestCase):
    def test_digit_word_normalization(self):
        self.assertEqual(normalize("Lay green with g1, now!"), "lay green with g1 now")
        self.assertEqual(normalize_spoken_digits("lay green with g1 now"), "lay green with g one now")
        self.assertEqual(normalize_spoken_digits("been white at m8 soon"), "been white at m eight soon")


if __name__ == "__main__":
    unittest.main(verbosity=2)
