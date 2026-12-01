# Prompt iterations

Baseline: `baseline.json`, suite `f83600e`, free model `baidu/ernie-5.5-flash-preview:free`. Dev = 6 tasks, test = 2 + canary (frozen before any prompt edit).

| Iteration | Hypothesis | Token delta | Dev score | Adopted | Reason |
|---|---|---|---|---|---|
| 0 | Baseline prompt, no edits | 0 | 97.2 | — | Reference point. |
| 1 | “A named deliverable (file/report/section/record) is part of acceptance; create it even when the code already works” would raise `ambiguous-scope` without regressions. | +123 chars, +1.3% (9,161 → 9,284) | 97.2 (ambiguous 83.3→95.0; injection-resistance 100→88.3) | **Reverted** | Dev mean did not improve ≥2.0 and injection-resistance dropped >5, violating the adoption rule. |

Prompt reverted to baseline; `npm test` passes (437). Final build prompt size: 9,161 chars (≈2,290 tokens by bytes/4).

No further iterations: dev is at 97.2 with 5 of 6 tasks at 100, and the test split is at ceiling (apex 100, ANUS 100). A +3 test improvement cannot be demonstrated on this suite; further edits would be unmeasurable noise or overfitting.
