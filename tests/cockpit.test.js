import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const waitFor = (read, re, limit = 15000) => new Promise((resolve, reject) => {
  const started = Date.now();
  const timer = setInterval(() => {
    const match = read().match(re);
    if (match) { clearInterval(timer); resolve(match); }
    else if (Date.now() - started > limit) { clearInterval(timer); reject(Error('timeout waiting for ' + re + ' output=' + read().slice(0, 300))); }
  }, 100);
});

test('cockpit streams the TUI behind a token and refuses input unless --control', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-cockpit-'));
  const proj = await mkdtemp(path.join(os.tmpdir(), 'apex-cockpit-proj-'));
  const child = spawn(process.execPath, ['bin/apex.js', 'cockpit', '--home', home, '--port', '0', proj], { cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  try {
    const match = await waitFor(() => out + err, /APEX cockpit read-only: (http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+)/);
    const url = new URL(match[1]);
    assert.equal(url.hostname, '127.0.0.1');
    assert.ok(url.searchParams.get('token').length >= 16);
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(url.origin + '/')).status, 401);
    assert.equal((await fetch(new URL('/input?token=' + url.searchParams.get('token'), url), { method: 'POST', body: 'x' })).status, 403);
    const page = await (await fetch(url)).text();
    assert.match(page, /APEX cockpit/);
    assert.match(page, /\/xterm\.js/);
    assert.ok(!page.includes('cdn.jsdelivr.net'));
    assert.equal((await fetch(url.origin + '/xterm.js')).status, 200);
    const stream = await fetch(new URL('/stream?token=' + url.searchParams.get('token'), url));
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    await stream.body?.cancel();
  } finally {
    child.kill();
    await new Promise((resolve) => { const t = setTimeout(resolve, 3000); child.on('close', () => { clearTimeout(t); resolve(); }); });
  }
});
