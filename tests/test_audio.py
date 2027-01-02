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
from audio_diarization import detect_multiple_speakers
from audio_validate import validate_audio_extraction
from evaluate_wer import normalize, normalize_spoken_digits
from extract_audio import TranscriptResult, extract_spoken_fields, to_extraction_result
from image_utils import AUDIO_EXTENSIONS
from ingest import IngestionError, validate_and_classify, validate_audio_readable
from preprocess_audio import (
    diagnose_audio_conditions,
    measure_audio_quality,
    preprocess_audio_with_metrics,
)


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
    def test_audio_extensions_include_all_five_formats(self):
        self.assertTrue({".wav", ".mp3", ".m4a", ".flac", ".ogg"}.issubset(AUDIO_EXTENSIONS))

    def test_all_five_formats_and_extension_mismatch(self):
        import av

        sr = 16000
        t = np.linspace(0, 0.8, int(sr * 0.8), endpoint=False)
        samples = (0.25 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)

        def encode_via_pyav(path: Path, codec: str, fmt: str | None = None):
            with av.open(str(path), mode="w", format=fmt) as out_c:
                stream = out_c.add_stream(codec, rate=sr)
                stream.layout = "mono"
                frame = av.AudioFrame.from_ndarray(samples.reshape(1, -1), format="fltp", layout="mono")
                frame.sample_rate = sr
                for pkt in stream.encode(frame):
                    out_c.mux(pkt)
                for pkt in stream.encode():
                    out_c.mux(pkt)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            wav_p = _make_sine_wav(tmp_path / "sample.wav", sr=sr, seconds=0.8)
            flac_p = tmp_path / "sample.flac"
            sf.write(str(flac_p), samples, sr, format="FLAC")
            ogg_p = tmp_path / "sample.ogg"
            sf.write(str(ogg_p), samples, sr, format="OGG", subtype="VORBIS")
            mp3_p = tmp_path / "sample.mp3"
            encode_via_pyav(mp3_p, "libmp3lame", fmt="mp3")
            m4a_p = tmp_path / "sample.m4a"
            encode_via_pyav(m4a_p, "aac", fmt="ipod")

            for p, expected in [
                (wav_p, "wav"),
                (mp3_p, "mp3"),
                (m4a_p, "m4a"),
                (flac_p, "flac"),
                (ogg_p, "ogg"),
            ]:
                meta = validate_and_classify(p, verify_audio=True)
                self.assertEqual(meta["media_type"], "audio")
                self.assertEqual(meta["input_format"], expected)
                self.assertEqual(meta["audio_info"]["detected_format"], expected)
                out, metrics = preprocess_audio_with_metrics(p, output_dir=tmp_path / "out", prop_decrease=None)
                self.assertTrue(out.is_file())
                self.assertEqual(metrics["after"]["sample_rate"], 16000)

            # Extension-vs-container mismatch: copy FLAC header/bytes as .mp3
            renamed = tmp_path / "disguised_flac.mp3"
            renamed.write_bytes(flac_p.read_bytes())
            mm = validate_and_classify(renamed, verify_audio=True)
            self.assertEqual(mm["audio_info"]["detected_format"], "flac")
            self.assertIn("format_mismatch", mm["audio_info"])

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


class TestAudioExtremesAndSpeakers(unittest.TestCase):
    def _synth_voice(self, sr: int, seconds: float, f0: float, amp: float = 0.25) -> np.ndarray:
        """Harmonic voice-like signal with distinct fundamental pitch & timbre."""
        t = np.linspace(0, seconds, int(sr * seconds), endpoint=False)
        sig = (
            0.55 * np.sin(2 * np.pi * f0 * t)
            + 0.25 * np.sin(2 * np.pi * (2 * f0) * t)
            + 0.12 * np.sin(2 * np.pi * (3 * f0) * t)
            + 0.08 * np.sin(2 * np.pi * (4 * f0) * t)
        )
        # Mild amplitude envelope so it resembles speech syllables
        env = 0.5 + 0.5 * np.sin(2 * np.pi * 3.0 * t)
        return (amp * sig * env).astype(np.float32)

    def test_detects_multiple_distinct_speakers_and_keeps_single_speaker(self):
        sr = 16000
        sp1 = self._synth_voice(sr, 1.0, f0=125.0)
        sp2 = self._synth_voice(sr, 1.0, f0=260.0)
        gap = np.zeros(int(sr * 0.4), dtype=np.float32)

        two_spk = np.concatenate([sp1, gap, sp2])
        segs = [
            {"start": 0.0, "end": 1.0, "text": "Hello total is 500", "confidence": 0.9},
            {"start": 1.4, "end": 2.4, "text": "Actually total is 600", "confidence": 0.9},
        ]
        rep_two = detect_multiple_speakers(two_spk, sr, segments=segs)
        self.assertTrue(rep_two["multiple_speakers_detected"])
        self.assertGreaterEqual(rep_two["estimated_speakers_count"], 2)
        self.assertEqual(rep_two["labeled_segments"][0]["speaker"], "Speaker 1")
        self.assertEqual(rep_two["labeled_segments"][1]["speaker"], "Speaker 2")

        # Same speaker repeated at different volume must stay 1 speaker
        one_spk = np.concatenate([sp1, gap, sp1 * 0.4])
        rep_one = detect_multiple_speakers(one_spk, sr, segments=segs)
        self.assertFalse(rep_one["multiple_speakers_detected"])
        self.assertEqual(rep_one["estimated_speakers_count"], 1)

    def test_background_noise_and_low_freq_hum_detected_and_mitigated(self):
        sr = 16000
        rng = np.random.default_rng(42)
        speech = self._synth_voice(sr, 1.5, f0=160.0, amp=0.25)
        hum = (0.18 * np.sin(2 * np.pi * 60.0 * np.linspace(0, 1.5, int(sr * 1.5)))).astype(np.float32)
        noise = rng.normal(0.0, 0.14, size=speech.size).astype(np.float32)
        noisy = np.clip(speech + hum + noise, -1.0, 1.0)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "noisy_hum.wav"
            sf.write(str(src), noisy, sr)
            _, m = preprocess_audio_with_metrics(src, output_dir=tmp_path / "out", prop_decrease=None)
            self.assertTrue(
                "heavy_background_noise" in m["conditions_detected"]
                or "low_freq_hum_or_rumble" in m["conditions_detected"]
            )
            self.assertTrue(any("highpass_filter" in s for s in m["steps_applied"]))
            self.assertEqual(m["prop_decrease"], 0.80)
            # Removing the loud 60 Hz hum must sharply reduce low-frequency rumble ratio
            self.assertLess(m["after"]["low_freq_rumble_ratio"], m["before"]["low_freq_rumble_ratio"])
            self.assertLess(m["after"]["low_freq_rumble_ratio"], 0.05)

    def test_echo_detected_and_suppressed(self):
        sr = 16000
        # Speech bursts with silence between them so 180 ms echo tail is clearly audible
        burst = self._synth_voice(sr, 0.35, f0=180.0, amp=0.45)
        gap = np.zeros(int(sr * 0.8), dtype=np.float32)
        dry = np.concatenate([burst, gap, burst, gap])
        delay = int(0.180 * sr)
        echoed = dry.copy()
        echoed[delay:] += 0.65 * dry[:-delay]
        echoed[2 * delay :] += 0.30 * dry[: -2 * delay]
        echoed = np.clip(echoed, -1.0, 1.0)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "echo.wav"
            sf.write(str(src), echoed, sr)
            _, m = preprocess_audio_with_metrics(src, output_dir=tmp_path / "out", prop_decrease=None)
            self.assertTrue(m["before"]["has_echo"])
            self.assertIn("echo_or_reverb", m["conditions_detected"])
            self.assertIn("mild_dereverb_tail_attenuation", m["steps_applied"])
            val = validate_audio_extraction(
                transcript="testing echo detection",
                before_quality=m["before"],
                audio_quality=m["after"],
            )
            self.assertIn("AUDIO_ECHO_DETECTED", {w["rule"] for w in val["warnings"]})

    def test_volume_extremes_quiet_clipped_and_swings(self):
        sr = 16000
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)

            # 1. Ultra-quiet recording
            quiet = self._synth_voice(sr, 1.2, f0=165.0, amp=0.015)
            q_path = tmp_path / "very_quiet.wav"
            sf.write(str(q_path), quiet, sr)
            _, mq = preprocess_audio_with_metrics(q_path, output_dir=tmp_path / "out", prop_decrease=None)
            self.assertIn("very_quiet", mq["conditions_detected"])
            self.assertGreater(mq["after"]["dbfs"], mq["before"]["dbfs"])

            # 2. Severely clipped / too loud recording
            clipped = np.clip(self._synth_voice(sr, 1.2, f0=165.0, amp=6.0), -1.0, 1.0)
            c_path = tmp_path / "clipped.wav"
            sf.write(str(c_path), clipped, sr)
            _, mc = preprocess_audio_with_metrics(c_path, output_dir=tmp_path / "out", prop_decrease=None)
            self.assertIn("severe_clipping", mc["conditions_detected"])
            self.assertLessEqual(mc["after"]["peak"], 0.90)
            val_c = validate_audio_extraction(
                transcript="loud clipped speech",
                before_quality=mc["before"],
                audio_quality=mc["after"],
            )
            self.assertEqual(val_c["status"], "FAILED")
            self.assertIn("AUDIO_SEVERE_CLIPPING", {r["rule"] for r in val_c["failed_rules"]})

            # 3. Extreme volume swings (quiet word followed by loud shout)
            swings = np.concatenate([
                self._synth_voice(sr, 0.8, f0=150.0, amp=0.05),
                self._synth_voice(sr, 0.5, f0=150.0, amp=0.90),
                self._synth_voice(sr, 0.8, f0=150.0, amp=0.05),
            ])
            s_path = tmp_path / "swings.wav"
            sf.write(str(s_path), swings, sr)
            _, ms = preprocess_audio_with_metrics(s_path, output_dir=tmp_path / "out", prop_decrease=None)
            self.assertIn("extreme_volume_swings", ms["conditions_detected"])
            self.assertIn("soft_dynamic_compression", ms["steps_applied"])

    def test_silence_and_duration_extremes(self):
        sr = 16000
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)

            # 1. Excessive internal silence (long 3.5 s dead-air gap)
            short_voice = self._synth_voice(sr, 0.5, f0=170.0, amp=0.35)
            long_gap = np.zeros(int(sr * 3.5), dtype=np.float32)
            gapped = np.concatenate([short_voice, long_gap, short_voice])
            g_path = tmp_path / "long_silence.wav"
            sf.write(str(g_path), gapped, sr)
            _, mg = preprocess_audio_with_metrics(g_path, output_dir=tmp_path / "out", prop_decrease=None)
            self.assertIn("excessive_silence", mg["conditions_detected"])
            self.assertGreater(mg["internal_silence_trimmed_seconds"], 1.5)

            # 2. Ultra-short clip (< 0.25 s)
            tiny = self._synth_voice(sr, 0.08, f0=200.0, amp=0.3)
            t_q = measure_audio_quality(tiny, sr)
            self.assertIn("too_short", diagnose_audio_conditions(t_q))
            val_t = validate_audio_extraction(transcript="hi", before_quality=t_q, audio_quality=t_q)
            self.assertIn("AUDIO_TOO_SHORT", {r["rule"] for r in val_t["failed_rules"]})

    def test_music_tag_filter_and_vocal_isolation(self):
        from extract_audio import _is_non_speech_tag_only
        from preprocess_audio import isolate_vocals_from_music

        self.assertTrue(_is_non_speech_tag_only("[Music]"))
        self.assertTrue(_is_non_speech_tag_only("(upbeat background music)"))
        self.assertTrue(_is_non_speech_tag_only("♪ ♫"))
        self.assertTrue(_is_non_speech_tag_only("music only"))
        self.assertFalse(_is_non_speech_tag_only("[Music] Hello everyone, total is 500"))
        self.assertFalse(_is_non_speech_tag_only("Order ID 48291"))

        sr = 16000
        voice = self._synth_voice(sr, 1.5, f0=180.0, amp=0.3)
        t = np.linspace(0, 1.5, int(sr * 1.5), endpoint=False)
        sub_bass = (0.35 * np.sin(2 * np.pi * 45.0 * t)).astype(np.float32)
        cymbal = (0.20 * np.sin(2 * np.pi * 6500.0 * t)).astype(np.float32)
        mixed = np.clip(voice + sub_bass + cymbal, -1.0, 1.0)
        isolated = isolate_vocals_from_music(mixed, sr)
        self.assertEqual(isolated.shape, mixed.shape)
        self.assertFalse(np.isnan(isolated).any())
        # Verify out-of-band sub-bass (45 Hz) energy was heavily attenuated
        spec_before = np.abs(np.fft.rfft(mixed)) ** 2
        spec_after = np.abs(np.fft.rfft(isolated)) ** 2
        freqs = np.fft.rfftfreq(mixed.size, d=1.0 / sr)
        bass_ratio_before = float(np.sum(spec_before[freqs < 80]) / (np.sum(spec_before) + 1e-12))
        bass_ratio_after = float(np.sum(spec_after[freqs < 80]) / (np.sum(spec_after) + 1e-12))
        self.assertLess(bass_ratio_after, bass_ratio_before * 0.25)


if __name__ == "__main__":
    unittest.main(verbosity=2)
