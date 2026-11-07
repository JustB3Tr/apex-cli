# Prompt reliability and model behavior

Research and implementation: 2026-11-03. Local source changes only; installed npm package is a separate build. These changes have passed local regression checks, not a new paid cross-model quality benchmark.

## Implemented

- One build-only implement/test/diagnose/repair workflow replaces overlapping behavioral checklists.
- Plan mode receives review guidance without the implementation workflow.
- Worker guidance defers approval decisions to actual runtime restrictions, including in bypass mode.
- Delegation is optional and prohibited when the task requires solo work.
- Contract-based testing replaces unconditional nested-object mutation and defensive-copy expectations.
- Shell guidance distinguishes host powershell.exe or /bin/sh from isolated execution; prompt accepts explicit executionContext metadata.
- Completion records executionStatus separately from verificationStatus. Current command receipts can yield checks_passed or checks_failed; absent or stale receipts yield unverified. Unresolved requests yield billing_unresolved. behaviorVerified is never inferred from shell exit codes. The existing job lifecycle status remains compatible with existing callers.

## Research across model families

OpenAI reasoning models: official guidance favors straightforward outcomes over forced step-by-step explanations. The reasoning guide also documents preservation of provider-specific state and phase information for long tool workflows. Inference: a generic prompt cannot repair lost protocol state. Keep concise objectives and preserve native provider metadata; evaluate provider adapters independently.
https://developers.openai.com/api/docs/guides/reasoning-best-practices
https://developers.openai.com/api/docs/guides/reasoning

Claude: Anthropic's context-engineering guidance emphasizes finite attention, clear tool boundaries and avoiding redundant context. Its think-tool experiments concern particular complex tool workflows, not a universal requirement to add verbose reasoning to all tasks. Inference: remove conflicting directives and ambiguous tools before increasing reasoning instructions.
https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
https://www.anthropic.com/research/claude-think-tool

Gemini: official guidance covers clear instructions and model-native thinking. Thought signatures must survive relevant multi-step tool conversations; manipulating or dropping them can break the protocol. Inference: preserve native response parts and separate explicit task instructions from large retrieved context. Do not fabricate signatures or request private reasoning as a workaround.
https://ai.google.dev/gemini-api/docs/prompting-strategies
https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures

DeepSeek: current thinking-mode documentation requires reasoning_content to be returned in subsequent tool-enabled requests. Inference: failures may arise from adapters or context handling, even when the natural-language prompt is sound. This provider requirement must be checked against the actual endpoint, including router implementations.
https://api-docs.deepseek.com/guides/thinking_mode/

These sources document mechanisms and guidance, not proof that every current model fails in the same way. No model-family-specific prompt branch was added without comparative evidence. No claim of benchmark improvement is made.

## Evaluation protocol

Use the repository CLI entry point, not a separately installed npm copy. Pin source commit plus dirty-tree snapshot, prompt hash, model ID, endpoint, tool schemas, token limits and permissions for every trial. Use fresh fixture directories and preserve every attempt.

Compare baseline and revised prompts on existing failing-code repair tasks and on tasks with passing public tests but explicitly uncovered requirements. Include a configuration-only edit, read-only explanation, state identity contract, environmental test failure, interrupted operation, and repeated failed fix. Use multiple trials and counterbalance order. Measure hidden functional correctness, unrelated regressions, actual test execution, recovery after failures, premature completion, requests, tokens, cost and elapsed time. Keep grader expectations explicit in the specification. Do not tune the prompt against one ambiguous hidden check.

Local regression coverage is not model-behavior evidence. The paid baseline-versus-revised and multi-model experiments remain outstanding. Existing comparison artifacts must remain unchanged.
