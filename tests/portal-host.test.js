import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createStore } from '../server/store.js';
import { createPortal } from '../server/portal.js';

const WEB = fileURLToPath(new URL('../web/portal/', import.meta.url));

// Raw requests so the Host header can be set explicitly; fetch would keep the
// connection's own host and the routing under test would never be exercised.
function request(portal, { route = '/', host }) {
  const { hostname, port } = new URL(portal.url);
  return new Promise((resolve, reject) => {
    const call = http.request({ hostname, port, path: route, method: 'GET', headers: { host } }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    call.on('error', reject);
    call.end();
  });
}

test('the apex host serves the landing page, the chat host the chat app', { timeout: 30_000 }, async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-portal-host-'));
  const { store } = await createStore(home);
  const portal = await createPortal({ store, home, port: 0 });
  try {
    const port = new URL(portal.url).port;
    const apexHost = '127.0.0.1:' + port, chatHost = 'chat.127.0.0.1:' + port;
    const chatAsset = await stat(path.join(WEB, 'chat.html')).then(() => true, () => false);

    // The chat document may not be present in every build; the portal must answer
    // 503 there instead of crashing, so both paths are asserted through one helper.
    const assertChatShell = (response, label) => {
      if (chatAsset) {
        assert.equal(response.status, 200, label + ': ' + response.body.slice(0, 200));
        assert.match(String(response.headers['content-type']), /^text\/html/, label);
        assert.match(response.body, /id="chat-app"/, label + ' serves the chat app markup');
      } else {
        assert.equal(response.status, 503, label);
        assert.match(response.body, /not included in this build/, label);
      }
    };

    const landing = await request(portal, { host: apexHost });
    assert.equal(landing.status, 200);
    assert.match(landing.body, /Install Node\.js 22\+/, 'the apex host serves the setup copy');
    assert.match(landing.body, /Providers built in/, 'the apex host serves the provider section');
    assert.doesNotMatch(landing.body, /\{\{CHAT_(ORIGIN|HOST)\}\}/, 'the chat placeholders are substituted');
    // The landing names the chat surface. Its template placeholder is owned by the
    // landing work, so this only asserts the substitution once that marker exists.
    const template = await readFile(path.join(WEB, 'landing.html'), 'utf8');
    if (template.includes('{{CHAT_ORIGIN}}')) {
      assert.ok(landing.body.includes('/chat'), 'a loopback host points at the /chat route');
      assert.ok(!landing.body.includes('chat.127.0.0.1'), 'a loopback host is not addressed as a chat subdomain');
      const domain = await request(portal, { host: 'apex.example.com:' + port });
      assert.equal(domain.status, 200);
      assert.ok(domain.body.includes('https://chat.apex.example.com'), 'a real domain points at its own chat subdomain');
      assert.ok(domain.body.includes('chat.apex.example.com'), 'and names it');
    }

    assertChatShell(await request(portal, { host: chatHost, route: '/' }), 'chat host root');
    assertChatShell(await request(portal, { host: apexHost, route: '/chat' }), 'apex host /chat');

    const app = await request(portal, { host: apexHost, route: '/app' });
    assert.equal(app.status, 302);
    assert.equal(app.headers.location, '/?signin=1');

    // The app assets the chat page loads are served on any host.
    for (const [asset, type] of [['/chat.css', /^text\/css/], ['/chat.js', /^text\/javascript/]]) {
      if (!await stat(path.join(WEB, asset.slice(1))).then(() => true, () => false)) continue;
      const served = await request(portal, { host: chatHost, route: asset });
      assert.equal(served.status, 200, asset);
      assert.match(String(served.headers['content-type']), type, asset);
      assert.equal(served.headers['x-content-type-options'], 'nosniff', asset);
    }
  } finally {
    await portal.close();
    await rm(home, { recursive: true, force: true });
  }
});
