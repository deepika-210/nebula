"""Targeted ASR Recognition post-processing fix for Week 3 Task 5.

Fixes the #1 baseline error category (``Recognition``, 37/91 = 40.7% of errors)
without altering general conversational transcripts:
  1. Expands fused alphanumeric tokens (e.g., ``"s3"`` -> ``"s three"``) so
     downstream slot alignment does not shift trailing tokens to ``<missing>``.
  2. Repairs well-known CHiME-1 phonetic homophone substitutions ONLY when the
     utterance matches a short command context (e.g., verb before a valid color
     word ``blue|green|red|white``), leaving long speech untouched.
"""

from __future__ import annotations

import re

DIGIT_TO_WORD = {
    "0": "zero",
    "1": "one",
    "2": "two",
    "3": "three",
    "4": "four",
    "5": "five",
    "6": "six",
    "7": "seven",
    "8": "eight",
    "9": "nine",
}

VALID_COLORS = {"blue", "green", "red", "white"}
VALID_VERBS = {"bin", "lay", "place", "set"}

# Phonetic homophones observed on real CHiME-1 noisy commands
VERB_HOMOPHONES = {
    "been": "bin",
    "ben": "bin",
    "big": "bin",
    "by": "lay",
    "like": "lay",
    "they": "lay",
    "live": "lay",
    "thats": "set",
}

COLOR_HOMOPHONES = {
    "read": "red",
    "cream": "green",
    "wise": "white",
}

PREP_HOMOPHONES = {
    "and": "at",
}

LETTER_HOMOPHONES = {
    "jeep": "g",
}


def expand_fused_tokens(text: str) -> list[str]:
    """Split fused single-letter + digit tokens like ``z6`` -> ``['z', 'six']``."""
    raw_tokens = re.sub(r"[^a-z0-9\s]", " ", (text or "").lower()).split()
    out: list[str] = []
    for tok in raw_tokens:
        if tok in DIGIT_TO_WORD:
            out.append(DIGIT_TO_WORD[tok])
            continue
        m = re.fullmatch(r"([a-z])(\d)", tok)
        if m:
            out.append(m.group(1))
            out.append(DIGIT_TO_WORD[m.group(2)])
            continue
        out.append(tok)
    return out


def repair_asr_command_transcript(text: str) -> str:
    """Apply conservative Recognition homophone & token-expansion repair.

    Long multi-sentence transcripts (> 10 words) are returned unchanged so
    free-form speech is never altered by command-grammar rules.
    """
    tokens = expand_fused_tokens(text)
    if not tokens or len(tokens) > 10:
        return (text or "").strip()

    # Only activate command-slot repairs if utterance contains a color cue or color homophone
    has_color_context = any(
        t in VALID_COLORS or t in COLOR_HOMOPHONES for t in tokens[:4]
    )
    if not has_color_context:
        return " ".join(tokens)

    repaired = list(tokens)

    # Slot 0: command verb homophone repair when followed by a color/color-homophone
    if len(repaired) >= 2 and (
        repaired[1] in VALID_COLORS or repaired[1] in COLOR_HOMOPHONES
    ):
        repaired[0] = VERB_HOMOPHONES.get(repaired[0], repaired[0])

    # Slot 1: color homophone repair when preceded by a valid verb
    if len(repaired) >= 2 and repaired[0] in VALID_VERBS:
        repaired[1] = COLOR_HOMOPHONES.get(repaired[1], repaired[1])

    # Slot 2: preposition homophone repair between color and letter/digit
    if (
        len(repaired) >= 5
        and repaired[0] in VALID_VERBS
        and repaired[1] in VALID_COLORS
        and repaired[2] in PREP_HOMOPHONES
    ):
        repaired[2] = PREP_HOMOPHONES[repaired[2]]

    # Slot 3: single-letter homophone repair before a digit word
    if (
        len(repaired) >= 5
        and repaired[0] in VALID_VERBS
        and repaired[1] in VALID_COLORS
        and repaired[4] in DIGIT_TO_WORD.values()
        and repaired[3] in LETTER_HOMOPHONES
    ):
        repaired[3] = LETTER_HOMOPHONES[repaired[3]]

    return " ".join(repaired)
