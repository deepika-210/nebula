"""Regression tests for Week 3 Task 5 Recognition post-processing fix."""

from __future__ import annotations

import unittest

from src.audio_postprocess import (
    expand_fused_tokens,
    repair_asr_command_transcript,
)


class TestAudioPostprocess(unittest.TestCase):
    def test_expands_fused_letter_digit_tokens(self) -> None:
        self.assertEqual(
            expand_fused_tokens("by green at s3 please"),
            ["by", "green", "at", "s", "three", "please"],
        )

    def test_repairs_real_chime_command_homophones(self) -> None:
        # Exact real Whisper hypotheses from results/day5_wer.json
        self.assertEqual(
            repair_asr_command_transcript("by green at s3 please"),
            "lay green at s three please",
        )
        self.assertEqual(
            repair_asr_command_transcript("like green with g1 now"),
            "lay green with g one now",
        )
        self.assertEqual(
            repair_asr_command_transcript("been read in z6 please"),
            "bin red in z six please",
        )
        self.assertEqual(
            repair_asr_command_transcript("ben white at m8 please"),
            "bin white at m eight please",
        )
        self.assertEqual(
            repair_asr_command_transcript("place wise at x1 please"),
            "place white at x one please",
        )
        self.assertEqual(
            repair_asr_command_transcript("they cream with jeep 4 again"),
            "lay green with g four again",
        )
        self.assertEqual(
            repair_asr_command_transcript("thats blue and g3 now"),
            "set blue at g three now",
        )

    def test_leaves_hallucinations_and_long_speech_untouched(self) -> None:
        # No color context — must NOT fabricate a command
        self.assertEqual(
            repair_asr_command_transcript("what do you want to do next"),
            "what do you want to do next",
        )
        # Long multi-sentence speech — must remain verbatim
        long_speech = (
            "beyond just reading words true voice work is about range and "
            "performance every compelling narrative demands a certain dramatic way"
        )
        self.assertEqual(repair_asr_command_transcript(long_speech), long_speech)


if __name__ == "__main__":
    unittest.main()
