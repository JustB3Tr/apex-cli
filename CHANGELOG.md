# 0.27.0

- **The portal has a chat app of its own.** `node bin/apex.js portal` now opens a chat screen at `/chat`: saved, non-empty chats from the same APEX home in a sidebar grouped by project, streamed answers, a receipt line per tool call with its exit code and duration, approval cards for the command that needs one, and a sign-in panel when nobody owns the home yet. The narrow layout folds the sidebar into a drawer.
- **Chat and Agent are two capability sets over one composer.** Chat can read and search the project, search a configured vault, and run shell commands you approve; Agent adds file edits, patches and Docker shell. The switch above the composer applies to the next message, the helper line under it names what the active set may do, and a blocked action says which tab to switch to instead of failing silently. Both tabs take their tool list from the same `modeAllows` check the runtime uses, so what the switch advertises is what the turn is allowed to run.
- **The console and the chat app have separate hosts.** On a real domain the apex host serves the landing page and `chat.<host>` serves the chat app; on loopback the app answers at `/chat`, because `chat.127.0.0.1` has a numeric last label and WHATWG `URL` refuses to parse it. The chat app stays read-and-ask: an edit it cannot make points at the Agent tab instead of running, and every command that does run shows the exit code it returned.
- **The landing page was rebuilt around the run ledger.** The hero shows the real chat window with both tabs, a second turn, the approval card and the receipts; below it the run ledger names the tool, the command or file, the exit code and the duration, and the provider index is read from this APEX home rather than a static list. The setup steps name the portal port and the chat host this install reports.
# 0.26.2

- MCP resource reads validate URIs before asking for approval, accept encoded spaces, and show a short preview when the response exceeds 256 KiB.
- MCP connections release pending requests when a server disconnects. Tool listings reject duplicate names on connect and refresh.
- MCP connect approvals hide credential arguments. Git status summaries omit credentials embedded in remote URLs.
- File mention completion preserves sentence punctuation, and quoted or bracketed mentions attach the same file the composer offers.
- A usable provider response with an unknown cost keeps the full reservation against the job budget. An interrupted paid request still requires billing reconciliation.
- A timed-out Windows shell no longer reports that it exited before cleanup when APEX itself killed it; the receipt names the owned tree that was terminated.

# 0.26.1

- **A symlinked draft in the Outbox is skipped again.** `importOutbox` classified the entry by resolving it first, so the check for a symbolic link never saw one and a private note reached through `Outbox/link.md` was copied into the vault. The entry is classified where it sits, and the resolved path is only used to read it afterwards.
# 0.26.0

- **A turn whose provider quoted no cost no longer fails after one request.** The request was settled as `unknown`, which parked the job as `needs_attention`; the next attempt in the same turn asked to reserve against a parked job and a working setup was reported as `APEX stopped: Job is needs_attention`. The hold still stays on the ledger for `/usage reconcile`; the job now returns to `running` once that request has settled, so the tool result is sent back and the turn completes.
- **An orphaned lock-recovery tombstone no longer wedges a document.** When a contender published `<file>.lock.recovered-<owner token>` and died before retiring the lock, every later contender found the tombstone present and gave up, and the document stayed busy for good. The tombstone now records its claimer and is adopted when that claimer is gone.
- **A patch whose name cannot be installed no longer stages a stray file.** A colon in the basename is an alternate data stream on Windows, so staging landed beside the target under a name derived from it.
# 0.25.2

- **A pasted Slack, Stripe, GitLab, Heroku or SendGrid key is now redacted.** `scrub` matched `sk-`, `gh*_`, `npm_`, `hf_`, `AIza`, AWS and JWT shapes only, so a key pasted into a chat went into the transcript, the exported bundle and the vault excerpt exactly as written. The vendor prefixes here carry no hint of being a key, which is why the gap survived: `xoxb-`, `glpat-`, `HRKU-` and `SG.` read as ordinary text. All five families are redacted now and `detectSecrets` names them, so a warning can say *Slack token* instead of *something*.
- **The redaction anchors were reworked.** The old `\b` could not open before a `-`, so prefixed tokens needed a lookbehind; keys sitting next to `_`, `-`, a quote or a parenthesis are redacted now. Git SHAs and UUIDs are still left alone, because redacting every 40-character hex string would turn every diff into noise.
- **An NTFS alternate data stream no longer returns a protected file.** `.env:STASH` was readable while `.env` was refused: the guard ended a name at a separator, and `name:stream` has neither, so the stream was never matched — and unlike `::$DATA`, a named stream does not collapse back to its file when resolved. Protected names are now judged with the stream suffix removed, and streams on protected files are refused before `realpath` can turn the refusal into an unrelated `ENOENT`.

# 0.25.1

- **A refused edit now says what is wrong with the edit.** `patch_file` answered every bad replacement with `Invalid bounded replacement` or `must match exactly once`. Neither names the fault, so the obvious move - check the fields, check for a repeated literal, count the matches - was invisible. A 20B model asked for a one-character fix sent `{search, replace}`, was told only that the replacement was invalid, guessed again four times, and spent 53,279 tokens without ever touching the file. The refusal now names the two fields, echoes the keys it actually received, separates *no such text* from *that text appears N times*, and on a count mismatch reports both the number found and the number expected. Nothing is written unless the whole batch lands.
- **The `patch_file` description leads with the shape of a replacement.** It said "exact literal replacements" and left the field names to the JSON schema, which is not what a model reads when it is deciding what to send.
- **A failed benchmark run no longer reports zero tokens.** The usage line is printed only on success, so every failed run was counted as free and the harness comparison understated APEX's cost by exactly the runs it got wrong.

# 0.25.0

- **`@` points at a file while you type.** Claude Code, Gemini CLI and Codex CLI all let you name a file mid-sentence; APEX did not. Type `@` in the composer to browse the project, keep typing to narrow by filename or by path, and press Tab to complete only that token - the words around it are left alone, including when you move the caret back to fix one. The file is read when the message is sent, never while typing, within a bounded budget (8 files, 24 KB, 12 KB each), and through the same reader as the agent's own file tools, so sensitive paths and vault boundaries still hold. A mention that cannot be read is named in the transcript instead of disappearing, and dependencies, build output and the audit trail stay out of the list so it shows the code rather than the checkout.
- **`/undo` shows your checkpoints instead of asking you to remember an ID.** `/rewind CHECKPOINT_ID` is unchanged; `/undo` with no argument lists the twelve most recent saved checkpoints with their commit and saved time, and restores the one you pick under the same clean-working-tree guard. `/undo CHECKPOINT_ID` behaves exactly like `/rewind`.
# 0.24.0

- **A cancelled menu no longer leaves a phantom command in the transcript.** Typing `/model` and pressing Esc used to leave `> /model` in the scrollback as if the command had run. The line is now taken back out when a menu ends without a choice; a menu that answered keeps its line.
- **Dialogs stopped repeating `F6 copy · F7 paste` on a row of their own.** The hint now names only the clipboard key relevant to the current menu, so the `Esc` route is no longer competing with clipboard noise. F1 still explains both keys.

# 0.23.0

- **Configuration checkpoints** (Home -> Set up -> Configuration checkpoints): save the settings you are happy with now and return to them later. A checkpoint holds only the model, mode, permissions, effort, spending limit, context policy, cache timer, animation, provider endpoints and custom provider definitions. Credentials, chats, files, rooms and account state are never part of one, and a restore asks first and shows exactly which settings would change.
- **The setup checklist stopped being wallpaper**: it now lists only what is genuinely not ready - no model, a provider key that is neither saved nor in the environment, a paid provider without a spending limit - and every row names the command that fixes it. In a wide terminal the rows are clickable and run that command.
- **The plain terminal now shows where a menu sits**: breadcrumbs such as Home > Set up appear above the title, so the plain mode reads like the rich one.
- **The Home menu works in plain mode**: over SSH, on a dumb terminal or with `--plain`, `/home` lists the same doors as a numbered menu, so pins, aliases and checkpoints are reachable without a rich terminal. The full command list is still left out there, because a plain terminal reads rather than browses.
- A restored configuration takes effect in the running terminal, not only in the stored settings.
- A personal alias whose target is not available - a disabled plugin, for example - says so instead of failing as an unknown command, and Home shows that alias as unavailable rather than hiding it.
- A one-shot run (`apex -p "..."`) warns on the console when the request looks like a credential, because there is no terminal to ask in.

# 0.22.0

- **Safe Paste**: a message that carries a likely credential - provider key, GitHub token, AWS key, JWT, private key or connection string with a password - is noticed locally before the first request. The warning names the kind and never repeats the secret, and offers edit, send once or do not send. Nothing is sent until you choose, and ordinary text is never slowed down.
- **My APEX**: Home has one door for your own pins and aliases. Pin the commands you use and give a command a personal name such as `/notes` that runs `/vault`. Preferences live on this computer, are never uploaded, and an alias can never shadow a built-in command.
- **Portal chats are per account**: each signed-in portal account sees and exports only its own chats. A guest starts its own conversation instead of reading the owner's history, and a chat made in the terminal belongs to the owner. The portal has a **New chat** action so every account can start one.
- **Release runway**: `npm run release:verify` runs the tests and the runtime self-test, packs once, proves the tarball matches the checkout, installs that exact tarball into a disposable prefix and records the digest with what was checked. It never publishes, pushes or spends money.
- Package verification works with a relative tarball path, so the same proof runs on Windows, macOS and Linux.

# 0.18.0

- Restore large APEX branding with concise welcome and command hints; compact composer and model footer.
- Guided provider, vault, MCP and room workflows; one usage summary after a complete response.
- Fix terminal redraws and extend bounded tool workflows and slow-request allowance.
- Improve guarded edits, streaming recovery, process cleanup and evidence-based completion reporting.

# Changes

## 0.17.10

- Guarded literal patches support an explicit exact occurrence count for efficient repeated renames; unique-match defaults, full-file hash checks and size limits remain enforced.
- Budget stops also return a local evidence handoff without spending on an extra summary request. Numerical requirements should be checked with failing assertions, not printed measurements.

- Host process deadlines, cancellation and output limits terminate the owned Windows process tree before the shell; POSIX commands use an owned process group. Cleanup results and original exit codes are recorded.
- Repeated failed verification against unchanged source is blocked even if the model changes its explanation; narrower checks and source changes remain allowed.
- The last request of runs with at least three requests is reserved for a tool-free handoff within the existing budget. Exhausted work remains incomplete with a nonzero CLI exit and an evidence-backed local report; no false completion or extra paid retry.
- Earlier stop guidance and stronger acceptance checks cover non-empty async settlement, slot refill, getter validation and measured byte limits.


## 0.17.9

- Completed streamed provider failures retain late billing receipts and show the provider diagnostic; known charges settle without automatically replaying the failed request.

- Team reviewers read scoped committed worker source with a dedicated read-only tool and receive actual worker command receipts. Review is bounded to eight requests and remains independent of execution verification.
- Agent status reconciles successful merges and equivalent cherry-picks, including /agents, /board and /integrate.
- Productive tasks default to 32 model turns, configurable from 1 to 100 with maxToolTurns (or legacy APEX_MAX_TURNS), and receive a near-limit notice. Spending limits remain enforced.
- Windows shell guidance specifies PowerShell 5.1 syntax; malformed hash patches return actionable read/hash recovery while preserving source.
- Team cancellation propagates to workers and skips a new review after cancellation.


## 0.17.4

- Windows host model commands beginning with bare npm/npx resolve to the Node-installed .cmd launcher, with execution receipts and unchanged OS execution policy.
- Model whole-file writes create new test files but cannot replace existing tests. Existing tests require read/hash/patch, preserving source review and stale-write checks.
- Verification guidance emphasizes focused checks, preserving imports and stopping after verified completion.


## 0.17.3

- Explicit `/permissions bypass` mode in setup and menus, plus an invocation-only `--bypass-permissions` flag. Personal tool approvals are logged and skipped, while Plan, billing, ownership and private-file restrictions remain enforced.

- Build tools request runtime permission directly; one-shot `--approve` is explained to the model without bypassing runtime checks.
- `read_file` returns bounded structured content with its exact full-file SHA-256 for guarded patching. Stale/incorrect hashes remain rejected with recovery instructions.
- One-shot jobs parked for human input exit with code 2; successful completion remains 0 and runtime errors remain 1.


## 0.17.2

- Guided menus for provider, MCP, vault, Git, sharing, job and extension commands; complete argument shortcuts still work.
- First-run execution profile choice and optional personal turn limit. Zero means no personal spending limit; explicit job, peer and sponsored allowances retain their limits.
- Installed-image and public-file Docker pickers, accurate execution footer and `/effort med` shortcut.


## 0.15.0

- `/vault` opens a native terminal graph of actual Markdown/wiki/embed connections, with search, selection, local note inspection, backlinks, privacy filtering, zoom/pan and a plain-text alternative. Missing/ambiguous links are explicit; no model request or browser starts.
- The Obsidian plugin adds a local SVG big-picture view with matching parsing, note-opening callbacks, one-hop search, private filtering and zoom/pan. Its parser is bundled for portable loading without a runtime Node/CDN dependency. Actual desktop/mobile app loading remains unverified.
- Reviewed shared/local JSON Canvas exports reference actual notes, remain inside the selected vault and reject changed source notes. Private references are withheld from shared graphs instead of becoming named missing nodes.
- Vault recovery resolves basename links across custom folders. Untagged custom notes stay private in shared retrieval; hidden/draft/escaping paths remain blocked. Full source transcripts are preserved.
- `/vault plugin-update` previews hashes, backs up managed files, preserves custom extras/settings, refuses enabled/stale/symlinked updates and rolls back matching writes after failure. It never auto-enables or deletes backups.
- Current vault guide, local delivery/remaining-work status and release documentation distinguish local installation from public publication. Streaming, large-state scaling and real-device/provider validation remain explicit future work.

## 0.14.0

- Shell mode uses `!` as the composer/submission marker and hides the mode prefix from command text. Home/left/word deletion, pasted commands, history recall and exiting shell mode preserve the actual command.
- Opt-in remote decision inbox: controllers inspect exact proposals, changes, comments and expiry. Only the selected host's decision-owner membership can accept/reject/comment. Device/host binding, stable action IDs, read-only reconciliation and fresh causal validation prevent silent replay. Answers never start work or grant tools. Mobile Inbox/Chat views are separate.
- Durable explicit offline outbox for messages and decision proposals/comments/revisions, with audiences, membership fingerprints, parent versions, expiry and acknowledged/unknown/conflict states. No background flush, queued inference or offline acceptance.
- Sponsorship remains disabled by owner choice. Categorized APEX progress reports link selected result receipts and export after preview. No funding destination, payments or sponsored allowance enabled.
- Licensed public collaboration diagnostics, data-only private-pack import, isolated Plan tools, exact-field assessors, shared total caps, raw results and labelled external/manual evidence. Ambiguous paid failures stop remaining cases and preserve holds.
- Optional configured-model compatibility profiles and dated route dossiers. No model installation, default-provider change, endpoint hosting, listing or automatic chat admission; API operations and general quality remain unverified.
- Windows ConPTY shell-marker/menu proof and Chromium mobile/desktop decision approval over a real encrypted local hub. Zero paid inference and no public publication.

## 0.13.0

- Context recovery instructions and read-only `vault_search`, `vault_read` and `project_map_query` tools. Interactive recovery asks before a model request when history is trimmed or a known cache-window estimate elapsed. Choices are bounded full reread, selective vault/link recovery, recent context or cancellation. `/recover` selects the next turn's strategy without inference. Private checkpoint excerpts preserve links to original saved messages; shared sessions never retrieve private notes.
- `/credit`: authenticated room proposals, exact credited-member approval/revocation, uncertain-publication reconciliation and explicit receipt attribution. No automatic Git coauthors, public identities or licensing claims.
- `/clinic`: original willing-maintainer guide, consent attestations, one-issue records and selected receipt/review links. Remote acceptance remains a human-recorded observation; no outreach or real-project acceptance is fabricated.
- `/recipes`: three original contract-backed workflows in `apex-dev`, frozen-snapshot contract inspection and separate static/fixture/user-outcome evidence. Installed recipe hashes must match before invoking the current recipe. Metadata grants no permissions.
- `/capabilities`: exact configured API-route observations with explicit text/tool/client-cancellation probes, isolated project state, finite ledger caps and no retry/fallback. Serving host, task quality and server-side cancellation remain unproven.
- `/console` and `/board`: keyboard menus for people, local agents, pending answers, tasks, decisions, evidence and costs; plain structured text is available without a TTY. Live membership failures retain the local board with a visible notice.
- Windows ConPTY walkthrough verifies the recovery choice and cancellation before POST plus the new menus. Source regressions cover real encrypted-peer attribution, shared-vault privacy, bounded rereads, recipe integrity and isolated capability probes. No paid inference or public publication performed.

## 0.12.0

- `/packet`: selected excerpts and chat records, exact previews and diffs, explicit audience, purpose, expiry, source freshness and immutable revisions. Uncertain publication reconciles read-only without replaying the send.
- `/handoff`: deterministic private resume briefs from pending work, Git state, actual evidence, unresolved integrations and billed/held costs. Shared MCP handoffs omit private jobs, costs and memory.
- `/vault-task`: typed Obsidian drafts, explicit promotion to versioned room offers, increasing draft revisions and adjacent outcome notes that preserve human edits. Markdown never starts a job or approves work.
- `/map`: typed declared relationships, citations, stale/archived records, incremental changes, bounded queries and shared-only JSON Canvas export. Private execution/memory records stay out of shared maps.
- `/receipt`: selected result records exported as static HTML, Markdown or JSON after exact preview. Model text, human claims, shell/tool evidence and unresolved billing remain distinguishable; changed source records invalidate stale exports.
- Actual Windows terminal walkthrough, isolated Chromium receipt rendering, Obsidian SDK fixtures and encrypted-room/MCP tests. Actual Obsidian desktop loading remains unverified. No paid inference, publication or deployment performed.

## 0.11.0

- Guided collaboration menu and isolated two-person rehearsal using real Git/HTTP plus labelled fixture inference, with no paid calls.
- Authenticated room task agreements: counteroffer/confirmation, exact-version acceptance, separately confirmed read-only execution with an allowance, manual delivery and sender acknowledgment. Dependency cycles, stale bases and duplicate runs stop with evidence preserved.
- Versioned human-owned decisions with comments/challenges, owner-only acceptance and superseding proposals. Locally synced accepted decisions and active work enter model context as untrusted references, never permission grants.
- Expiring file/interface claims with branch/base and bounded matching changed-file metadata, overlap warnings and owner acknowledgments. Claims remain advisory.
- Selected-source/shared-record project passports: exact preview, new-file export, validated untrusted import, MCP resources and confirmed official Codex/Claude handoff with local version checks.
- Durable chat forks with parent/cutoff lineage, preserved tool exchange snapshots and inherited-usage exclusion. Account backups retain lineage and inherited usage; they retain their existing text-only restore boundary.
- GitHub repository/issues/PR adapters and verified Vercel preview adapter, human account/target menus, official login handoffs, bundled MCP tools and two inert workflow plugins. No live publication or deployment is performed by the build.
- Integration publication intents and uncertain outcomes persist; additional publications stop until the human records a verified outcome. No automatic paid/action replay, Git push, PR merge or production deployment.


## 0.10.0

- Centered terminal popup setup with existing/create/skip vault choices, provider/model search, short price/ceiling prompts and permissions. The new wizard runs once per profile and retains the existing theme.
- `/model` now filters by provider before model search. `/effort` persists effort and applies native controls only on supported routes, with explicit prompt-guidance fallback elsewhere.
- At 110×32 or larger, show usage, latest request context/capacity, price estimates, actual rolling history-trim thresholds and connected/inactive/disabled MCP rows. Click a row or use F4 to configure it.
- MCP popups support inspect, enable/disable, approved connect, hidden credentials, confirmed removal and curated marketplace configuration.
- Known model context capacity adds an approximate 80% input trim threshold, while retaining independent message/byte bounds and original saved history. No semantic model summary or tokenizer-exact counter is claimed.
- Raw terminal control reports and mouse sequences are isolated from user input. Menus preserve unsent drafts and restore the previous terminal screen.


## 0.9.0

- First interactive launch offers optional vault initialization, multiple provider setups and an explicit permissions choice. Setup persists once per profile and can be reopened with `/setup`.
- Slash-command picker with prefix matching, arrow selection, Tab completion and partial-command Enter completion.
- Bottom-left permissions indicator, Ctrl+P cycling and `/permissions`. Auto uses local bounded-write and literal location/time policies; protected files and other execution/external actions still ask.
- `!` shell mode saves bounded, cancellable command/output receipts locally. Model debugging requires explicit sharing consent; `/commands` supports later inspection/sharing. Pasted shell commands need execution confirmation.
- Vault opt-out is respected during collaboration room setup. Existing chats, vaults and provider credentials are preserved.
- Windows real-terminal proof covers restart persistence, actual fixture Auto writes and declined shell-output sharing. No paid inference or npm publication.


## 0.8.0

- First clean GitHub runner exposed Windows short-path/canonical-path mismatches in Git saves and plugin skills. Root aliases are now normalized before containment comparisons, with a regression test.


- Whole-turn model context with explicit interrupted-tool unknown results, orphan/invalid-exchange handling, bounded history selection and `/context inspect`. Original transcripts remain intact.
- Read-only hub GET polling, transactional aggregate/count limits and `/room status`; existing history is preserved at capacity.
- Encrypted backup exports, confirmed verified delete/prune, offline password restore, retryable deletion tombstones and exact-byte orphan-upload recovery. No automatic pruning.
- Compatibility checks and additional protocol, quota, interruption, filesystem and offline-recovery regressions.

The document backend, semantic summaries, token streaming and broader release validation remain separate work.

## 0.7.2

- Guided `/setup` for provider/model/prices, Plan mode and a per-turn ceiling; `/collaborate` and a two-profile rehearsal.
- Transactional credential saves across processes; atomic lock-owner publication, ownerless-lock recovery and Windows rename retries.
- Terminal control-sequence containment, consistent private reads, metadata-only memory freshness, safe Git status and clean-tree pushes.
- Project-scoped plugin lifecycle and associated MCP configuration.
- Exact unpriced opt-in, validated reply/tool shapes, normalized token accounting, bounded JSON reads and preserved billing uncertainty.
- Browser same-ID submission recovery, GET-only reconnect and stable approval focus; remote help and vault-index filtering corrected.
- Current runtime, onboarding and contributor documentation, plus regression/browser/terminal/collaboration evidence.

Production scale/retention, full conversation compaction, token streaming and the broader release matrix remain open. No public npm publication or hosted service is implied.

## 0.16.0

- Live encrypted group timelines, explicit @apex invocations and personal/group terminal tabs with separate drafts/history.
- Owner-local pooled allowances, per-turn reservations, concurrent scoped agents and durable no-replay turn claims.
- Mid-turn steering at safe model boundaries, owner/requester authorization and explicit shared-context imports.
- Reviewed source snapshots across profiles, baseline/content conflict checks and retained backup receipts.
- No public release, paid inference, external hosting or sponsored usage enabled by this change.

## 0.17.0 local evolution build

- Reconciled human-waiting jobs across group chat, shared allowances and alternative implementations without replaying requests.
- Added bounded repository retrieval, lexical indexing, scoped project guidance and approved hash-guarded patches.
- Added provider-native streaming, incomplete-reply rejection, headroom budgeting and typed failures.
- Added durable task briefs, saved-chat search, evidence freshness, local phase timings and model eligibility explanations.
- Added opt-in isolated shell copies, exact expiring MCP grants, cross-platform provider credential backends and plain terminal menus.
- Added ephemeral encrypted presence, human attention, pinned requirements/orientation/changesets, portable failure cases and confined rehearsal/extension trials.
- Retains approval, privacy and original budget boundaries; no automatic paid retries or public release.

## 0.17.1 public release preparation

- Fixed Windows hosted-runner credential startup by loading the signed framework assembly directly, preserving the sanitized child environment and DPAPI protection.
- Removed native encryption startup from the vault metadata lock so unrelated key saves cannot block each other.
- Fixed canonical vault Canvas destinations through Windows folder aliases while preserving outside-vault rejection.
- Added bounded CI workers and regression coverage; 316 tests, runtime self-tests and package checks passed on GitHub.
- Refreshed the public README, package metadata and GitHub-built release-artifact workflow. Registry publication is verified separately.
