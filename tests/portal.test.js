import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createStore } from '../server/store.js';
import { createPortal } from '../server/portal.js';

test('source checkout portal CLI serves accurate setup and privacy guidance', { timeout: 20_000 }, async () => {
  const [guide, packageText] = await Promise.all([
    readFile(new URL('../PORTAL.md', import.meta.url), 'utf8'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ]);
  const manifest = JSON.parse(packageText);
  assert.equal(manifest.engines.node, '>=22');
  assert.ok(!manifest.files.some((entry) => entry === 'web' || entry.startsWith('web/')));
  assert.match(guide, /Node\.js 22 or newer/);
  assert.match(guide, /npm package is CLI-only and does not include the `web\/` portal or `remote-ui\/` browser companion assets/);
  assert.match(guide, /portal and the separate remote browser companion from a source checkout on the host PC/);
  assert.match(guide, /installed CLI can still be used in the terminal and for supported remote API operations/);
  assert.match(guide, /git clone https:\/\/github\.com\/JustB3Tr\/apex-cli\.git/);
  assert.match(guide, /node bin\/apex\.js portal --port 8800/);
  assert.match(guide, /node bin\/apex\.js remote host --folder "path\/to\/your\/project" --model "ollama:your-model" --budget 0/);
  assert.match(guide, /Windows DPAPI, macOS Keychain or Linux Secret Service/);
  assert.match(guide, /Hosted model requests send your prompts and may include context such as project file or vault excerpts and tool results/);
  assert.match(guide, /Loopback only\. Do not expose the portal without TLS, an authentication proxy and `APEX_WEB_SIGNUPS=invite`/);
  assert.match(guide, /accounts are not isolated by project: inviting or allowing another user to sign up grants access to the shared APEX home's projects, vault notes and potentially configured functionality/i);

  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-source-'));
  const child = spawn(process.execPath, ['bin/apex.js', 'portal', '--port', '0', '--home', home], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  try {
    const url = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(Error('Portal did not start: ' + stderr)), 10_000);
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
      child.once('exit', (code) => { clearTimeout(timer); reject(Error('Portal exited before startup (' + code + '): ' + stderr)); });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        output += chunk;
        const match = /APEX portal: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(output);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    const response = await fetch(url);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Node\.js 22\+/);
    assert.match(html, /npm package is CLI-only and does not include the web portal/);
    assert.match(html, /git clone https:\/\/github\.com\/JustB3Tr\/apex-cli\.git/);
    assert.match(html, /node bin\/apex\.js portal --port 8800/);
    assert.match(html, /http:\/\/127\.0\.0\.1:8800\//);
    assert.match(html, /non-empty chats from the same APEX home/);
    assert.match(html, /Saved provider keys use local OS-backed storage/);
    assert.match(html, /Hosted model requests send prompts and may include project or vault excerpts and tool results/);
    assert.doesNotMatch(html, /Your models, keys and files stay on your machine/);
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await stopped;
    }
  }
});

test('phone number signup and sign-in work locally with formatting normalized', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-phone-'));
  const { store } = await createStore(home);
  const portal = await createPortal({ store, home, port: 0 });
  try {
    const signup = await fetch(portal.url + 'auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '+1 (555) 010-2030', password: 'a very long password', mode: 'signup' }) });
    assert.equal(signup.status, 200);
    const cookie = signup.headers.get('set-cookie').split(';')[0];
    const info = await (await fetch(portal.url + 'api/session', { headers: { cookie } })).json();
    assert.equal(info.user.provider, 'phone');
    assert.equal(info.user.email, '+15550102030');
    const login = await fetch(portal.url + 'auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '+15550102030', password: 'a very long password', mode: 'login' }) });
    assert.equal(login.status, 200);
    const bad = await fetch(portal.url + 'auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '123', password: 'a very long password', mode: 'signup' }) });
    assert.equal(bad.status, 400);
  } finally {
    await portal.close();
  }
});

test('portal gates the app, shares scrubbed chats, and imports/exports the vault', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-'));
  const projectPath = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-project-'));
  const vaultPath = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-vault-'));
  await writeFile(path.join(vaultPath, 'Note.md'), 'hello vault');
  const { store } = await createStore(home);
  const project = await store.createProject({ name: 'Portal project', path: projectPath });
  await store.updateProject(project.id, { vaultPath });
  const session = await store.createSession({ projectId: project.id, title: 'Portal chat' });
  await store.appendMessage(session.id, { role: 'user', content: 'hello <script>alert(1)</script>' });
  await store.appendMessage(session.id, { role: 'assistant', content: 'done', usage: { inputTokens: 3, outputTokens: 1, cost: 0, model: 'ollama:fixture' } });
  await store.appendMessage(session.id, { role: 'tool', content: '{"secret":"should not share"}' });

  const portal = await createPortal({ store, home, port: 0 });
  try {
    const landing = await fetch(portal.url);
    assert.equal(landing.status, 200);
    const html = await landing.text();
    assert.match(html, /github\.com\/JustB3Tr\/apex-cli/);
    assert.match(html, /Providers built in/);

    const app = await fetch(portal.url + 'app', { redirect: 'manual' });
    assert.equal(app.status, 302);

    const signup = await fetch(portal.url + 'auth/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'grandma@example.com', password: 'a very long password', mode: 'signup' }) });
    assert.equal(signup.status, 200);
    const cookie = signup.headers.get('set-cookie').split(';')[0];
    const info = await (await fetch(portal.url + 'api/session', { headers: { cookie } })).json();
    assert.ok(info.csrf);

    const chatsResponse = await fetch(portal.url + 'api/chats', { headers: { cookie } });
    const chats = await chatsResponse.json();
    assert.equal(chatsResponse.status, 200, JSON.stringify(chats));
    assert.ok(chats.chats.some((chat) => chat.id === session.id));

    const blocked = await fetch(portal.url + 'api/chats/' + session.id + '/share', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(blocked.status, 403);

    const share = await fetch(portal.url + 'api/chats/' + session.id + '/share', { method: 'POST', headers: { cookie, 'x-csrf': info.csrf, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(share.status, 200);
    const { url } = await share.json();
    const shared = await (await fetch(portal.url.replace(/\/$/, '') + url)).text();
    assert.match(shared, /&lt;script&gt;/);
    assert.ok(!shared.includes('<script>alert(1)</script>'));
    assert.ok(!shared.includes('should not share'), 'tool output must not be shared');
    const revoke = await fetch(portal.url + 'api/shares/' + url.split('/').pop(), { method: 'DELETE', headers: { cookie, 'x-csrf': info.csrf, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(revoke.status, 200);
    assert.equal((await fetch(portal.url.replace(/\/$/, '') + url)).status, 404);

    const files = await (await fetch(portal.url + 'api/vault/files?project=' + project.id, { headers: { cookie } })).json();
    assert.equal(files.files[0].path, 'Note.md');

    const bundle = { bundle: 'apex-vault-export', version: 1, files: [{ path: 'Imported.md', content: 'imported note' }] };
    const imported = await fetch(portal.url + 'api/vault/import', { method: 'POST', headers: { cookie, 'x-csrf': info.csrf, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, bundle }) });
    assert.equal(imported.status, 200);
    assert.equal(await readFile(path.join(vaultPath, 'Imported.md'), 'utf8'), 'imported note');

    const escape = await fetch(portal.url + 'api/vault/files?project=' + project.id + '&path=../outside.md', { headers: { cookie } });
    assert.notEqual(escape.status, 200);
  } finally {
    await portal.close();
  }
});

test('portal gates extra signups, issues invites, logs out and streams a composer turn', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-gate-'));
  const { store } = await createStore(home);
  const runtimeFactory = ({ emit }) => ({
    chat: async () => { emit({ type: 'delta', partial: true, text: 'hello' }); return { content: 'hello', usage: { inputTokens: 1, outputTokens: 1, cost: null } }; },
    approve: async () => ({}), cancel: async () => ({}), close: () => {},
  });
  const portal = await createPortal({ store, home, port: 0, runtimeFactory });
  try {
    const first = await fetch(portal.url + 'auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.com', password: 'a very long password', mode: 'signup' }) });
    assert.equal(first.status, 200);
    const ownerCookie = first.headers.get('set-cookie').split(';')[0];
    const owner = await (await fetch(portal.url + 'api/session', { headers: { cookie: ownerCookie } })).json();
    assert.equal(owner.user.owner, true);

    const blocked = await fetch(portal.url + 'auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'friend@example.com', password: 'a very long password', mode: 'signup' }) });
    assert.equal(blocked.status, 403);

    const invited = await fetch(portal.url + 'api/invites', { method: 'POST', headers: { cookie: ownerCookie, 'x-csrf': owner.csrf, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(invited.status, 200);
    const { code } = await invited.json();
    const second = await fetch(portal.url + 'auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'friend@example.com', password: 'a very long password', mode: 'signup', invite: code }) });
    assert.equal(second.status, 200);
    const friendCookie = second.headers.get('set-cookie').split(';')[0];
    const friend = await (await fetch(portal.url + 'api/session', { headers: { cookie: friendCookie } })).json();
    assert.equal(friend.user.owner, false);

    const logout = await fetch(portal.url + 'auth/logout', { method: 'POST', headers: { cookie: ownerCookie, 'x-csrf': owner.csrf, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(logout.status, 200);
    assert.equal((await fetch(portal.url + 'api/session', { headers: { cookie: ownerCookie } })).status, 401);

    const project = await store.createProject({ name: 'Composer', path: await mkdtemp(path.join(os.tmpdir(), 'apex-portal-compose-')) });
    const session = await store.createSession({ projectId: project.id, title: 'Composer chat' });
    await store.writeSettings({ defaultModel: 'ollama:fixture' });
    // A guest cannot post into a chat that belongs to the owner's terminal.
    const foreign = await fetch(portal.url + 'api/chats/' + session.id + '/message', { method: 'POST', headers: { cookie: friendCookie, 'x-csrf': friend.csrf, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'hello' }) });
    assert.equal(foreign.status, 404);
    // A guest starts its own chat and talks to the agent there.
    const own = await fetch(portal.url + 'api/chats', { method: 'POST', headers: { cookie: friendCookie, 'x-csrf': friend.csrf, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Guest chat' }) });
    assert.equal(own.status, 201);
    const { id: guestChat } = await own.json();
    const sent = await fetch(portal.url + 'api/chats/' + guestChat + '/message', { method: 'POST', headers: { cookie: friendCookie, 'x-csrf': friend.csrf, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'hello' }) });
    assert.equal(sent.status, 202);
    const { turnId } = await sent.json();
    const stream = await fetch(portal.url + 'api/turns/' + turnId, { headers: { cookie: friendCookie } });
    const text = await stream.text();
    assert.match(text, /"type":"delta"/);
    assert.match(text, /hello/);
    assert.match(text, /"type":"done"/);
  } finally {
    await portal.close();
  }
});
