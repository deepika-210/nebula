# Task 5 — Before vs. After Evaluation Comparison

- **Samples evaluated:** 45 (215 fields)
- **Targeted #1 category:** `Recognition`
- **Overall field accuracy:** 57.67% → **78.60%** (+20.93 pp)
- **Total wrong fields:** 91 → **46** (-45)
- **Avg. processing latency:** 13.93 ms → **16.13 ms** per sample
- **`Recognition` errors:** 38 → **21** (-17)
- **Regression check:** PASS (no category got worse)

| Error Category | Before | Before % | After | Change |
| :--- | ---: | ---: | ---: | ---: |
| Input quality | 23 | 25.3% | 21 | -2 |
| Preprocessing damage | 1 | 1.1% | 1 | +0 |
| Recognition | 38 | 41.8% | 21 | -17 |
| Template/mapping | 2 | 2.2% | 0 | -2 |
| Normalisation | 22 | 24.2% | 0 | -22 |
| Missed by checks | 2 | 2.2% | 0 | -2 |
| False alarm | 3 | 3.3% | 3 | +0 |
