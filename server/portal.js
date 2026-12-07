// APEX web portal: landing, local sign-in, chats, keys, vault, share links and remote TUI.
import http from 'node:http';
import path from 'node:path';
import { constants as fsConstants } from 'node:fs';
import { readFile, mkdir, readdir, stat, lstat, realpath, open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { document } from './document.js';
import { scrub, digest, portableMessage, privatePath } from './safe-content.js';
import { scopedPath } from './runtime/files.js';
import { boundedText } from './http-json.js';
import { providerCatalog, providerKeyMap } from './runtime/providers.js';
import { credentialVault } from '../cli/credentials.js';
import { createRuntime } from './runtime/index.js';
import { normalizeEmail, credentialVerifier, verifyCredential } from './account-crypto.js';

const WEB = fileURLToPath(new URL('../web/portal/', import.meta.url));
const REPO = 'https://github.com/JustB3Tr/apex-cli';
const COOKIE = 'apex_portal';
const DAY = 86400000;
const sha = (value) => createHash('sha256').update(value).digest('hex');
const now = () => Date.now();
const clean = (value, max = 4000) => scrub(String(value ?? '')).slice(0, max);
// Bounded, time-limited JSON fetch for sign-in providers: a hung or hostile IdP
// can never stall the portal or surface an HTML/parse error to the user.
async function oauthJson(url, options = {}) {
  let response;
  try { response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000), ...options }); }
  catch { throw Object.assign(Error('Could not reach the sign-in provider'), { status: 502 }); }
  if (!response.ok) throw Object.assign(Error('The sign-in provider returned HTTP ' + response.status), { status: 502 });
  const text = await boundedText(response, { maxBytes: 1048576 });
  try { return JSON.parse(text); }
  catch { throw Object.assign(Error('The sign-in provider returned an unreadable response'), { status: 502 }); }
}
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (res, status, value) => { const body = JSON.stringify(value); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
const fail = (res, status, message) => json(res, status, { error: message });

// The Host header picks which surface to render; it is never used to build a
// redirect or a fetched URL. Returns the host without its port, lowercased, and
// tolerates bracketed IPv6 literals and a missing header.
function requestHost(req) {
  const raw = String(req.headers.host || '').trim();
  if (!raw) return '';
  if (raw.startsWith('[')) { const end = raw.indexOf(']'); return end > 1 ? raw.slice(1, end).toLowerCase() : ''; }
  const colon = raw.indexOf(':');
  return (colon >= 0 && colon === raw.lastIndexOf(':') ? raw.slice(0, colon) : raw).toLowerCase();
}
const isChatHost = (host) => host.startsWith('chat.');
const isLoopbackHost = (host) => ['127.0.0.1', 'localhost', '::1'].includes(host);
// A name can take a `chat.` subdomain; an address cannot. Anything that is an IP
// literal keeps the single-origin path so the link never points at a host that
// cannot resolve.
const isIpLiteral = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');

// A chat belongs to the portal account that started it. Chats made in the
// terminal belong to the portal owner. No account can read, post into or
// export another account's chats.
const canSeeChat = (user, session) => Boolean(user?.owner) || String(session?.ownerId || '') === String(user?.id || '');

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map((part) => part.trim().split('=')).filter((p) => p.length === 2).map(([k, v]) => [k, decodeURIComponent(v)]));
}

async function body(req, limit = 1_000_000) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(Error('Request too large'), { status: 413 }); chunks.push(chunk); }
  if (!size) return {};
  // Decode only after joining the buffers: a UTF-8 character may cross HTTP chunks.
  try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')); } catch { throw Object.assign(Error('Expected JSON body'), { status: 400 }); }
}

function portalDb(home) { return document(path.join(home, 'portal.json'), { version: 1, users: [], sessions: [], shares: [], invites: [] }); }

const signupMode = () => (['open', 'invite', 'first-user'].includes(process.env.APEX_WEB_SIGNUPS) ? process.env.APEX_WEB_SIGNUPS : 'first-user');

async function consumeInvite(db, code) {
  if (typeof code !== 'string' || code.length < 10 || code.length > 200) return false;
  const hash = digest(code);
  return db.mutate((state) => {
    state.invites ||= [];
    const invite = state.invites.find((item) => item.hash === hash && !item.used && item.expiresAt > now());
    if (!invite) return false;
    invite.used = true;
    invite.usedAt = new Date().toISOString();
    return true;
  });
}

function modelText(model, effort) {
  if (!model) return 'no model selected';
  return String(model).replace(':', '/') + ' · ' + (effort || 'auto');
}

function localIdentity(value) {
  const raw = String(value || '').trim();
  if (raw.includes('@')) {
    const email = normalizeEmail(raw);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw Object.assign(Error('Enter a valid email address'), { status: 400 });
    return { provider: 'email', subject: email, display: email };
  }
  const digits = raw.replace(/[\s().-]/g, '').replace(/^\+/, '');
  if (!/^\d{8,15}$/.test(digits)) throw Object.assign(Error('Enter a valid email or phone number'), { status: 400 });
  return { provider: 'phone', subject: '+' + digits, display: '+' + digits };
}

function oauthConfig() {
  let oidc = [];
  try { oidc = JSON.parse(process.env.APEX_WEB_OIDC || '[]'); } catch { oidc = []; }
  oidc = Array.isArray(oidc) ? oidc.filter((p) => p && typeof p.id === 'string' && /^[a-z0-9-]{1,40}$/.test(p.id) && p.issuer && p.clientId && p.clientSecret).slice(0, 4) : [];
  return {
    github: Boolean(process.env.APEX_WEB_GITHUB_CLIENT_ID && process.env.APEX_WEB_GITHUB_CLIENT_SECRET),
    oidc,
  };
}

function authButtons(config) {
  const buttons = [];
  if (config.github) buttons.push('<a class="auth" href="/auth/github">Continue with GitHub</a>');
  for (const provider of config.oidc) buttons.push(`<a class="auth" href="/auth/oidc/${encodeURIComponent(provider.id)}">Continue with ${escapeHtml(provider.name || provider.id)}</a>`);
  return buttons.join('');
}

async function newSession(db, userId) {
  const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
  await db.mutate((state) => {
    state.sessions = state.sessions.filter((s) => s.expiresAt > now());
    state.sessions.push({ hash: sha(token), userId, csrf, expiresAt: now() + 7 * DAY });
  });
  return { token, csrf };
}

async function authenticate(req, db) {
  const token = cookies(req)[COOKIE];
  if (!token) return null;
  const state = await db.read(), session = state.sessions.find((s) => s.hash === sha(token) && s.expiresAt > now());
  if (!session) return null;
  const user = state.users.find((u) => u.id === session.userId);
  return user ? { session, user } : null;
}

async function findOrCreateUser(db, { provider, subject, email, name }) {
  return db.mutate((state) => {
    let user = state.users.find((u) => u.provider === provider && u.subject === subject);
    if (!user) {
      user = { id: randomUUID(), provider, subject, email: normalizeEmail(email) || subject, name: clean(name || email || subject, 120), owner: state.users.length === 0, createdAt: new Date().toISOString() };
      state.users.push(user);
    }
    return user;
  });
}

async function providerRows(store, home) {
  const settings = await store.readSettings();
  const catalog = providerCatalog(settings.providers, settings.providerEndpoints);
  const keys = await credentialVault(home).status();
  const known = [...new Set([...Object.keys(settings.modelPrices || {}), ...Object.keys(settings.modelMetadata || {})])];
  return Object.entries(catalog).map(([id, entry]) => {
    const key = keys.find((k) => k.provider === id);
    return {
      id, name: entry.name || id, local: Boolean(entry.local), protocol: entry.protocol || 'openai-compatible', keyEnv: entry.keyEnv || null,
      configured: Boolean(entry.local || key?.saved || key?.environment || !entry.keyEnv),
      source: key?.environment ? 'environment' : key?.saved ? 'saved' : entry.local ? 'local' : 'missing',
      models: known.filter((m) => m.startsWith(id + ':')),
    };
  });
}

function providerCards(rows) {
  return rows.map((row) => {
    const state = row.local ? 'local' : row.source === 'missing' ? 'key needed' : 'key ' + row.source;
    const protocol = row.protocol && row.protocol !== 'openai-compatible' ? ' · ' + row.protocol : '';
    return `<li class="provider"><span class="pname">${escapeHtml(row.name)}</span><span class="pmeta">${escapeHtml(state)}${escapeHtml(protocol)}</span></li>`;
  }).join('');
}

const VAULT_MAX_FILES = 300, VAULT_MAX_SOURCE_BYTES = 1_000_000, VAULT_MAX_NOTE_UNITS = 200_000;
const VAULT_MAX_IMPORT_BYTES = 2_000_000, VAULT_MAX_EXPORT_JSON_BYTES = 4_000_000, VAULT_MAX_ENTRIES = 10_000;
const vaultReadFlags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0) | (fsConstants.O_NONBLOCK || 0);
const vaultCreateFlags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW || 0);
const vaultAreas = new Set(['private', 'outbox', 'apex-vault']);

function vaultError(status, message, reason) { return Object.assign(Error(message), { status, reason }); }

function vaultFsError(error) {
  if (error.status) return error;
  if (error.code === 'ENOENT') return vaultError(404, 'Vault path was not found or changed', 'changed');
  if (['EEXIST', 'ENOTDIR'].includes(error.code)) return vaultError(409, 'A vault destination exists or changed; existing files are preserved', 'changed');
  if (['ELOOP', 'EACCES', 'EPERM'].includes(error.code)) return vaultError(403, 'Vault path cannot be safely accessed', 'unsafe');
  if (['EINVAL', 'ENAMETOOLONG'].includes(error.code)) return vaultError(400, 'Invalid vault path', 'control');
  return vaultError(500, 'Vault filesystem operation failed', 'changed');
}

// Private and Outbox are ordinary local vault areas, not credentials. Apply the
// shared sensitive-path policy to every other component, including nested ones.
function vaultRelativePath(relative, { note = true } = {}) {
  if (typeof relative !== 'string' || !relative || !relative.isWellFormed()) throw vaultError(400, 'Choose a valid vault path', 'control');
  const value = relative.replaceAll('\\', '/'), parts = value.split('/');
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value) || Buffer.byteLength(value) > 4096 || parts.length > 64) throw vaultError(400, 'Choose a path inside the vault', 'control');
  for (const part of parts) {
    const secretName = /^(?:secrets|passwords|api[-_]?keys|auth-token|hub-owner-token|room-secrets|id_rsa|id_ed25519)(?:[._-]|$)/i.test(part);
    const windowsName = process.platform === 'win32' && (/[<>:"|?*]/.test(part) || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part));
    const partSize = process.platform === 'win32' ? part.length : Buffer.byteLength(part);
    if (!part || part.startsWith('.') || /[\u0000-\u001f\u007f]/.test(part) || partSize > 255 || windowsName || secretName || scrub(part) !== part || (!vaultAreas.has(part.toLowerCase()) && privatePath(part))) {
      throw vaultError(400, 'Hidden, control, credential, or invalid vault paths are not available', 'control');
    }
  }
  if (note && !/\.md$/i.test(parts.at(-1))) throw vaultError(400, 'Choose a Markdown file inside the vault', 'control');
  return value;
}

function vaultPathKey(value) {
  return ['win32', 'darwin'].includes(process.platform) ? value.normalize('NFC').toLowerCase() : value;
}
function sameVaultPath(a, b) { return vaultPathKey(path.resolve(a)) === vaultPathKey(path.resolve(b)); }
function sameVaultFile(a, b) { return a.dev === b.dev && a.ino === b.ino; }
function singleLinkFile(info) { return info.isFile() && info.nlink === 1n; }

async function vaultRoot(root) {
  try {
    // The configured vault itself may be an intentional alias. Its canonical
    // directory, not the alias spelling, is the containment boundary.
    const base = await realpath(root), info = await lstat(base, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink()) throw vaultError(403, 'Vault root is not a regular directory', 'unsafe');
    return base;
  } catch (error) { throw vaultFsError(error); }
}

async function inspectVaultPath(base, relative, { allowMissing = false, kind = 'target' } = {}) {
  const value = vaultRelativePath(relative, { note: kind !== 'directory' }), parts = value.split('/');
  let current = base, info = null, missing = false;
  try {
    const rootInfo = await lstat(base, { bigint: true });
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || !sameVaultPath(await realpath(base), base)) throw vaultError(409, 'Vault root changed during access', 'changed');
    for (let i = 0; i < parts.length; i++) {
      current = path.join(current, parts[i]);
      if (missing) continue;
      try { info = await lstat(current, { bigint: true }); }
      catch (error) {
        if (allowMissing && error.code === 'ENOENT') { missing = true; info = null; continue; }
        throw error;
      }
      if (info.isSymbolicLink()) throw vaultError(403, 'Vault paths cannot contain symbolic links or junctions', 'links');
      if (i < parts.length - 1 && !info.isDirectory()) throw vaultError(409, 'A vault parent is not a directory', 'changed');
    }
    if (info && kind === 'directory' && !info.isDirectory()) throw vaultError(409, 'A vault parent is not a directory', 'changed');
    if (info && kind === 'note' && !info.isFile()) throw vaultError(403, 'Vault notes must be regular files', 'unsafe');
    if (info && kind === 'note' && info.nlink !== 1n) throw vaultError(403, 'Hard-linked vault files are not available', 'hardLinks');

    // scopedPath supplies canonical containment; lstat above additionally
    // rejects even in-vault links, which scopedPath intentionally permits.
    const canonical = await scopedPath(base, value, { write: allowMissing, allowPrivate: true });
    if (!sameVaultPath(canonical, current)) throw vaultError(403, 'Vault path resolves through a link', 'links');
    return { path: current, info, relative: value };
  } catch (error) { throw vaultFsError(error); }
}

async function readVaultNote(base, relative) {
  const before = await inspectVaultPath(base, relative, { kind: 'note' });
  let handle;
  try {
    // readBoundedFile reopens a path; keep this verified handle instead so the
    // no-follow flag (where supported) and inode checks cover the actual read.
    handle = await open(before.path, vaultReadFlags);
    const opened = await handle.stat({ bigint: true });
    if (!singleLinkFile(opened) || !sameVaultFile(before.info, opened)) throw vaultError(409, 'Vault note changed during access', 'changed');
    if (opened.size > BigInt(VAULT_MAX_SOURCE_BYTES)) throw vaultError(413, 'Vault note exceeds the 1 MB read limit', 'tooLarge');
    const verified = await inspectVaultPath(base, relative, { kind: 'note' });
    if (!sameVaultFile(opened, verified.info)) throw vaultError(409, 'Vault note changed during access', 'changed');
    const buffer = Buffer.allocUnsafe(VAULT_MAX_SOURCE_BYTES + 1); let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    const after = await handle.stat({ bigint: true }), final = await inspectVaultPath(base, relative, { kind: 'note' });
    if (size > VAULT_MAX_SOURCE_BYTES) throw vaultError(413, 'Vault note exceeds the 1 MB read limit', 'tooLarge');
    if (!singleLinkFile(after) || !sameVaultFile(opened, after) || !sameVaultFile(opened, final.info) || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.ctimeNs !== opened.ctimeNs || BigInt(size) !== after.size) throw vaultError(409, 'Vault note changed during access', 'changed');
    let raw;
    try { raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size)); }
    catch { throw vaultError(400, 'Vault notes must be valid UTF-8 text', 'unsafe'); }
    const cleaned = scrub(raw), truncated = cleaned.length > VAULT_MAX_NOTE_UNITS;
    let content = cleaned.slice(0, VAULT_MAX_NOTE_UNITS);
    if (truncated && /[\uD800-\uDBFF]$/.test(content) && /[\uDC00-\uDFFF]/.test(cleaned[content.length])) content = content.slice(0, -1);
    return { path: before.relative, content, scrubbed: true, redacted: cleaned !== raw, truncated };
  } catch (error) { throw vaultFsError(error); }
  finally { if (handle) await handle.close(); }
}

async function vaultFiles(base) {
  const files = [], omitted = { controlPaths: 0, links: 0, hardLinks: 0, tooLarge: 0, changedOrUnreadable: 0 };
  let visited = 0, fileLimitReached = false, scanLimitReached = false;
  const stopped = () => fileLimitReached || scanLimitReached;
  function skip(error) {
    const reason = error.reason;
    if (reason === 'links') omitted.links++;
    else if (reason === 'hardLinks') omitted.hardLinks++;
    else if (reason === 'control') omitted.controlPaths++;
    else omitted.changedOrUnreadable++;
  }
  async function walk(relative = '') {
    let folder = base, entries;
    try {
      if (relative) folder = (await inspectVaultPath(base, relative, { kind: 'directory' })).path;
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) { if (!relative) throw vaultFsError(error); skip(vaultFsError(error)); return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (stopped()) return;
      if (++visited > VAULT_MAX_ENTRIES) { scanLimitReached = true; return; }
      const rel = relative ? relative + '/' + entry.name : entry.name;
      try { vaultRelativePath(rel, { note: false }); } catch (error) { skip(error); continue; }
      if (entry.isSymbolicLink()) { omitted.links++; continue; }
      if (entry.isDirectory()) { await walk(rel); continue; }
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
      try {
        const checked = await inspectVaultPath(base, rel, { kind: 'note' });
        if (checked.info.size > BigInt(VAULT_MAX_SOURCE_BYTES)) { omitted.tooLarge++; continue; }
        if (files.length >= VAULT_MAX_FILES) { fileLimitReached = true; return; }
        files.push({ path: rel, bytes: Number(checked.info.size) });
      } catch (error) { skip(vaultFsError(error)); }
    }
  }
  await walk();
  return { files, fileLimitReached, scanLimitReached, omitted };
}

function validateVaultBundle(bundle) {
  if (bundle?.bundle !== 'apex-vault-export' || bundle.version !== 1 || !Array.isArray(bundle.files) || bundle.files.length > VAULT_MAX_FILES) throw vaultError(400, 'Not a bounded APEX vault export', 'control');
  const plan = [], keys = new Set(); let total = 0;
  for (const file of bundle.files) {
    if (!file || typeof file.path !== 'string' || typeof file.content !== 'string' || !file.content.isWellFormed()) throw vaultError(400, 'Every vault entry needs a valid path and UTF-8 content', 'control');
    const relative = vaultRelativePath(file.path), key = vaultPathKey(relative), bytes = Buffer.byteLength(file.content);
    if (bytes > VAULT_MAX_SOURCE_BYTES || (total += bytes) > VAULT_MAX_IMPORT_BYTES) throw vaultError(413, 'Vault import exceeds its per-note or total byte limit', 'tooLarge');
    if (keys.has(key)) throw vaultError(400, 'Vault import contains duplicate destinations', 'control');
    keys.add(key); plan.push({ path: relative, content: file.content });
  }
  for (const key of keys) {
    const parts = key.split('/');
    for (let i = 1; i < parts.length; i++) if (keys.has(parts.slice(0, i).join('/'))) throw vaultError(400, 'A vault note cannot also be a parent directory', 'control');
  }
  return plan;
}

async function ensureVaultParents(base, relative, createdDirectories) {
  const parts = relative.split('/').slice(0, -1); let parent = '';
  for (const part of parts) {
    parent = parent ? parent + '/' + part : part;
    const checked = await inspectVaultPath(base, parent, { allowMissing: true, kind: 'directory' });
    if (!checked.info) {
      try { await mkdir(checked.path, { mode: 0o700 }); createdDirectories.push(parent); }
      catch (error) { if (error.code !== 'EEXIST') throw vaultFsError(error); }
    }
    await inspectVaultPath(base, parent, { kind: 'directory' });
  }
}

export async function createPortal({ store, home = store.home, host = '127.0.0.1', port = 0, runtimeFactory = createRuntime } = {}) {
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw Error('Portal binds loopback only; put it behind TLS for remote access');
  const db = portalDb(home), oauth = oauthConfig(), vault = credentialVault(home);
  const settings = await store.readSettings();
  vault.configureProviders(providerKeyMap(providerCatalog(settings.providers)));
  const states = new Map(), attempts = new Map(), tui = { child: null, url: null };
  const turns = new Map();
  const broadcast = (turn, event) => {
    turn.events.push(event);
    if (turn.events.length > 2000) turn.events.shift();
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const response of turn.live) response.write(payload);
    if (event.type === 'done' || event.type === 'failed') { for (const response of turn.live) response.end(); turn.live.clear(); }
  };
  try { await stat(path.join(WEB, 'landing.html')); } catch { throw Error('Portal UI assets are not included in this CLI package. Run the portal from an APEX source checkout, or host web/ separately.'); }
  const baseAsset = (name) => path.join(WEB, name);

  const securityHeaders = { 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src http://127.0.0.1:* http://localhost:*; connect-src 'self'" };

  // The chat document carries no auth gate; it shows its own sign-in form. A
  // build without it answers 503 rather than taking the portal down.
  const serveChatApp = async (res) => {
    let html;
    try { html = await readFile(baseAsset('chat.html'), 'utf8'); }
    catch { return fail(res, 503, 'The chat app is not included in this build. Use the owner console at /app.'); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...securityHeaders }); res.end(html);
  };

  const server = http.createServer(async (req, res) => {
    try {
      // The request target alone decides the route. Parsing it against the Host
      // header broke the chat host outright: the WHATWG parser rejects a name whose
      // last label is numeric, so chat.127.0.0.1 was not a usable base.
      const target = String(req.url || '/');
      const url = new URL(target.startsWith('/') || /^[a-z]+:\/\//i.test(target) ? target : '/' + target, 'http://portal.local');
      const method = req.method || 'GET';
      const origin = `http://${req.headers.host || `127.0.0.1:${port}`}`;

      if (url.pathname === '/style.css' || url.pathname === '/app.js' || url.pathname === '/landing.js' || url.pathname === '/chat.js' || url.pathname === '/chat.css' || url.pathname === '/favicon.svg') {
        const name = url.pathname.slice(1), type = name.endsWith('.css') ? 'text/css' : name.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript';
        res.writeHead(200, { 'content-type': type + (type === 'image/svg+xml' ? '' : '; charset=utf-8'), 'cache-control': name.endsWith('.svg') ? 'max-age=3600' : 'no-cache', ...securityHeaders }); res.end(await readFile(baseAsset(name))); return;
      }
      if (url.pathname === '/favicon.ico') { res.writeHead(204, securityHeaders); res.end(); return; }
      if (method === 'GET' && (url.pathname === '/' || url.pathname === '/chat')) {
        const hostName = requestHost(req) || '127.0.0.1';
        // /chat is the loopback fallback because chat.127.0.0.1 does not resolve.
        if (url.pathname === '/chat' || isChatHost(hostName)) return serveChatApp(res);
        const rows = await providerRows(store, home), liveSettings = await store.readSettings();
        const known = [...new Set([...Object.keys(liveSettings.modelPrices || {}), ...Object.keys(liveSettings.modelMetadata || {})])].slice(0, 12);
        const loopback = isLoopbackHost(hostName) || isIpLiteral(hostName);
        const html = (await readFile(baseAsset('landing.html'), 'utf8'))
          .replace('{{PROVIDERS}}', providerCards(rows))
          .replace('{{PROVIDER_COUNT}}', String(rows.length))
          .replace('{{MODELS}}', known.length ? known.map((m) => `<code>${escapeHtml(modelText(m, liveSettings.defaultEffort))}</code>`).join(' ') : '<span class="meta">Connect a provider to discover models.</span>')
          .replace('{{AUTH}}', authButtons(oauth))
          .replaceAll('{{CHAT_ORIGIN}}', escapeHtml(loopback ? '/chat' : 'https://chat.' + hostName))
          .replaceAll('{{CHAT_HOST}}', escapeHtml(loopback ? hostName : 'chat.' + hostName))
          .replaceAll('{{REPO}}', REPO)
          .replace('{{MODEL}}', escapeHtml(modelText(liveSettings.defaultModel, liveSettings.defaultEffort)));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...securityHeaders }); res.end(html); return;
      }
      if (method === 'GET' && url.pathname === '/app') {
        const auth = await authenticate(req, db);
        if (!auth) { res.writeHead(302, { location: '/?signin=1' }); res.end(); return; }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...securityHeaders }); res.end(await readFile(baseAsset('app.html'))); return;
      }
      if (method === 'POST' && url.pathname === '/auth/logout') {
        const token = cookies(req)[COOKIE];
        if (token) await db.mutate((state) => { state.sessions = state.sessions.filter((s) => s.hash !== sha(token)); });
        res.setHeader('set-cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && (url.pathname === '/auth/email' || url.pathname === '/auth/login')) {
        const ip = req.socket.remoteAddress || 'local', seen = (attempts.get(ip) || []).filter((t) => now() - t < 60000);
        if (seen.length >= 20) return fail(res, 429, 'Too many attempts; wait a minute');
        attempts.set(ip, [...seen, now()]);
        const { email, phone, password, mode, invite } = await body(req);
        let identity;
        try { identity = localIdentity(email || phone); } catch (error) { return fail(res, 400, error.message); }
        if (typeof password !== 'string' || password.length < 12 || password.length > 256) return fail(res, 400, 'Use a password of 12-256 characters');
        const proof = createHash('sha256').update(identity.subject + '\0' + password).digest('base64url');
        const user = (await db.read()).users.find((u) => u.provider === identity.provider && u.subject === identity.subject);
        if (mode === 'signup') {
          if (user) return fail(res, 409, 'An account already exists; sign in instead');
          const state = await db.read(), first = state.users.length === 0, gate = signupMode();
          if (!first && gate !== 'open') {
            if (!await consumeInvite(db, invite)) return fail(res, 403, 'This portal is invite-only. Ask the owner for an invite code.');
          }
          const credential = await credentialVerifier(proof);
          const created = await findOrCreateUser(db, { provider: identity.provider, subject: identity.subject, email: identity.display, name: identity.display });
          await db.mutate((state) => { state.users.find((u) => u.id === created.id).credential = credential; });
          const session = await newSession(db, created.id);
          res.setHeader('set-cookie', `${COOKIE}=${session.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`);
          return json(res, 200, { ok: true, owner: Boolean(created.owner) });
        }
        if (!user || !await verifyCredential(proof, user.credential)) return fail(res, 401, 'Email, phone or password is incorrect');
        const session = await newSession(db, user.id);
        res.setHeader('set-cookie', `${COOKIE}=${session.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`);
        return json(res, 200, { ok: true });
      }
      if (method === 'GET' && url.pathname === '/auth/github') {
        if (!oauth.github) return fail(res, 501, 'GitHub sign-in is not configured');
        const state = randomBytes(20).toString('base64url'); states.set(state, { provider: 'github', expiresAt: now() + 10 * 60_000 });
        const redirect = encodeURIComponent(origin + '/auth/github/callback');
        res.writeHead(302, { location: `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(process.env.APEX_WEB_GITHUB_CLIENT_ID)}&redirect_uri=${redirect}&scope=read:user%20user:email&state=${state}` });
        res.end(); return;
      }
      if (method === 'GET' && url.pathname === '/auth/github/callback') {
        const known = states.get(url.searchParams.get('state')), code = url.searchParams.get('code');
        states.delete(url.searchParams.get('state'));
        if (!known || known.expiresAt < now() || !code) return fail(res, 400, 'Sign-in expired; try again');
        const token = await oauthJson('https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: process.env.APEX_WEB_GITHUB_CLIENT_ID, client_secret: process.env.APEX_WEB_GITHUB_CLIENT_SECRET, code }) });
        if (!token.access_token) return fail(res, 401, 'GitHub sign-in failed');
        const profile = await oauthJson('https://api.github.com/user', { headers: { authorization: 'Bearer ' + token.access_token, accept: 'application/vnd.github+json', 'user-agent': 'apex-portal' } });
        const user = await findOrCreateUser(db, { provider: 'github', subject: String(profile.id), email: profile.email || `${profile.login}@users.noreply.github.com`, name: profile.name || profile.login });
        const session = await newSession(db, user.id);
        res.writeHead(302, { location: '/app', 'set-cookie': `${COOKIE}=${session.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400` }); res.end(); return;
      }
      if (method === 'GET' && url.pathname.startsWith('/auth/oidc/')) {
        const id = url.pathname.split('/').pop(), provider = oauth.oidc.find((p) => p.id === id);
        if (!provider) return fail(res, 501, 'That OIDC provider is not configured');
        const discovery = await oauthJson(provider.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration');
        if (!discovery.authorization_endpoint || !discovery.token_endpoint) return fail(res, 502, 'OIDC discovery failed');
        const state = randomBytes(20).toString('base64url'); states.set(state, { provider: 'oidc', id, expiresAt: now() + 10 * 60_000, discovery });
        const redirect = encodeURIComponent(origin + '/auth/oidc/callback');
        res.writeHead(302, { location: `${discovery.authorization_endpoint}?response_type=code&client_id=${encodeURIComponent(provider.clientId)}&redirect_uri=${redirect}&scope=openid%20email%20profile&state=${state}` }); res.end(); return;
      }
      if (method === 'GET' && url.pathname === '/auth/oidc/callback') {
        const known = states.get(url.searchParams.get('state')), code = url.searchParams.get('code');
        states.delete(url.searchParams.get('state'));
        if (!known || known.expiresAt < now() || !code) return fail(res, 400, 'Sign-in expired; try again');
        const provider = oauth.oidc.find((p) => p.id === known.id);
        const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: origin + '/auth/oidc/callback', client_id: provider.clientId, client_secret: provider.clientSecret });
        const tok = await oauthJson(known.discovery.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form });
        if (!tok.access_token) return fail(res, 401, 'SSO sign-in failed');
        const info = await oauthJson(known.discovery.userinfo_endpoint, { headers: { authorization: 'Bearer ' + tok.access_token } });
        const user = await findOrCreateUser(db, { provider: 'oidc:' + provider.id, subject: String(info.sub || info.email || 'unknown'), email: info.email || '', name: info.name || info.email || 'SSO user' });
        const session = await newSession(db, user.id);
        res.writeHead(302, { location: '/app', 'set-cookie': `${COOKIE}=${session.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400` }); res.end(); return;
      }
      if (method === 'GET' && url.pathname.startsWith('/share/')) {
        const token = url.pathname.slice(7), share = (await db.read()).shares.find((s) => s.token === token && !s.revokedAt && (!s.expiresAt || s.expiresAt > now()));
        if (!share) { res.writeHead(404); res.end('Share not found'); return; }
        const messages = share.messages.map((m) => `<article><div class="role">${escapeHtml(m.role)}</div><div class="content">${escapeHtml(m.content)}</div></article>`).join('');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...securityHeaders });
        res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(share.title)} · shared APEX chat</title><link rel="stylesheet" href="/style.css"></head><body class="share"><main class="wrap"><header><h1>${escapeHtml(share.title)}</h1><p class="meta">Shared ${escapeHtml(new Date(share.createdAt).toLocaleString())} · read-only · tool output and credentials excluded</p></header>${messages}</main></body></html>`);
        return;
      }

      /* ----- authenticated API ----- */
      const auth = await authenticate(req, db);
      if (!auth) return fail(res, 401, 'Sign in to continue');
      if (method !== 'GET' && req.headers['x-csrf'] !== auth.session.csrf) return fail(res, 403, 'Refresh the page and try again');

      if (method === 'GET' && url.pathname === '/api/session') { const live = await store.readSettings(); return json(res, 200, { user: { email: auth.user.email, name: auth.user.name, provider: auth.user.provider, owner: Boolean(auth.user.owner) }, csrf: auth.session.csrf, model: live.defaultModel || null, effort: live.defaultEffort || 'auto', mode: live.defaultMode || 'build' }); }
      if (method === 'POST' && url.pathname === '/api/invites') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can create invites');
        const code = randomBytes(18).toString('base64url'), days = Math.min(30, Math.max(1, Number(process.env.APEX_WEB_INVITE_DAYS) || 7));
        const expiresAt = now() + days * DAY;
        await db.mutate((state) => { state.invites ||= []; state.invites = state.invites.filter((item) => item.expiresAt > now()); state.invites.push({ hash: digest(code), expiresAt, used: false, createdAt: new Date().toISOString() }); });
        return json(res, 200, { code, expiresAt: new Date(expiresAt).toISOString() });
      }
      if (method === 'GET' && url.pathname === '/api/providers') return json(res, 200, { providers: await providerRows(store, home) });
      if (method === 'POST' && url.pathname === '/api/providers/check') {
        const settings = await store.readSettings(), catalog = providerCatalog(settings.providers, settings.providerEndpoints), results = [];
        for (const [id, entry] of Object.entries(catalog)) {
          if (entry.protocol && entry.protocol !== 'openai-compatible') { results.push({ id, status: 'skipped', detail: 'non-OpenAI protocol' }); continue; }
          const key = entry.keyEnv ? (process.env[entry.keyEnv] || await vault.get(id)) : null;
          if (entry.keyEnv && !key) { results.push({ id, status: 'missing key' }); continue; }
          const base = String(settings.providerEndpoints?.[id] || entry.baseURL || '').replace(/\/$/, '');
          if (!base) { results.push({ id, status: 'no endpoint' }); continue; }
          try {
            const response = await fetch(base + '/models', { headers: key ? { authorization: 'Bearer ' + key } : {}, signal: AbortSignal.timeout(4000) });
            results.push({ id, status: response.ok ? 'ok' : 'http ' + response.status });
          } catch { results.push({ id, status: 'unreachable' }); }
        }
        return json(res, 200, { results });
      }
      if (method === 'GET' && url.pathname === '/api/chats') {
        const projects = await store.listProjects(), includeEmpty = url.searchParams.get('empty') === '1';
        const chats = [];
        for (const project of projects) {
          for (const session of await store.listSessions(project.id)) {
            if (!canSeeChat(auth.user, session)) continue;
            const count = session.messageCount ?? session.messages?.length ?? 0;
            if (!includeEmpty && count === 0 && String(session.ownerId || '') !== String(auth.user.id)) continue;
            chats.push({ projectId: project.id, project: project.name, id: session.id, title: session.title, updatedAt: session.updatedAt, messages: count });
          }
        }
        chats.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        return json(res, 200, { chats });
      }
      if (method === 'POST' && url.pathname === '/api/chats') {
        const { projectId, title } = await body(req);
        const projects = await store.listProjects();
        const project = projects.find((row) => row.id === String(projectId || '')) || projects[0];
        if (!project) return fail(res, 400, 'Create a project in the terminal first');
        const session = await store.createSession({ projectId: project.id, title: String(title || 'Portal chat').slice(0, 150), ownerId: auth.user.id });
        return json(res, 201, { id: session.id, title: session.title, projectId: project.id, project: project.name });
      }
      if (method === 'GET' && /^\/api\/chats\/[^/]+$/.test(url.pathname)) {
        const id = url.pathname.split('/')[3], session = await store.getSession(id);
        if (!canSeeChat(auth.user, session)) return fail(res, 404, 'Chat not found');
        const project = await store.getProject(session.projectId);
        const projections = await store.records('events', { projectId: project.id, type: 'context_projection' });
        const projection = projections.filter((e) => e.data?.sessionId === id && !e.data.agentId).at(-1)?.data || null;
        return json(res, 200, { title: session.title, project: project.name, projection, messages: session.messages.map((m) => ({ role: m.role, content: clean(m.content, 60_000), createdAt: m.createdAt, usage: m.usage || null, error: Boolean(m.error) })) });
      }
      if (method === 'POST' && /^\/api\/chats\/[^/]+\/message$/.test(url.pathname)) {
        const id = url.pathname.split('/')[3], session = await store.getSession(id);
        if (!canSeeChat(auth.user, session)) return fail(res, 404, 'Chat not found');
        const settings = await store.readSettings();
        const { message, mode } = await body(req);
        if (typeof message !== 'string' || !message.trim() || message.length > 20_000) return fail(res, 400, 'Enter a message of 1-20000 characters');
        // 'chat' is the read-only tab, 'agent' the full one; an empty or absent
        // value keeps the owner's saved default. Nothing else may pass silently.
        if (mode !== undefined && mode !== null && !['', 'chat', 'agent'].includes(mode)) return fail(res, 400, 'Mode must be chat or agent');
        const runtimeMode = mode === 'chat' ? 'chat' : mode === 'agent' ? 'build' : settings.defaultMode === 'plan' ? 'plan' : 'build';
        if (!settings.defaultModel) return fail(res, 400, 'Choose a model in the terminal first');
        const turnId = randomUUID(), controller = new AbortController();
        const turn = { id: turnId, sessionId: id, controller, events: [], live: new Set(), done: false, runtime: null, startedAt: now() };
        turns.set(turnId, turn);
        const emit = (event) => broadcast(turn, event);
        try {
          const runtime = runtimeFactory({ store, getCredential: (provider) => vault.get(provider), bypassPermissions: () => false, emit });
          turn.runtime = runtime;
          runtime.chat({
            projectId: session.projectId, sessionId: id, message: message.trim(), model: settings.defaultModel,
            mode: runtimeMode, effort: settings.defaultEffort,
            contextPolicy: 'private', signal: controller.signal, turnLimit: Math.min(12, Number(settings.maxToolTurns) || 12),
          }).then((result) => {
            turn.done = true; turn.endedAt = now();
            broadcast(turn, { type: 'done', content: result.content || '', usage: result.usage || null, completion: result.completion || null, error: result.error || null });
          }).catch((error) => {
            turn.done = true; turn.endedAt = now();
            broadcast(turn, { type: 'failed', error: error.message || 'Turn failed' });
          }).finally(() => { runtime.close?.(); setTimeout(() => turns.delete(turnId), 600000).unref(); });
        } catch (error) {
          turns.delete(turnId);
          return fail(res, 400, error.message);
        }
        return json(res, 202, { turnId });
      }
      if (method === 'GET' && /^\/api\/turns\/[^/]+$/.test(url.pathname)) {
        const turn = turns.get(url.pathname.split('/')[3]);
        if (!turn) return fail(res, 404, 'Turn not found');
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        for (const event of turn.events) res.write(`data: ${JSON.stringify(event)}\n\n`);
        if (turn.done) { res.end(); return; }
        turn.live.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 15000);
        req.on('close', () => { clearInterval(ping); turn.live.delete(res); });
        return;
      }
      if (method === 'POST' && /^\/api\/turns\/[^/]+\/approve$/.test(url.pathname)) {
        const turn = turns.get(url.pathname.split('/')[3]);
        if (!turn?.runtime) return fail(res, 404, 'Turn not found');
        const { approvalId, approved } = await body(req);
        await turn.runtime.approve({ id: String(approvalId || ''), approved: approved === true });
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && /^\/api\/turns\/[^/]+\/cancel$/.test(url.pathname)) {
        const turn = turns.get(url.pathname.split('/')[3]);
        if (!turn) return fail(res, 404, 'Turn not found');
        turn.controller.abort();
        await turn.runtime?.cancel?.({ sessionId: turn.sessionId }).catch(() => {});
        return json(res, 200, { cancelled: true });
      }
      if (method === 'GET' && url.pathname.startsWith('/api/chats/') && url.pathname.endsWith('/export')) {
        const id = url.pathname.split('/')[3], session = await store.getSession(id);
        if (!canSeeChat(auth.user, session)) return fail(res, 404, 'Chat not found');
        const exported = { type: 'apex-chat-export', version: 1, title: session.title, exportedAt: new Date().toISOString(), messages: session.messages.map(portableMessage) };
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="apex-chat-${id.slice(0, 8)}.json"` }); return res.end(JSON.stringify(exported, null, 1));
      }
      if (method === 'POST' && url.pathname.startsWith('/api/chats/') && url.pathname.endsWith('/share')) {
        const id = url.pathname.split('/')[3], session = await store.getSession(id);
        if (!canSeeChat(auth.user, session)) return fail(res, 404, 'Chat not found');
        const existing = (await db.read()).shares.filter((s) => s.userId === auth.user.id && !s.revokedAt && s.expiresAt > now());
        if (existing.length >= 100) return fail(res, 429, 'Too many active share links; revoke one first');
        const messages = session.messages.filter((m) => ['user', 'assistant'].includes(m.role) && m.content).slice(-80).map((m) => ({ role: m.role, content: clean(m.content, 8000) }));
        if (!messages.length) return fail(res, 400, 'This chat has no shareable messages');
        if (messages.reduce((n, m) => n + m.content.length, 0) > 500_000) return fail(res, 400, 'Chat is too large to share');
        const token = randomBytes(18).toString('base64url'), days = Math.min(30, Math.max(1, Number(process.env.APEX_WEB_SHARE_DAYS) || 7)), expiresAt = now() + days * DAY;
        await db.mutate((state) => { state.shares.push({ token, userId: auth.user.id, sessionId: id, title: clean(session.title, 120), createdAt: new Date().toISOString(), expiresAt, messages }); });
        return json(res, 200, { url: '/share/' + token, expiresAt: new Date(expiresAt).toISOString() });
      }
      if (method === 'GET' && url.pathname === '/api/shares') {
        const shares = (await db.read()).shares.filter((s) => s.userId === auth.user.id && !s.revokedAt && s.expiresAt > now()).map((s) => ({ token: s.token, title: s.title, sessionId: s.sessionId, createdAt: s.createdAt, expiresAt: new Date(s.expiresAt).toISOString() }));
        return json(res, 200, { shares });
      }
      if (method === 'DELETE' && url.pathname.startsWith('/api/shares/')) {
        const token = url.pathname.split('/')[3];
        await db.mutate((state) => { const share = state.shares.find((s) => s.token === token && s.userId === auth.user.id); if (share) share.revokedAt = new Date().toISOString(); });
        return json(res, 200, { revoked: true });
      }
      if (method === 'POST' && url.pathname === '/api/keys') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can change provider keys');
        const { provider, key } = await body(req);
        const rows = await providerRows(store, home), row = rows.find((p) => p.id === provider);
        if (!row) return fail(res, 400, 'Unknown provider');
        if (typeof key !== 'string' || key.length < 6 || key.length > 4096) return fail(res, 400, 'Enter a provider key');
        if (row.local) return fail(res, 400, 'Local providers do not need a key');
        await vault.set(provider, key.trim());
        return json(res, 200, { ok: true, provider });
      }
      if (method === 'DELETE' && url.pathname === '/api/keys') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can change provider keys');
        const { provider } = await body(req);
        await vault.remove(String(provider || ''));
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && url.pathname === '/api/models') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can change the default model');
        const runtime = createRuntime({ store, getCredential: (id) => vault.get(id), bypassPermissions: () => true, emit: () => {} });
        let timer;
        try {
          const models = await Promise.race([
            runtime.listModels(),
            new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(Error('Provider discovery timed out after 15s'), { status: 504 })), 15000); }),
          ]);
          return json(res, 200, { models: models.map((m) => ({ id: m.id, context: m.contextLength || null, price: m.inputPrice ?? null })) });
        } finally {
          clearTimeout(timer);
          await runtime.close?.();
        }
      }
      if (method === 'GET' && url.pathname === '/api/vault') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can access the vault');
        const projects = (await store.listProjects()).filter((p) => p.vaultPath);
        return json(res, 200, { projects: projects.map((p) => ({ id: p.id, name: p.name, path: p.vaultPath })) });
      }
      if (method === 'GET' && url.pathname === '/api/vault/files') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can access the vault');
        const project = await store.getProject(url.searchParams.get('project')), root = project.vaultPath;
        if (!root) return fail(res, 400, 'This project has no vault');
        const base = await vaultRoot(root), relative = url.searchParams.get('path');
        if (!relative) return json(res, 200, await vaultFiles(base));
        const note = await readVaultNote(base, relative);
        return json(res, 200, { path: note.path, content: note.content, scrubbed: note.scrubbed, redacted: note.redacted, truncated: note.truncated });
      }
      if (method === 'GET' && url.pathname === '/api/vault/export') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can access the vault');
        const project = await store.getProject(url.searchParams.get('project')), root = project.vaultPath;
        if (!root) return fail(res, 400, 'This project has no vault');
        const base = await vaultRoot(root), listing = await vaultFiles(base), files = []; let bytes = 0;
        for (const file of listing.files) { const note = await readVaultNote(base, file.path); bytes += Buffer.byteLength(note.content); if (bytes > VAULT_MAX_EXPORT_JSON_BYTES) throw vaultError(413, 'Vault export exceeds the JSON limit', 'tooLarge'); files.push({ path: file.path, content: note.content }); }
        const bundle = { bundle: 'apex-vault-export', version: 1, project: project.name, exportedAt: new Date().toISOString(), files };
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="apex-vault-${project.id.slice(0, 8)}.json"` }); return res.end(JSON.stringify(bundle, null, 1));
      }
      if (method === 'POST' && url.pathname === '/api/vault/import') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can access the vault');
        const { projectId, bundle } = await body(req, 5_000_000);
        const project = await store.getProject(projectId), root = project.vaultPath;
        if (!root) return fail(res, 400, 'Configure a vault for this project first');
        let plan; try { plan = validateVaultBundle(bundle); } catch (error) { return fail(res, error.status || 400, error.message); }
        const base = await vaultRoot(root), createdDirectories = [], results = []; let imported = 0, unchanged = 0, conflicts = 0;
        for (const entry of plan) {
          await ensureVaultParents(base, entry.path, createdDirectories);
          const dest = await inspectVaultPath(base, entry.path, { allowMissing: true, kind: 'note' });
          let target = dest.path, status = 'imported';
          if (dest.info) { target = (await inspectVaultPath(base, entry.path.replace(/\.md$/i, '.incoming-' + digest(entry.content).slice(0, 12) + '.md'), { allowMissing: true, kind: 'note' })).path; status = 'conflict-copy'; }
          try { const handle = await open(target, vaultCreateFlags); await handle.writeFile(entry.content, 'utf8'); await handle.close(); }
          catch (error) { if (error.code !== 'EEXIST') throw vaultFsError(error); status = 'unchanged'; }
          if (status === 'imported') imported++; else if (status === 'conflict-copy') conflicts++; else unchanged++;
          results.push({ path: entry.path, status });
        }
        return json(res, 200, { imported, unchanged, conflicts, files: results });
      }
      if (method === 'POST' && url.pathname === '/api/tui/open') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can open the remote terminal');
        if (tui.child) return json(res, 200, { url: tui.url });
        const { projectId } = await body(req);
        const project = await store.getProject(String(projectId || ''));
        const token = randomBytes(18).toString('base64url');
        const child = spawn(process.execPath, [fileURLToPath(new URL('../bin/apex.js', import.meta.url)), 'cockpit', '--home', home, project.path, '--port', '0', '--token', token], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const url = await new Promise((resolve, reject) => {
          let text = '', done = false;
          const timer = setTimeout(() => finish(null), 8000);
          const finish = (value) => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
          child.stdout.on('data', (chunk) => { text += chunk; const match = text.match(/APEX cockpit read-only: (\S+)/); if (match) finish(match[1]); });
          child.stderr.on('data', () => {});
          child.on('exit', () => finish(null));
        });
        if (!url) { child.kill(); return fail(res, 500, 'Could not start the remote TUI'); }
        tui.child = child; tui.url = url;
        child.on('exit', () => { tui.child = null; tui.url = null; });
        return json(res, 200, { url });
      }
      if (method === 'POST' && url.pathname === '/api/tui/stop') {
        if (!auth.user.owner) return fail(res, 403, 'Only the portal owner can open the remote terminal');
        tui.child?.kill(); tui.child = null; tui.url = null;
        return json(res, 200, { stopped: true });
      }

      fail(res, 404, 'Not found');
    } catch (error) {
      if (!res.headersSent) fail(res, error.status || 500, error.message || 'Portal error');
    }
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  const actual = server.address().port;
  return {
    server,
    url: `http://127.0.0.1:${actual}/`,
    close: async () => { for (const turn of turns.values()) turn.controller.abort(); tui.child?.kill(); await new Promise((resolve) => server.close(resolve)); },
  };
}

export async function portalMain(args = []) {
  const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const port = Number(value('--port') || 8800), host = value('--host') || '127.0.0.1';
  const home = value('--home') || process.env.APEX_HOME || path.join(homedir(), '.apex-cli');
  const { createStore } = await import('./store.js');
  const { store } = await createStore(home);
  const portal = await createPortal({ store, home, host, port });
  console.log(`APEX portal: ${portal.url}`);
  const close = async () => { await portal.close(); process.exit(0); };
  process.once('SIGINT', close); process.once('SIGTERM', close);
}
