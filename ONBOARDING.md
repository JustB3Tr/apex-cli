# First project and first collaborator

Start `apex PATH`. First launch opens terminal popup menus in the existing theme: vault, optional providers, permissions, then command execution. Choose **No sandbox · host terminal** or an installed Docker image and selected public files. `/setup` reopens the guide. Existing completed setups are retained. Escape cancels the current form; earlier saved choices remain.

The final setup screen defaults to **No limit (0)** for personal per-turn spending unless an existing cap is saved. Finish immediately or choose **Change optional spending limit**. `/budget` changes it later. A positive `APEX_MAX_TURN_USD` still imposes an operator ceiling. Shared-agent allowances, sponsored usage and explicitly funded jobs retain their own limits; their $0 allowance still blocks paid work. Unlimited personal spending does not bypass permissions, missing-price checks, tool-turn limits or ambiguous billing holds.

Bare `/provider`, `/providers`, `/login`, `/endpoint`, `/models`, `/pricing`, `/permissions`, `/mode`, `/motion`, `/context`, `/repo`, `/share`, `/pack`, `/room`, `/memory`, `/job`, `/commands`, `/skills`, `/plugin`, `/team` and `/project-copy` now open pickers or guided fields. Existing complete argument commands remain available for scripts and shortcuts. `/mcp` or `/mcp setup` offers installed servers, marketplace recipes and custom HTTP or executable setup, without writing JSON. `/vault setup` opens vault setup; bare `/vault` still shows the configured graph. `/effort` opens its picker; `/effort med` is shorthand for `medium`.

Provider and model lists support search, arrows, Enter and mouse selection. Selecting a provider loads only its model catalog, never inference. Keys use hidden input and the platform credential backend described in CREDENTIAL_STORAGE.md. Paid models need catalog prices or operator estimates. Configuration does not buy credits.

Permissions and execution boundaries are independent. Host execution has no OS confinement even when approvals are enabled. Docker mode confines **model shell calls** to a selected-file copy using an already-installed immutable image. It does not sandbox `!` commands, native CLI handoffs or MCP processes. No images are downloaded by setup. The footer shows the selected project profile.

Use `/collaborate` for one two-person sequence. Hosting, invitations, Git, consent and revocation are documented in [COLLABORATION.md](COLLABORATION.md). Each person keeps their own credential, checkout, private history and vault. A peer agent runs only after its owner opts in and accepts a bounded task. Combined context does not upload private chats.

From an APEX source checkout:

```text
npm test
npm run verify:collaboration
npm run verify:terminal
```

The rehearsal creates two disposable profiles, two real Git checkouts and a separate peer process. It verifies encrypted loopback events, separate fake keys, owner consent, a Plan file-read/tool-result exchange, private-context exclusion, executable code tests in both checkouts and linked Markdown notes. No real inference provider is called. This does not prove a physical second PC, real-model quality, public TLS hosting or Obsidian desktop loading.

Remote control is optional. An unacknowledged browser submission retains its exact message, mode and request ID locally. Reload reconciles host state; explicit retry reuses that ID. POST requests never replay automatically. A record from another host/session/device cannot be replayed in a new scope. Inspect host jobs and billing before dismissing it. Recovery temporarily stores the pending prompt in browser storage, not an API key; use a trusted browser profile.

Long chats use complete bounded historical turns. `/context inspect` explains omissions and interrupted tool notices; it does not delete original chat history. `/account storage` and the explicit export/prune/offline-restore commands are documented in ACCOUNTS.md.

## Command picker and permissions

Type `/` in the main composer for matching commands. Continue typing to filter; arrows select, Tab completes, and Enter completes a partial command or submits an exact one. Escape dismisses the menu. Secret and confirmation prompts have no command suggestions. Multiline pastes stay collapsed and preserve their content.

You can also search by what you want to do: try `/friend` to find room setup, `/notes` to find the vault, or `/roblox` to find MCP tools. Choose a suggestion and press Enter again to open it. `/help` opens a searchable action menu; select an action to see its next steps.

The bottom-left bar shows Plan/Build and effective permissions. Ctrl+P cycles Ask, Auto, and read-only; `/permissions ask|auto|read-only` selects directly. Shift+Tab still switches Plan/Build. Selecting Ask or Auto explicitly enters Build; read-only enters enforced Plan. `/build` leaves read-only using Ask, rather than silently restoring Auto.

Auto uses a local rule set, not model self-approval: bounded project source/text writes may proceed, and exact `pwd` (plus `Get-Location` and `Get-Date` on Windows) may execute. Private paths, dot directories, dependency manifests, agent instruction files, unknown file types, escaping paths, other shell commands, MCP calls, delegation, memory changes and peer messages still ask. Auto decisions are recorded locally. This is not an OS sandbox, filesystem isolation, or protection from a separate program running under your account.

## Local shell mode

Type `!command` and Enter to run a user command in the current project. Windows uses PowerShell without profiles; other platforms use `/bin/sh`. These are explicit user actions even while the model is in Plan. Pasted shell commands need an extra execution confirmation. Escape clears an unsubmitted shell command; Escape/Ctrl+C cancels a running command.

Typing `!` changes the composer marker from `>` to `!` and shows SHELL/local execution. The prefix is not duplicated in command text. Home/left keep the cursor inside the command, and Backspace at its start exits shell mode while preserving the text. Paste/history retain shell mode and its execution confirmation; no command runs just because the marker changed.

Each completed command saves a local receipt with command, stdout, stderr, exit code, duration and timeout/cancellation/truncation flags. Execution is limited to 30 seconds and 200KB captured output; reaching either limit stops the owned process tree/group. Common credential patterns and secret environment values are redacted, but review output for sensitive information before sharing it. Redaction cannot recognize every possible secret.

APEX then asks before sending the receipt to the selected model, using its existing turn ceiling. Declining keeps it out of model chat history and future model context. `/commands` opens saved project receipts, `/commands ID` inspects one, and `/commands send ID` asks to share one later. A missing model preserves the receipt for later use. Commands are not replayed automatically. Interactive `/shell` and managed `/terminal` sessions remain separate and do not produce these receipts.

## Model, effort and expanded menus

`/model` opens provider selection followed by a searchable model list for that provider. If a model is absent from the catalog, type its exact ID. `/model PROVIDER:MODEL` still selects directly. Catalog metadata is saved with its observation time; missing context sizes and prices display as unknown.

`/effort` opens a menu; `/effort auto|low|medium|high|xhigh|max` selects directly. Auto leaves the provider default unchanged. Effort is saved and applied on later turns. OpenRouter reasoning controls are sent only when the model catalog advertises the parameter; Responses-compatible routes use `reasoning.effort`. Other routes receive prompt guidance, and the dashboard labels this as prompt-only. Model-specific acceptance remains provider dependent, and rejection is never automatically replayed. Effort does not raise the 4096-token response limit, tool-turn limit or spending cap. Native effort field references: [OpenRouter parameters](https://github.com/OpenRouterTeam/docs/blob/main/api_reference/parameters.mdx), [OpenAI reasoning guide](https://developers.openai.com/api/docs/guides/reasoning).

At 110 columns by 32 rows or larger, the composer shows cumulative session input/output usage, latest request-plus-reply tokens versus catalog context capacity, estimated token prices, effort, automatic history-trim thresholds and MCP states. This uses terminal dimensions, not OS fullscreen detection. Unknown usage/cost/context stays unknown. Latest request usage is not an exact count of the next prompt. When catalog context is known, the runtime also trims whole old turns near an approximate 80% input threshold, estimated from UTF-8 bytes divided by four. The independent 40-history-message and 500KB bounds still apply. This is rolling history selection, not a model-generated summary; original chats and tool receipts remain saved. A mandatory current turn that exceeds the bound fails before another model request.

Click an MCP server row or press F4 for its configuration popup. `/mcp` opens the same list at any size. Active means connected; inactive means configured but disconnected, and disabled means explicitly turned off. Menus support configuration inspection, enable/disable, approved connection, hidden credential entry, removal confirmation and curated marketplace configuration. Browsing does not start servers. Plan blocks changing/connecting integrations. Expand/shrink the terminal to show/hide the dashboard; Escape returns from menus and restores unsent composer text. Mouse reporting works with SGR-capable terminals; F4 and arrow/Enter navigation remain available.

## One-shot execution and guarded edits

`apex -p "TASK" --mode build --approve --json` explicitly approves available tool actions through the existing runtime handler. The model is told to perform authorized edits and relevant checks directly, rather than asking a duplicate permission question. Plan restrictions, ownership, credential exclusions, budgets and genuine missing-requirement questions still apply. Exit codes are 0 for completion, 1 for an error and 2 when one-shot work is parked for a human answer; the JSON retains `parked: true`.

Model `read_file` results contain `content`, `sourceSHA256`, `bytes` and `truncated`. Use the exact returned `sourceSHA256` as `patch_file.expectedHash`. The hash describes all raw file bytes even when displayed content is truncated. A stale or guessed hash returns `SOURCE_HASH_MISMATCH` with a re-read instruction; it never silently overwrites newer source.

## Bypass permissions

Choose **Build · bypass permissions** in `/permissions` or `/setup`, or launch `apex --bypass-permissions`. The menu setting is saved; the launch flag applies to that invocation unless you explicitly save a later mode choice. The footer highlights **BYPASS**. It skips approval prompts for personal model actions, including shell execution, and records `permission_decision` receipts. It also skips approval batching for those actions. Genuine missing-requirement questions still park work.

Bypass is not an OS sandbox toggle: host commands can access your user account. Plan mode, spending ceilings, unresolved billing holds, tool limits, guarded patch hashes, ownership and private-file exclusions remain enforced. Other members' group sessions do not inherit your personal bypass setting. Ctrl+P cycles Ask, Auto and read-only; entering bypass requires the explicit menu choice or command. Use `/permissions ask` to leave it.

## Windows checks and test preservation

On Windows host execution, leading bare `npm` and `npx` calls use the `.cmd` launcher next to the running Node executable when present. APEX records the resolution and preserves command arguments and exit codes. It does not alter PowerShell execution policy. Docker commands are unaffected.

Model `write_file` creates new test files exclusively. Existing test files must be read and updated using `patch_file` with the current hash, rather than replaced wholesale. Preserve existing imports and cases when expanding tests.

## File and launcher boundaries

Model file tools reject private paths and multiply linked files, including in bypass and shared modes. Use an independent public copy when you intentionally want the agent to access a hard-linked file. Internal team boards use a separate trusted write option that model arguments cannot grant. Existing file writes use a guarded atomic replacement and retain the previous version.

Git, Windows PowerShell and Docker launch through resolved absolute paths outside the project and current working directory. Project-local executables and relative PATH entries are not launcher candidates. Host shell execution still runs with your user permissions; it is not an OS sandbox. Docker does not fall back to host execution.

Plugin reviews cover the exact file set and metadata bytes. Adding a file invalidates an installed/reviewed snapshot. Common credential formats, including npm tokens, are redacted in chat exports; arbitrary unknown secrets still require human review.

### Long tasks and output limits

Advanced saved settings support `maxToolTurns` (integer 1–100, default 32), `maxOutputTokens` (up to 65,536, default 4,096, further limited by model/context capacity), and `requestTimeoutMs` (1,000–300,000, default 120,000). The legacy `APEX_MAX_TURNS` environment variable applies when `maxToolTurns` is unset. A near-limit notice asks the model to finish essential checks and summarize unfinished work; limits never imply completion. Provider spending reservations remain enforced. Team reviews have a separate eight-request bound inside the shared job budget.

### Bounded execution and handoff

Runs with at least three model requests reserve the last request for a summary without executable tools; it is part of the existing maxToolTurns and spending allowance, not an additional request. A limit stop remains incomplete and returns a nonzero CLI exit, with saved changes and actual check evidence. Two failures of the same verification command against unchanged bounded source block another identical run until the source changes; narrower diagnostics remain available. Windows timeout/cancel/output-limit handling terminates the owned tree while the parent exists. Deliberately detached descendants or a parent that exits before cleanup are not guaranteed to be contained; cleanup uncertainty is reported. Host commands remain outside an OS sandbox.


## Clipboard and room setup

Press **F7** to paste into the chat or any popup field without submitting. Ctrl+V also works when your terminal forwards it. Press **F6** to copy the current expanded draft or selected menu value. For transcript text, use your terminal text selection and copy shortcut (usually Ctrl+Shift+C; hold Shift while selecting if a popup captures the mouse). Hidden credentials cannot be copied. Invitation popups explicitly allow copying with F6, without printing the invitation into chat. Clipboard contents are not cleared automatically.

Every popup supplies a short explanation and navigation hints. `/room join` takes a single invitation, including its server address. The owner uses `/room invite`, presses F6, and sends that code privately; their friend opens `/room join` and presses F7.

`/room create` offers previously used collaboration servers and the current group before asking for a new address. The first administrator connection needs the HTTPS server address and owner token. An optional confirmation saves that token encrypted on this computer, so future room creation on the same server does not ask again. APEX does not provision a public server automatically. No server is started and no credentials are stored merely by opening the menu.


## Popup help and small terminals

Every popup has a short explanation. Press **F1** for the full scrollable explanation, then F1 or Esc to return without losing entered text. Arrow keys select options; typing filters them. Common commands appear first in `/help`. Examples in blank fields are hints, not automatic submitted values; explicitly offered defaults can be accepted with Enter.

The vault graph switches to a compact note list in small windows. Resizing preserves the current draft. Messages that arrive while a menu is open are retained and displayed when you return to chat. Approval menus show the target, allow inspection of the exact request, and default to Deny.


## Quick setup

Choose **Quick setup** on first launch or run `/setup`. Choose a provider and model, decide whether to use an optional notes vault, and review the permissions, command environment and effective spending limit before starting. Existing settings are preserved when setup is repeated. The default is to ask before actions; a zero personal per-turn setting means no personal limit and does not make model usage free. Environment limits may impose a lower effective cap.

**Customize setup** offers the existing vault, permission and execution choices. **Explore first** skips provider setup; use `/model` later to connect a provider and, where needed, enter its price. Escape cancels setup instead of silently declining a provider prompt.


## Everyday navigation

Use `/sessions` or `/resume` to open a saved chat by name. APEX shows recent messages when opening a chat; `/history` shows the full saved conversation. `/new` opens a private chat. Personal and group tabs keep separate on-screen views and drafts; normal terminal scrollback can retain previously displayed text. Shared content is sent only through the group workflow.

Pasting text that begins with `/` opens a choice: run it as an APEX command, send it as a message, or cancel. Pasting alone does not run a command or request a model response. `/usage` summarizes recorded tokens and cost, with missing values labeled as not reported.
