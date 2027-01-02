# NEXORA / NEBULA — Week 3 Task 5: "What Failed" Report

**Date:** 2027-01-02 | **Branch:** `dev` | **Dataset:** **45 labelled samples** (215 fields) — 15 audio (`results/day5_wer.json` + `baseline_wer.json`), 10 PDFs (`frontend/public/datasets/pdfs/`), 20 receipts (`data/receipts/ground_truth.json`).

---

## 1. Error Category Breakdown (Before vs. After)

| Error Category | Before | % Share | After | Change |
| :--- | ---: | ---: | ---: | ---: |
| **Recognition** *(targeted #1)* | **37** | **40.7%** | **20** | **-17** |
| Input quality | 23 | 25.3% | 21 | -2 |
| Normalisation | 21 | 23.1% | 6 | -15 |
| Template/mapping | 4 | 4.4% | 4 | 0 |
| False alarm | 3 | 3.3% | 3 | 0 |
| Missed by checks | 2 | 2.2% | 2 | 0 |
| Preprocessing damage | 1 | 1.1% | 1 | 0 |
| **Total Wrong Fields** | **91** | **100.0%** | **57** | **-34 (-37.4%)** |

---

## 2. Before vs. After Summary

- **Overall Field Accuracy:** `57.67%` (124/215) → **`73.49%` (158/215)** (**`+15.82 pp`**)
- **Targeted #1 Category (`Recognition`):** `37` → **`20`** (`-17` errors)
- **Secondary Gain (`Normalisation`):** `21` → **`6`** (`-15` errors — fused letter-digit tokens resolved alongside slot alignment)
- **Regression Check:** **PASS** — zero categories increased in error count.
- **Fix Module:** [`src/audio_postprocess.py`](../src/audio_postprocess.py) (`expand_fused_tokens` + context-gated `repair_asr_command_transcript`), covered by [`tests/test_audio_postprocess.py`](../tests/test_audio_postprocess.py). Long free-form speech (>10 words) and hallucinations without valid color context are intentionally left untouched.

---

## 3. Three Real Failure Cases (from `reports/task5_error_breakdown.json`)

1. **`s2_lgas3p_clean.wav` — `token_1` / `token_4` / `token_6` (`Recognition` + `Normalisation`)**
   - **Expected → Predicted:** `lay green at s three please` → `by green at s3 please` (`token_6`: `please` → `<missing>`).
   - **Root Cause:** Whisper fused spoken `"s three"` into `"s3"`, shifting trailing slot alignment by 1 (causing `please` to appear missing), and misheard `"lay"` as phonetic homophone `"by"` under noisy CHiME-1 conditions.
   - **Fix Applied:** `repair_asr_command_transcript()` splits fused alphanumeric tokens (`s3` → `s three`) and repairs `"by"` → `"lay"` strictly inside short verb-color command context. Result: **6/6 slots recovered**.

2. **`s3_briz6p_clean.wav` — `token_1` / `token_2` / `token_4` / `token_6` (`Recognition` + `Normalisation`)**
   - **Expected → Predicted:** `bin red in z six please` → `been read in z6 please` (`token_6`: `please` → `<missing>`).
   - **Root Cause:** Short noisy command caused homophone confusion (`bin`→`been`, `red`→`read`) plus fused `"z6"` shifting `token_6` out of alignment.
   - **Fix Applied:** Context-gated homophone repair + fused-token expansion restored all **6/6 tokens** without altering conversational transcripts (`20261219_115236_Trim1_clean.wav` stayed verbatim).

3. **`04_math_mismatch_fee_receipt.pdf` — `total` & `validation_status` (`Template/mapping` + `Missed by checks`)**
   - **Expected → Predicted:** `total`: `9500.00` → `<unmapped>`; `validation_status`: `FAILED` → `PASSED`.
   - **Root Cause:** PDF prints `"Printed Total: 9,500.00"` instead of canonical label `"Total Paid"`, so `templates.py` left `total` unmapped; without a mapped total, the line-item sum mismatch (`10,000` vs `9,500`) was not caught in this template-only pass.
   - **Fix Status:** Kept unchanged in this iteration to isolate the #1 category fix (`Recognition`). Next step: add label alias mapping (`Printed Total`, `Grand Total`, `Total Due`) inside `templates.py` + deterministic line-item sum check.

---

## 4. One Unsolved Problem (Honest Limitation)

- **Case:** `08_blurry_scanned_invoice.pdf` (`invoice_no`: `SCN-2026-0881` → `<no text layer>`, `total`: `13747.00` → `<no text layer>`) and heavily blurred real receipt `receipt_02.jpg` (`sharpness=18.3`, well below the `50.0` clarity threshold). *(Audio parallel: severely garbled clips like `s4_lbix1n_clean.wav` → `"what do you want to do next"`.)*
- **Why It Remains Hard:** `pypdfium2` extracts **0 embedded characters** from image-only raster PDFs, and extreme Gaussian/motion blur destroys edge contrast needed by both classical OCR and sharpening filters—attempting to guess fields risks hallucinated financial numbers.
- **Concrete Next Step (Post-Jan 5):** Add an automatic raster-fallback router in the Python document path: detect 0-char PDF pages, render at 200 DPI via `pypdfium2`, apply adaptive CLAHE + deskew from `src/image_utils.py`, route to PaddleOCR / Gemini Vision when sharpness ≥ 35, and **explicitly abstain to `NEEDS_HUMAN_REVIEW`** whenever Laplacian sharpness < 35.

---

*Reproduce:* `python error_analysis.py --phase baseline && python error_analysis.py --phase after` | *Tests:* `python -m unittest tests/test_audio_postprocess.py tests/test_templates.py -v` (11/11 OK).
