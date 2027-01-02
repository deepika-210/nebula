# Week 2 Independent Validation & Conflict Detection Checks

Buddy-check template for verifying deterministic validation, confidence separation, conflict detection, PDF guardrails, and API resilience on branch `dev`.

| # | Check Category | Test Case / Input | Expected Result | Actual Result | Pass / Fail | Notes / Reviewer |
|---|---|---|---|---|---|---|
| 1 | Schema & Type Guard | Required field missing/blank (e.g., `Roll Number: `) | Field returned as `null` with `missing_reason`; `validation.status: "FAILED"` or flagged in `missing_fields`; zero hallucinated value | _Pending_ | ⬜ | |
| 2 | Type Check | Negative fee or invalid quantity (`amount: -50`, `qty: 0`) | `TYPE_NON_NEGATIVE_AMOUNT` / `TYPE_VALID_QUANTITY` in `validation.failed_rules`; `status: "FAILED"` | _Pending_ | ⬜ | |
| 3 | Math Validation | Line items sum to `10,000` but printed `Total` is `9,500` | `MATH_ITEM_SUM_MISMATCH` (`Total 9,500 does not match fee/item sum 10,000`); `validation.status: "FAILED"` even if OCR confidence is high | _Pending_ | ⬜ | |
| 4 | Math Validation | `subtotal + tax - discount !== total` | `MATH_SUBTOTAL_TAX_TOTAL` failed rule with exact expected vs found values | _Pending_ | ⬜ | |
| 5 | Math Validation | `qty * unit_price !== line_total` | `MATH_QTY_UNIT_PRICE` failed rule flagged on exact item line | _Pending_ | ⬜ | |
| 6 | Math Validation | `amount_paid - total !== change` | `MATH_PAYMENT_CHANGE` failed rule with exact expected change | _Pending_ | ⬜ | |
| 7 | Logical Date Rule | `issue_date` later than `due_date` (e.g., `2026-12-20` > `2026-12-10`) | `LOGIC_ISSUE_AFTER_DUE` in `failed_rules`; `validation.status: "FAILED"` | _Pending_ | ⬜ | |
| 8 | Date Validity | Impossible calendar date (`2026-02-30` or `32/13/2026`) | `LOGIC_INVALID_DATE` / `invalid_date` flagged; never silently rolled over | _Pending_ | ⬜ | |
| 9 | Conflict Detection | Two passes / sources disagree on ID, amount, or venue | `conflicts[]` preserves both `value_a` & `value_b`, human-readable `explanation`, and `evidence` (`source_text` + `page`) | _Pending_ | ⬜ | |
| 10 | Cross-Page / Words Check | Numeric `Total: 9,500` vs `"Ten Thousand Only"` | `words_vs_number` conflict flagged with both values and evidence | _Pending_ | ⬜ | |
| 11 | Confidence Separation | Crisp scanned receipt with `95%` OCR clarity but broken total math | `confidence.score_pct` stays high (`~85–95%`) while `validation.status` is `"FAILED"` | _Pending_ | ⬜ | |
| 12 | Confidence Formula | Inspect `confidence` JSON payload | Contains `score`, `score_pct`, `formula` (`0.40 * model + 0.25 * format + 0.20 * quality + 0.15 * agreement`), `weights`, `signals` | _Pending_ | ⬜ | |
| 13 | PDF Guardrails | 0-byte PDF, `.jpg` renamed to `.pdf`, encrypted PDF, truncated PDF | Returns structured `FAILED` payload with `file_status` & `file_error` (no raw 500 crash) | _Pending_ | ⬜ | |
| 14 | Gemini 503 Resilience | Primary Gemini model returns HTTP `503 UNAVAILABLE` | `geminiClient.ts` retries twice (1.5s, 3s) and falls back cleanly to `gemini-2.5-flash` / `gemini-2.0-flash` | _Pending_ | ⬜ | |
| 15 | Dynamic Records API | `GET /api/records` after saving/deleting a record | Clean JSON `{ records, kpis, counts }` with `Cache-Control: no-store` header | _Pending_ | ⬜ | |
| 16 | Build & Lint | `npm --prefix frontend run lint` & `npm --prefix frontend run build` | Both exit code `0` with zero errors | _Pending_ | ⬜ | |
| 17 | Audio Ingest Guardrails | Empty `0`-byte `.wav`, fake `.wav`/`.m4a`, `.txt` via `src/ingest.py` | Blocked cleanly with `IngestionError` (no crash); valid `.wav`/`.mp3`/`.m4a` accepted | _Pending_ | ⬜ | Audio track (Member B) |
| 18 | Audio High-Conf Math Fail | Clear speech: `"subtotal 500, tax 50, total 600"` | High confidence (`>0.80`) AND `validation.status: "FAILED"` (`MATH_SUBTOTAL_TAX_TOTAL`, `high_confidence_failure: true`) | _Pending_ | ⬜ | Audio track (Member B) |
| 19 | Audio Silent Input | Silent `.wav` (all zeros) | `text: ""`, `confidence: 0.0`, `validation.status: "FAILED"` (`AUDIO_NO_SPEECH`), zero hallucinated text | _Pending_ | ⬜ | Audio track (Member B) |
| 20 | Audio Two-Pass Conflict | Raw says `order_id: 2026-A14`, cleaned says `2026-A74` | `conflicts[]` preserves both `value_a` & `value_b` with evidence; `automation_boundary.decision: "NEEDS_HUMAN_REVIEW"` | _Pending_ | ⬜ | Audio track (Member B) |
| 21 | Audio Unit Tests | `python tests/test_audio.py` | All tests pass (`OK`) covering formats, preprocessing, confidence, validation, conflicts, and WER normalization | _Pending_ | ⬜ | Audio track (Member B) |

## Sign-off

- **Author:** ___________________________ &nbsp; **Date:** _______________
- **Buddy Reviewer:** ___________________ &nbsp; **Date:** _______________
- **Branch / Commit:** `dev` / `_______________`
