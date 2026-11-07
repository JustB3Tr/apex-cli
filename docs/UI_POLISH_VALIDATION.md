# Terminal UI polish validation

Validated locally on Windows, November 7, 2026. This is UI/runtime evidence, not a comparative model benchmark or a claim that every terminal emulator behaves identically.

## Acceptance checks

| Requirement | Evidence |
|---|---|
| Retain large gradient APEX branding with quiet startup and model footer | Actual ConPTY capture `artifacts/ui-polish/01-startup.png` |
| Discoverable commands, common actions first | `03-command-menu.png`, slash completion capture, guided command tests |
| Short explanations with complete help available | Popup descriptions, F1 scrollable help, `tests/ui-polish.test.js` |
| Popups fit normal and narrow terminals | ConPTY 120x40 and 40x8 captures; unit cases 20x8, 40x12, 80x24 and 120x40 |
| Tiny terminals cannot approve unseen actions | Four-row regression test and explicit enlarge-terminal view |
| Preserve Unicode drafts and keep one composer on resize | ConPTY narrow draft capture and xterm regression tests |
| Preserve full diagnostic text on resize | ANSI-aware visual wrapping regression |
| Preserve responses arriving behind menus | Real CLI two-tool fixture; final response survives an open help menu |
| Preserve work progress, but never resurrect finished work | Work-epoch overlay regressions |
| Never submit examples as actual data | Separate placeholder/default-value tests |
| Preserve long pasted model IDs | Expanded paste filtering/custom-value tests |
| Clipboard works without implicit submission | Real Windows clipboard round trip, ConPTY F6/F7, hidden field tests |
| Joining requires one invitation field | Direct guided dispatch and actual private invitation popup |
| Invitations can be copied without printing secrets | Real isolated local hub and clipboard capture |
| Roblox setup avoids manual command arguments | Dedicated MCP preset instruction capture; no Studio process started in this test |
| First-run setup requires no spending-limit entry | Full ConPTY quick setup: local provider, model, optional vault and review |
| Usage printed once after complete multi-tool response | Actual CLI two-tool acceptance and autonomous-edit regression |
| Approval UI is concise and inspectable | Target summary plus exact-request inspection test; automatic permission policy unchanged |

## Reproduction

```powershell
npm run test:ci
node scripts/verify-ui-polish.mjs
node server/runtime/selftest.mjs
```

The ConPTY script uses isolated temporary state and local mock inference, preserves and restores the system clipboard, generates PNG/text captures and a JSON proof under `artifacts/ui-polish/`, and makes zero paid model requests. Captures are rendered from actual ConPTY terminal cells rather than a desktop screenshot. The script requires Windows fonts, node-pty, xterm and the existing canvas development dependency.

No npm version is published by these checks. Hosting remains an explicit administrator setup; invitation-based joining does not provision a public collaboration service.

## Everyday navigation follow-up

The current ConPTY walkthrough checks a pasted slash-command choice, separated group and personal screens, creating and resuming a personal chat from group view, a private response finishing behind the group tab, and recovery from a model error. The isolated group tests cover messages received while away and bounded initial shared history. These are simulated workflows, not a human usability study.
