// APEX web portal: landing, local sign-in, chats, keys, vault, share links and remote TUI.
import http from 'node:http';
import path from 'node:path';
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { document } from './document.js';
import { scrub, digest, portableMessage } from './safe-content.js';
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
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (res, status, value) => { const body = JSON.stringify(value); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
const fail = (res, status, message) => json(res, status, { error: message });

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map((part) => part.trim().split('=')).filter((p) => p.length === 2).map(([k, v]) => [k, decodeURIComponent(v)]));
}

async function body(req, limit = 1_000_000) {
  let text = '', size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(Error('Request too large'), { status: 413 }); text += chunk; }
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw Object.assign(Error('Expected JSON body'), { status: 400 }); }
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
  buttons.push(config.github ? '<a class="auth" href="/auth/github">Continue with GitHub</a>' : '<span class="auth disabled" title="Set APEX_WEB_GITHUB_CLIENT_ID and APEX_WEB_GITHUB_CLIENT_SECRET">GitHub · not configured</span>');
  for (const provider of config.oidc) buttons.push(`<a class="auth" href="/auth/oidc/${encodeURIComponent(provider.id)}">Continue with ${escapeHtml(provider.name || provider.id)}</a>`);
  if (!config.oidc.length) buttons.push('<span class="auth disabled" title="Set APEX_WEB_OIDC to a JSON list of {id,name,issuer,clientId,clientSecret}">Google / Apple / SSO · not configured</span>');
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
  return rows.map((row) => `<div class="provider"><div class="pname">${escapeHtml(row.name)}</div><div class="pmeta"><span>${row.local ? 'local' : row.source === 'missing' ? 'key needed' : 'key ' + row.source}</span><span>${escapeHtml(row.protocol)}</span></div></div>`).join('');
}

async function vaultFiles(root, limit = 300) {
  const files = [];
  async function walk(folder, relative = '') {
    for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= limit) return;
      if (entry.isSymbolicLink()) continue;
      const rel = relative ? relative + '/' + entry.name : entry.name;
      if (rel.split('/').some((part) => part.startsWith('.'))) continue;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full, rel);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const info = await stat(full);
        if (info.size <= 1_000_000) files.push({ path: rel, bytes: info.size });
      }
    }
  }
  await walk(root);
  return files;
}

function safeVaultPath(root, relative) {
  const value = String(relative || '').replaceAll('\\', '/');
  if (!value.endsWith('.md') || value.startsWith('/') || value.includes('..') || /^[A-Za-z]:/.test(value)) throw Error('Choose a Markdown file inside the vault');
  const full = path.resolve(root, value), base = path.resolve(root);
  if (!full.startsWith(base + path.sep)) throw Error('Vault path escapes the vault');
  return full;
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

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const method = req.method || 'GET';
      const origin = `http://${req.headers.host || `127.0.0.1:${port}`}`;

      if (url.pathname === '/style.css' || url.pathname === '/app.js' || url.pathname === '/landing.js') {
        const name = url.pathname.slice(1), type = name.endsWith('.css') ? 'text/css' : 'text/javascript';
        res.writeHead(200, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-cache', ...securityHeaders }); res.end(await readFile(baseAsset(name))); return;
      }
      if (method === 'GET' && url.pathname === '/') {
        const rows = await providerRows(store, home), liveSettings = await store.readSettings();
        const known = [...new Set([...Object.keys(liveSettings.modelPrices || {}), ...Object.keys(liveSettings.modelMetadata || {})])].slice(0, 12);
        const html = (await readFile(baseAsset('landing.html'), 'utf8'))
          .replace('{{PROVIDERS}}', providerCards(rows))
          .replace('{{PROVIDER_COUNT}}', String(rows.length))
          .replace('{{MODELS}}', known.length ? known.map((m) => `<code>${escapeHtml(modelText(m, liveSettings.defaultEffort))}</code>`).join(' ') : '<span class="meta">Connect a provider to discover models.</span>')
          .replace('{{AUTH}}', authButtons(oauth))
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
        const tokenResponse = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: process.env.APEX_WEB_GITHUB_CLIENT_ID, client_secret: process.env.APEX_WEB_GITHUB_CLIENT_SECRET, code }) });
        const token = await tokenResponse.json();
        if (!token.access_token) return fail(res, 401, 'GitHub sign-in failed');
        const profile = await (await fetch('https://api.github.com/user', { headers: { authorization: 'Bearer ' + token.access_token, accept: 'application/vnd.github+json', 'user-agent': 'apex-portal' } })).json();
        const user = await findOrCreateUser(db, { provider: 'github', subject: String(profile.id), email: profile.email || `${profile.login}@users.noreply.github.com`, name: profile.name || profile.login });
        const session = await newSession(db, user.id);
        res.writeHead(302, { location: '/app', 'set-cookie': `${COOKIE}=${session.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400` }); res.end(); return;
      }
      if (method === 'GET' && url.pathname.startsWith('/auth/oidc/')) {
        const id = url.pathname.split('/').pop(), provider = oauth.oidc.find((p) => p.id === id);
        if (!provider) return fail(res, 501, 'That OIDC provider is not configured');
        const discovery = await (await fetch(provider.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration')).json();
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
        const tok = await (await fetch(known.discovery.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form })).json();
        if (!tok.access_token) return fail(res, 401, 'SSO sign-in failed');
        const info = await (await fetch(known.discovery.userinfo_endpoint, { headers: { authorization: 'Bearer ' + tok.access_token } })).json();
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
            const count = session.messageCount ?? session.messages?.length ?? 0;
            if (!includeEmpty && count === 0) continue;
            chats.push({ projectId: project.id, project: project.name, id: session.id, title: session.title, updatedAt: session.updatedAt, messages: count });
          }
        }
        chats.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
        return json(res, 200, { chats });
      }
      if (method === 'GET' && /^\/api\/chats\/[^/]+$/.test(url.pathname)) {
        const id = url.pathname.split('/')[3], session = await store.getSession(id), project = await store.getProject(session.projectId);
        const projections = await store.records('events', { projectId: project.id, type: 'context_projection' });
        const projection = projections.filter((e) => e.data?.sessionId === id && !e.data.agentId).at(-1)?.data || null;
        return json(res, 200, { title: session.title, project: project.name, projection, messages: session.messages.map((m) => ({ role: m.role, content: clean(m.content, 60_000), createdAt: m.createdAt, usage: m.usage || null, error: Boolean(m.error) })) });
      }
      if (method === 'POST' && /^\/api\/chats\/[^/]+\/message$/.test(url.pathname)) {
        const id = url.pathname.split('/')[3], session = await store.getSession(id), settings = await store.readSettings();
        const { message } = await body(req);
        if (typeof message !== 'string' || !message.trim() || message.length > 20_000) return fail(res, 400, 'Enter a message of 1-20000 characters');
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
            mode: settings.defaultMode === 'plan' ? 'plan' : 'build', effort: settings.defaultEffort,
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
        const exported = { type: 'apex-chat-export', version: 1, title: session.title, exportedAt: new Date().toISOString(), messages: session.messages.map(portableMessage) };
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="apex-chat-${id.slice(0, 8)}.json"` }); return res.end(JSON.stringify(exported, null, 1));
      }
      if (method === 'POST' && url.pathname.startsWith('/api/chats/') && url.pathname.endsWith('/share')) {
        const id = url.pathname.split('/')[3], session = await store.getSession(id);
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
        const { provider, key } = await body(req);
        const rows = await providerRows(store, home), row = rows.find((p) => p.id === provider);
        if (!row) return fail(res, 400, 'Unknown provider');
        if (typeof key !== 'string' || key.length < 6 || key.length > 4096) return fail(res, 400, 'Enter a provider key');
        if (row.local) return fail(res, 400, 'Local providers do not need a key');
        await vault.set(provider, key.trim());
        return json(res, 200, { ok: true, provider });
      }
      if (method === 'DELETE' && url.pathname === '/api/keys') {
        const { provider } = await body(req);
        await vault.remove(String(provider || ''));
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && url.pathname === '/api/models') {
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
        const projects = (await store.listProjects()).filter((p) => p.vaultPath);
        return json(res, 200, { projects: projects.map((p) => ({ id: p.id, name: p.name, path: p.vaultPath })) });
      }
      if (method === 'GET' && url.pathname === '/api/vault/files') {
        const project = await store.getProject(url.searchParams.get('project')), root = project.vaultPath;
        if (!root) return fail(res, 400, 'This project has no vault');
        const files = await vaultFiles(root);
        const relative = url.searchParams.get('path');
        if (!relative) return json(res, 200, { files });
        return json(res, 200, { path: relative, content: clean(await readFile(safeVaultPath(root, relative), 'utf8'), 200_000) });
      }
      if (method === 'GET' && url.pathname === '/api/vault/export') {
        const project = await store.getProject(url.searchParams.get('project')), root = project.vaultPath;
        if (!root) return fail(res, 400, 'This project has no vault');
        const files = [];
        for (const file of await vaultFiles(root)) files.push({ path: file.path, content: clean(await readFile(safeVaultPath(root, file.path), 'utf8'), 200_000) });
        const bundle = { bundle: 'apex-vault-export', version: 1, project: project.name, exportedAt: new Date().toISOString(), files };
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="apex-vault-${project.id.slice(0, 8)}.json"` }); return res.end(JSON.stringify(bundle, null, 1));
      }
      if (method === 'POST' && url.pathname === '/api/vault/import') {
        const { projectId, bundle } = await body(req, 5_000_000);
        if (bundle?.bundle !== 'apex-vault-export' || bundle.version !== 1 || !Array.isArray(bundle.files) || bundle.files.length > 300) return fail(res, 400, 'Not an APEX vault export');
        const project = await store.getProject(projectId), root = project.vaultPath;
        if (!root) return fail(res, 400, 'Configure a vault for this project first');
        let written = 0, total = 0;
        for (const file of bundle.files) {
          if (typeof file?.path !== 'string' || typeof file?.content !== 'string') continue;
          total += file.content.length;
          if (total > 2_000_000) return fail(res, 413, 'Vault import is too large');
          const target = safeVaultPath(root, file.path);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, file.content, 'utf8');
          written++;
        }
        return json(res, 200, { imported: written });
      }
      if (method === 'POST' && url.pathname === '/api/tui/open') {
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
