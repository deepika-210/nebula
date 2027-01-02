# NEXORA / NEBULA — Week 3 Task 5: "What Failed" Report (Round 2)

**Date:** 2027-01-02 | **Branch:** `dev` | **Dataset:** **45 labelled samples** (215 fields) — 15 audio (`results/day5_wer.json` + `baseline_wer.json`), 10 PDFs (`frontend/public/datasets/pdfs/`), 20 receipts (`data/receipts/ground_truth.json`).

---

## 1. Error Category Breakdown (Before vs. After Round 2)

| Error Category | Before | % Share | After | Change |
| :--- | ---: | ---: | ---: | ---: |
| **Recognition** *(Round 1 target)* | **38** | **41.8%** | **21** | **-17** |
| **Normalisation** *(Round 2 target)* | **22** | **24.2%** | **0** | **-22** |
| Input quality | 23 | 25.3% | 21 | -2 |
| False alarm | 3 | 3.3% | 3 | 0 |
| **Template/mapping** *(Round 2 alias map)* | **2** | **2.2%** | **0** | **-2** |
| **Missed by checks** *(Round 2 math check)* | **2** | **2.2%** | **0** | **-2** |
| Preprocessing damage | 1 | 1.1% | 1 | 0 |
| **Total Wrong Fields** | **91** | **100.0%** | **46** | **-45 (-49.5%)** |

---

## 2. Before vs. After Summary & Latency

- **Overall Field Accuracy:** `57.67%` (124/215) → **`78.60%` (169/215)** (**`+20.93 pp`**)
- **Total Wrong Fields:** `91` → **`46`** (`-45`, **-49.5%**)
- **Zeroed Categories:** `Normalisation` (`22→0`), `Template/mapping` (`2→0`), and `Missed by checks` (`2→0`).
- **Avg. Processing Latency:** `13.93 ms` baseline → `16.13 ms` after (`0.73s` total for all 45 samples; zero LLM calls).
- **Speed Upgrades:** `MAX_IMAGE_SIDE = 1800` in [`src/image_utils.py`](../src/image_utils.py), in-memory `mtime`-checked cache for `templates/store.json` (Python & `/api/templates`) and `reports/task5_before_after.json`, and 10-row pagination on `/uploading`.
- **Regression Check:** **PASS** — zero categories got worse. Tests: **17/17 OK**.

---

## 3. Three Real Failure Cases & Fixes Applied

1. **`s2_lgas3p_clean.wav` — `token_1` / `token_4` / `token_6` (`Recognition` + `Normalisation`)**
   - **Expected → Predicted:** `lay green at s three please` → `by green at s3 please` (`token_6`: `please` → `<missing>`).
   - **Root Cause:** Whisper fused `"s three"` into `"s3"` (shifting trailing slots) and misheard `"lay"` as `"by"`.
   - **Fix:** [`src/audio_postprocess.py`](../src/audio_postprocess.py) expands fused tokens and repairs command-context homophones only on short utterances (long speech stays verbatim). Guarded in [`tests/test_task5_regressions.py`](../tests/test_task5_regressions.py).

2. **`04_math_mismatch_fee_receipt.pdf` — `total` & `validation_status` (`Template/mapping` + `Missed by checks`)**
   - **Expected → Predicted:** `total`: `9500.00` → `<unmapped>`; `validation_status`: `FAILED` → `PASSED`.
   - **Root Cause:** PDF prints `"Printed Total: 9,500.00"` instead of `"Total Paid"`, so strict label lookup left `total` unmapped and skipped the sum mismatch (`10,000` vs `9,500`).
   - **Fix:** Added local `LABEL_ALIASES` dictionary + `check_arithmetic_consistency()` in [`templates.py`](../templates.py). Now resolved locally with **0 LLM calls** and flagged `FAILED`.

3. **`10_multipage_tax_mismatch.pdf` — `total` & `validation_status` (`Template/mapping` + `Missed by checks`)**
   - **Expected → Predicted:** `total`: `6120.00` → `<unmapped>`; `validation_status`: `FAILED` → `PASSED`.
   - **Root Cause:** `extract_document_structure()` regex omitted `%`, `$`, `,` inside labels (skipping `Subtotal (Actual 5,400.00):` and `Tax 10% (Should be $540.00):`), plus `normalize_currency_amount()` had a `\b` bug on `Rs. 15,500/-`.
   - **Fix:** Expanded label regex character class, fixed `(?<!\w)` currency boundary regex, and added `Printed Grand Total` alias + `subtotal + tax ≈ total` sanity check.

---

## 4. One Unsolved Problem (Honest Limitation)

- **Case:** `08_blurry_scanned_invoice.pdf` (`invoice_no`: `SCN-2026-0881` → `<no text layer>`, `total`: `13747.00` → `<no text layer>`) and heavily blurred real receipt `receipt_02.jpg` (`sharpness=18.3`, well below the `50.0` threshold). *(Audio parallel: severely garbled clips like `s4_lbix1n_clean.wav` → `"what do you want to do next"`.)*
- **Why It Remains Hard:** `pypdfium2` extracts **0 characters** from image-only raster PDFs, and extreme motion/Gaussian blur destroys stroke edges so guessing risks hallucinated financial numbers.
- **Next Step (Post-Jan 5):** Detect 0-char PDF pages, render at 200 DPI, run CLAHE + deskew from `src/image_utils.py`, route to PaddleOCR / Gemini Vision when sharpness ≥ 35, and abstain to `NEEDS_HUMAN_REVIEW` when sharpness < 35.

---

*Reproduce:* `python error_analysis.py --phase baseline && python error_analysis.py --phase after` | *Tests:* `python -m unittest tests/test_task5_regressions.py tests/test_audio_postprocess.py tests/test_templates.py -v` (17/17 OK).
