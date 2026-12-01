# Cross-harness benchmark — Phase 0 manifest

Date: 2026-11-29 · Branch: `bench/cross-harness` · Base commit: `f83600e` · OS: Windows NT 10.0.26300 · Node: v24.14.1

Discovery was read-only: versions, `--help`, and auth-presence checks. No model calls were made to build this manifest.

## Harness rows

| Harness | Version | Resolved path | Non-interactive invocation | Model override | Auth present | Config isolation |
|---|---|---|---|---|---|---|
| apex (repo) | 0.20.0 | `bin/apex.js` (global `apex` on PATH is 0.18.0) | `node bin/apex.js <ws> -p "<task>" --json --permissions bypass` | `--model provider:model` | OpenRouter key in APEX vault | `--home <dir>` |
| codex | 0.160.0 | `…\Programs\OpenAI\Codex\bin\codex.exe` | `codex exec -C <ws> --skip-git-repo-check --json --ephemeral --dangerously-bypass-approvals-and-sandbox "<task>"` | `-m`, `-c model_provider=…` | ChatGPT login (`codex login status` = logged in); OpenRouter via env key | `CODEX_HOME` |
| claude | 2.1.270 | `…\Roaming\npm\claude.ps1` | `claude -p "<task>" --output-format json` | `--model` | `claude auth status` → loggedIn false, no `ANTHROPIC_API_KEY` | `CLAUDE_CONFIG_DIR` |
| cursor-agent | 2026.05.05-84a231c | `…\Local\cursor-agent\cursor-agent.ps1` | `cursor-agent -p --output-format json "<task>"` | `--model` | no `CURSOR_API_KEY`, not logged in | `CURSOR_CONFIG_DIR` (unverified) |
| opencode | 2.4.3 | `…\Roaming\npm\opencode.ps1` | `opencode run --standalone --auto --format json --model <provider/model> "<task>"` | `--model provider/model` | OpenRouter stored (`opencode auth list`) | `XDG_CONFIG_HOME` (unverified) |
| copilot | not installed | `…\VS Code\bin\copilot-shim\copilot.exe` | shim reports "GitHub Copilot CLI was not found" | n/a | n/a | n/a |
| anus (pi) | 0.2.2 | `…\Roaming\npm\anus.ps1` | `anus --provider openrouter --model <id> --print --no-session --thinking off --mode json "<task>"` | `--provider` + `--model` | OpenRouter key via `OPENROUTER_API_KEY` | `--session-dir`, `--no-session` |
| ollama | 0.35.1 | `…\Programs\Ollama\ollama.exe` | runtime only | n/a | local service up (4 models) | n/a |

## Eligibility verdicts

| Harness | Verdict | Reason |
|---|---|---|
| apex | eligible | Headless one-shot, writes files, runs commands, JSON result, `--home` isolation. |
| opencode | eligible | `opencode run` is headless, `--auto` approves, `--format json`; OpenRouter credential stored. |
| codex | eligible | `codex exec` is headless; `--dangerously-bypass-approvals-and-sandbox` for tool use; `CODEX_HOME` isolation; OpenRouter provider accepted with `wire_api="responses"` (verified in a $0 smoke run). |
| anus | eligible | `--print` non-interactive, `--no-session`, approvals not interactive in print mode; OpenRouter worked in a $0 smoke run (with a "custom model id" warning). |
| claude | ineligible | No Anthropic credential (`loggedIn:false`, no `ANTHROPIC_API_KEY`) and it cannot address the Tier A OpenRouter free model. |
| cursor-agent | ineligible | No Cursor credential; model list is Cursor-hosted, no arbitrary OpenRouter provider override documented in `--help`. |
| copilot | ineligible | VS Code shim only; standalone CLI not installed. |
| ollama | not a contender | Model runtime; may appear as a provider. |

## Model tiers

**Tier A (primary, same model, $0):** `baidu/ernie-5.5-flash-preview:free`
- Listed price: prompt `$0.00`, completion `$0.00`, 1,024,000 context, tool support `true` (OpenRouter models API, fetched 2026-11-29).
- Addressable by all four eligible harnesses; each produced `SMOKE-OK` in a prior $0 smoke run.

**Tier B (native, not same-model):** not run. The objective restricts this benchmark to free models, and the only native free path is a local model that is not shared across harnesses. Tier B is reported as n/a and excluded from any claim.

## Cost estimate (before any scored run)

- Scored design: 9 tasks × 4 harnesses × 3 trials = **108 runs**.
- Price of the chosen model: **$0.00 per million tokens** (both directions).
- Estimated spend: **$0.00**. Budget cap: **$5.00**, unused.
- Failure policy: OpenRouter 429 or timeouts are recorded as failed cells. No paid fallback, no model substitution. If the free tier proves unusable, the benchmark stops and reports it rather than spending.

## Known constraints recorded up front

- `apex` on PATH is 0.18.0; all runs use `node bin/apex.js` from this branch.
- OpenRouter’s free tier rate-limits; sequential runs with randomized order and no retry are required.
- `anus` warns that the model ID is not in its catalog and uses a custom id; this is recorded per cell, not hidden.
- `codex` needs `wire_api="responses"` for this provider; set in a per-run `CODEX_HOME/config.toml`, never in the user’s global config.
- Identity: requested model is `baidu/ernie-5.5-flash-preview:free`; harness-reported identity is recorded per cell when the harness exposes it, otherwise the cell is marked `identity-unverified`.
