# APEX web portal

`apex portal` starts a local web companion for the terminal agent. It binds loopback only (`127.0.0.1`) and shares the same APEX home, vault and credentials as the CLI.

```bash
apex portal --port 8800
# APEX portal: http://127.0.0.1:8800/
```

Use `http://localhost:8800` if you register OAuth callbacks with `localhost`; the host must match exactly.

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

- **Chats** — list, read, send with streaming, approve/deny tools, stop a turn, export JSON, create share links, view a context summary.
- **Providers & keys** — save/replace/remove keys, check endpoints and discover models. Keys are never returned.
- **Vault** — browse and read Markdown, export the vault as JSON, import the same format. Path traversal is rejected.
- **Remote TUI** — starts a new read-only cockpit session for the project and embeds it.

## Composer and approvals

The composer uses the selected model, effort and mode from the terminal settings, runs the normal APEX runtime, and streams deltas and tool receipts. Tool calls require an explicit **Allow/Deny** in the browser. Approvals expire after two minutes. **Stop** aborts the turn.

The portal does not bypass permissions. If you need hands-off runs, use the terminal with `--permissions bypass`.

## Shares

- Share links expose only user and assistant messages; tool output and credentials are excluded.
- Links expire after `APEX_WEB_SHARE_DAYS` (default 7, max 30) and can be revoked from the chat panel.
- A maximum of 100 active links per account is enforced.

## Security notes

- Loopback only. Do not expose the portal without TLS, an authentication proxy and `APEX_WEB_SIGNUPS=invite`.
- Cookies are `HttpOnly` and `SameSite=Lax`; every write requires a CSRF token.
- Keys live in the APEX credential vault (Windows DPAPI on Windows); the web app only reports presence.
- Hidden secret prompts are never streamed to the cockpit; key input is not echoed.

## Tests

`node --test tests/portal.test.js` covers auth gating, invites, logout, CSRF, share scrubbing and revocation, vault import/export and path traversal, and the streaming composer with a fixture runtime.
