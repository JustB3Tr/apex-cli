# APEX web portal

The portal is a local web companion for the terminal agent. It binds loopback only (`127.0.0.1`) and shares the same APEX home, vault and credentials as the CLI. The npm package is CLI-only and does not include the `web/` portal or `remote-ui/` browser companion assets. Serve both the portal and the separate remote browser companion from a source checkout on the host PC. The installed CLI can still be used in the terminal and for supported remote API operations.

## Setup

Install Node.js 22 or newer and Git, then run:

```bash
git clone https://github.com/JustB3Tr/apex-cli.git
cd apex-cli
npm install
node bin/apex.js portal --port 8800
# APEX portal: http://127.0.0.1:8800/
```

Leave the portal running and open `http://127.0.0.1:8800/` in a browser on the same computer. Use `http://localhost:8800` if you register OAuth callbacks with `localhost`; the host must match exactly. Press Ctrl+C in the terminal to stop the portal.

The portal lists non-empty chats created in the CLI. In another terminal at the checkout, run `node bin/apex.js "path/to/your/project"` with your project path, choose a model in setup or with `/model`, and send a message. Refresh the portal to see the saved chat. Both processes must use the same APEX home (default `~/.apex-cli`; set `APEX_HOME` or pass the same `--home` to both).

Each portal account sees only its own chats. The owner's chats are the ones made in the terminal, and a guest starts its own conversation with **New chat**; a guest can read, post into or export its own chats, never another account's. The owner keeps sight of every chat on their own portal.

## Chat app

The chat app is the same portal rendered for conversation, not a separate service. It answers on the chat host: `chat.<your host>` when the portal is published behind TLS on `<your host>`, and `http://127.0.0.1:8800/chat` on this computer, because `chat.127.0.0.1` does not resolve. The landing page at `/` links to it.

Two tabs decide what the agent may do in that conversation. The choice is remembered per chat, and a new chat starts in Chat.

| Tab | Can | Cannot |
| --- | --- | --- |
| **Chat** | read and search project files and vault notes, run commands you approve | edit files, or use any tool that writes |
| **Agent** | edit files, run commands, use the worktree and sandbox tools | nothing extra is granted: approvals, path limits and spend caps still apply |

Both tabs run in the same APEX home with the same accounts and the same saved keys. Chat is not a sandbox and Agent is not unrestricted: each turn still passes the runtime's permission prompts and budget checks.

## Sign-in

- **Email or phone + password** works immediately. Accounts are stored in `<home>/portal.json` with scrypt-derived credentials.
- The **first account becomes the owner**; later accounts need an invite unless `APEX_WEB_SIGNUPS=open`.
- Phone accounts are local: **no SMS is sent**. For OTP verification, configure an SMS provider later.
- **Sign out** deletes the session and clears the cookie. Sessions last 24 hours.

### Invites

- The owner sees **Invite** in the header; it creates a single-use code and copies it.
- `APEX_WEB_INVITE_DAYS` controls expiry (default 7, max 30).
- `APEX_WEB_SIGNUPS` accepts `first-user` (default), `invite`, or `open`.

### OAuth (optional)

Set these before starting the portal. Buttons remain disabled until configured.

```powershell
$env:APEX_WEB_GITHUB_CLIENT_ID="..."
$env:APEX_WEB_GITHUB_CLIENT_SECRET="..."
$env:APEX_WEB_OIDC='[{"id":"google","name":"Google","issuer":"https://accounts.google.com","clientId":"...","clientSecret":"..."}]'
```

- GitHub callback: `http://localhost:8800/auth/github/callback`
- OIDC callback: `http://localhost:8800/auth/oidc/callback`
- OIDC providers must expose discovery and a `userinfo_endpoint`. Apple needs additional ID-token handling and HTTPS.

## Tabs

- **Chats** — start a chat for your account, list, read, send with streaming, approve/deny tools, stop a turn, export JSON, create share links, view a context summary.
- **Providers & keys** — save/replace/remove keys, check endpoints and discover models. Keys are never returned.
- **Vault** — browse and read Markdown, export the vault as JSON, import the same format. Path traversal is rejected.
- **Remote TUI** — starts a new read-only cockpit session for the project and embeds it.

## Remote browser companion

The remote-control browser companion is separate from the portal's **Remote TUI** tab. From the source checkout on the host PC, replace the example project path and local Ollama model ID, then start:

```bash
node bin/apex.js remote host --folder "path/to/your/project" --model "ollama:your-model" --budget 0
```

Keep the host running and use the printed one-time pairing link; keep it private. `--budget 0` is for local models, and the default loopback URL is accessible only on the host PC. For another device, configure non-loopback hosting with TLS; see `node bin/apex.js --help` for remote options.

## Composer and approvals

The composer uses the selected model, effort and mode from the terminal settings, runs the normal APEX runtime, and streams deltas and tool receipts. Tool calls require an explicit **Allow/Deny** in the browser. Approvals expire after two minutes. **Stop** aborts the turn.

The portal does not bypass permissions. If you need hands-off runs, use the terminal with `--permissions bypass`.

## Shares

- Share links expose only user and assistant messages; tool output and credentials are excluded.
- Links expire after `APEX_WEB_SHARE_DAYS` (default 7, max 30) and can be revoked from the chat panel.
- A maximum of 100 active links per account is enforced.

## Security notes

- Loopback only. Do not expose the portal without TLS, an authentication proxy and `APEX_WEB_SIGNUPS=invite`.
- Portal accounts are not isolated by project: inviting or allowing another user to sign up grants access to the shared APEX home's projects, vault notes and potentially configured functionality. Invite only people you trust.
- Cookies are `HttpOnly` and `SameSite=Lax`; every write requires a CSRF token.
- Saved provider keys use local OS-backed storage (Windows DPAPI, macOS Keychain or Linux Secret Service); environment variables can also supply keys. Keys authenticate with their provider, and the web app only reports their presence. See [CREDENTIAL_STORAGE.md](CREDENTIAL_STORAGE.md).
- Hosted model requests send your prompts and may include context such as project file or vault excerpts and tool results. Review the provider's privacy and pricing policies before sending a message.
- Hidden secret prompts are never streamed to the cockpit; key input is not echoed.

## Tests

`node --test tests/portal.test.js` covers source-checkout launch and setup/privacy guidance, auth gating, invites, logout, CSRF, share scrubbing and revocation, vault import/export and path traversal, and the streaming composer with a fixture runtime.
