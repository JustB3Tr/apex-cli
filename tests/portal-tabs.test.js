import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createStore } from '../server/store.js';
import { createPortal } from '../server/portal.js';

// The composer's two tabs are mapped onto runtime modes by the portal. A
// recording runtime keeps that mapping observable without a provider round trip.
test('the composer maps its agent and chat tabs onto runtime modes', { timeout: 30_000 }, async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-tabs-'));
  const { store } = await createStore(home);
  const modes = [];
  const runtimeFactory = () => ({
    chat: async (options) => { modes.push(options.mode); return { content: 'ok' }; },
    approve: async () => ({}),
    cancel: async () => ({}),
    close: () => {},
  });
  const portal = await createPortal({ store, home, port: 0, runtimeFactory });
  try {
    const project = await store.createProject({ name: 'Tabs', path: await mkdtemp(path.join(os.tmpdir(), 'apex-portal-tabs-project-')) });
    const session = await store.createSession({ projectId: project.id, title: 'Tabs chat' });
    await store.writeSettings({ defaultModel: 'ollama:fixture', defaultMode: 'plan' });

    const signup = await fetch(portal.url + 'auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'tabs@example.com', password: 'a very long password', mode: 'signup' }) });
    assert.equal(signup.status, 200);
    const cookie = signup.headers.get('set-cookie').split(';')[0];
    const info = await (await fetch(portal.url + 'api/session', { headers: { cookie } })).json();

    // The turn stream ends on its terminal event, so reading it to the end is the
    // deterministic wait: no fixed delay can make this racy.
    const send = async (payload) => {
      const started = modes.length;
      const response = await fetch(portal.url + 'api/chats/' + session.id + '/message', {
        method: 'POST', headers: { cookie, 'x-csrf': info.csrf, 'content-type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (response.status !== 202) return { status: response.status, body: await response.json(), started };
      const { turnId } = await response.json();
      const text = await (await fetch(portal.url + 'api/turns/' + turnId, { headers: { cookie } })).text();
      assert.match(text, /"type":"done"/, 'the turn reached its terminal event');
      return { status: 202, started };
    };

    assert.equal((await send({ message: 'change the login form', mode: 'agent' })).status, 202);
    assert.deepEqual(modes, ['build'], 'the agent tab runs the full build mode');

    assert.equal((await send({ message: 'what does the login form do', mode: 'chat' })).status, 202);
    assert.deepEqual(modes, ['build', 'chat'], 'the chat tab runs read-only chat mode');

    // No mode keeps the saved default, and only ever plan or build.
    assert.equal((await send({ message: 'no mode given' })).status, 202);
    assert.equal(modes.at(-1), 'plan', 'an absent mode follows settings.defaultMode');
    await store.writeSettings({ defaultModel: 'ollama:fixture', defaultMode: 'build' });
    assert.equal((await send({ message: 'no mode, build default', mode: '' })).status, 202);
    assert.equal(modes.at(-1), 'build', 'an empty mode also follows settings.defaultMode');

    // An unrecognised tab is refused and never reaches the runtime.
    const rejected = await send({ message: 'try a sandbox', mode: 'sandbox' });
    assert.equal(rejected.status, 400);
    assert.match(rejected.body.error, /chat or agent/);
    assert.equal(modes.length, rejected.started, 'a rejected mode never starts a turn');
  } finally {
    await portal.close();
    await rm(home, { recursive: true, force: true });
  }
});
