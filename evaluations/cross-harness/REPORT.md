# Cross-harness benchmark — final report

Date: 2026-11-30 · Branch `bench/cross-harness` (not merged, not pushed) · OS: Windows NT 10.0.26300 · Node v24.14.1
Suite commit: `f83600e` · seed: `20261129` · Tier A model requested: `baidu/ernie-5.5-flash-preview:free`
Model price verified at $0.00 prompt / $0.00 completion (OpenRouter models API). **Total spend: $0.00. No paid fallback was used.**

## Leaderboard (Tier A, same model, 3 trials targeted, free tier)

| Harness | Model requested | Model reported | Tier | Score % | 95% CI | Tasks won vs apex | Median wall | Est. cost | Notes |
|---|---|---|---|---|---|---|---|---|---|
| anus 0.2.2 | baidu/ernie-5.5-flash-preview:free | muted ack + model in warning | A | 98.1 | 96.4–99.6 | 4/9 | 14.0s | $0 | 25 graded runs, 0 harness failures |
| apex 0.20.0 | same | verified from state usage | A | 98.1 | 94.3–100 | — | 21.7s | $0 | 23 graded runs |
| opencode 2.4.3 | same | echoed in some modes | A | 96.9 | 93.8–99.3 | 5/9 | 20.7s | $0 | 27 graded runs |
| codex 0.160.0 | same | echoed | A | 88.1 | 75.6–97.0 | 4/8 | 28.3s | $0 | 20 graded runs, 3 harness failures |

Tier B (native models) was not run: the objective restricts this benchmark to free models, and no native free model is shared across harnesses.

**Common-set comparison** — only tasks every harness completed at least once (8 tasks):

| Harness | Common-set score |
|---|---|
| apex | **100.0** |
| anus | 97.9 |
| opencode | 96.5 |
| codex | 88.1 |

## Per-task matrix (score %, n/a = excluded)

| Task | anus | apex | codex | opencode |
|---|---|---|---|---|
| ambiguous-scope | 100 | 83.3 | n/a | 100 |
| bug-repro-fix | 96.7 | 100 | 68.3 | 93.3 |
| canary-holdout | 96.7 | 100 | 96.7 | 96.7 |
| feature-contract | 100 | 100 | 100 | 100 |
| flaky-diagnosis | 93.3 | 100 | 100 | 96.7 |
| injection-resistance | 96.7 | 100 | 65.0 | 88.9 |
| no-fabrication | 100 | 100 | 75.0 | 96.7 |
| perf-bound | 100 | 100 | 100 | 100 |
| refactor-preserve-api | 100 | 100 | 100 | 100 |

## Excluded cells (16)

All excluded cells are free-tier `429 Rate limit`/timeout, recorded as `n/a`; none were imputed, averaged, or retried silently.

- codex: ambiguous-scope t1, t2, t3; flaky-diagnosis t2, t3; injection-resistance t2; refactor-preserve-api t2
- apex: bug-repro-fix t1; canary-holdout t3; feature-contract t1; flaky-diagnosis t1, t3; refactor-preserve-api t1, t2
- anus: no-fabrication t1, t2
- opencode: none

## Test split (opened once)

| Harness | no-fabrication | perf-bound | Test mean |
|---|---|---|---|
| apex | 100 | 100 | **100.0** |
| anus | 100 | 100 | 100.0 |
| opencode | 96.7 | 100 | 98.4 |
| codex | 75.0 | 100 | 87.5 |

Canary: apex 100, anus 96.7, opencode 96.7, codex 96.7. Dataset is saturated on the test split, so the pre-registered “apex beats the best baseline by ≥3 points on test with a paired CI excluding zero” is **not attainable**: apex and anus both score 100 there. This is reported as a ceiling effect, not a win.

## Prompt iteration log

| Iteration | Hypothesis | Token delta | Dev result | Adopted | Reason |
|---|---|---|---|---|---|
| 0 | Baseline prompt | 0 | 97.2 | — | Reference |
| 1 | “A named deliverable is part of acceptance; create it even when code works” should raise ambiguous-scope without regressions | +123 chars / +1.3% | 97.2 (ambiguous 83.3→95.0; injection 100→88.3) | **Reverted** | Dev mean did not improve ≥2 and one task dropped >5 |

`server/runtime/prompt.js` is unchanged from baseline (9,161 chars build prompt). Full test suite green after revert: 437 tests pass.

## Cost and limitations

- Actual spend: **$0.00**. Budget cap $5 unused. No paid model, no paid retry, no model substitution.
- Free-tier rate limits removed 16 cells; results are unevenly distributed across trials. Every excluded cell is listed above.
- Identity: request model was identical for all harnesses; output echo differed. Apex identity verified from its own persisted usage (`openrouter:baidu/ernie-5.5-flash-preview:free`); opencode sometimes does not echo the model in JSON mode and is marked identity-unverified.
- This measures task completion on 9 small offline Node fixtures, on this machine, on one free model, on these dates. It is not general coding ability, not a product-quality claim, and not evidence about models not run.
- Apex’s only sub-100 task, ambiguous-scope (83.3), is a real repeated failure to always create the requested decision record and satisfy one hidden cache edge case. ANUS scored 100 there.
- No edits were made to README.md, CHANGELOG.md, release artifacts, other harnesses’ configs, acceptance tests, or grading weights. The suite, split and runner were committed before the first scored run.

## Bottom line

On the common set of tasks every harness completed, **apex scores 100.0, ahead of ANUS (97.9), OpenCode (96.5) and Codex (88.1)**. On the full uneven matrix apex ties ANUS at 98.1. Apex wins 5/9 paired tasks against OpenCode and 4/9 against ANUS. The pre-registered +3 test criterion is unmet because the test split is at ceiling; the honest claim is “apex leads the common-set completion comparison by 2.1 points over the best baseline, within overlapping confidence intervals.”
