// APEX Live Cockpit: streams the real TerminalUI to a browser, read-only by default.
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const arg = (args, name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : null;
};

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>APEX cockpit</title>
<link rel="stylesheet" href="/xterm.css">
<style>
html,body{margin:0;height:100%;background:#07070b;color:#aaa;font:12px ui-monospace,Consolas,monospace}
#term{height:100%;padding:8px;box-sizing:border-box}
#badge{position:fixed;right:10px;top:6px;z-index:9;padding:2px 8px;border-radius:8px;background:#151520;color:#8f8;font-size:11px}
#badge.ro{color:#f80}
body.input #badge::after{content:' · control'}
</style></head><body>
<div id="badge">APEX cockpit</div><div id="term"></div>
<script src="/xterm.js"></script>
<script>
const token=new URLSearchParams(location.search).get('token')||'';
const control=new URLSearchParams(location.search).get('control')==='1';
const term=new Terminal({cols:132,rows:38,fontSize:13,fontFamily:'Cascadia Mono, Consolas, monospace',scrollback:5000,allowProposedApi:true,cursorBlink:false});
term.open(document.getElementById('term'));
if(control){document.body.classList.add('input');}
term.onData(d=>{if(control)fetch('/input?token='+encodeURIComponent(token),{method:'POST',body:d}).catch(()=>{});});
const dec=new TextDecoder();
const es=new EventSource('/stream?token='+encodeURIComponent(token));
es.onmessage=e=>{const bin=atob(e.data),arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);term.write(dec.decode(arr));};
</script></body></html>`;

export async function cockpitMain(argv = []) {
  const args = [...argv];
  const port = Number(arg(args, '--port') || 0);
  const home = arg(args, '--home') || process.env.APEX_HOME || path.join(homedir(), '.apex-cli');
  const recordPath = arg(args, '--record');
  const control = args.includes('--control');
  const supplied = arg(args, '--token');
  const token = supplied || randomBytes(24).toString('base64url');
  if (token.length < 16) throw Error('Cockpit token must be at least 16 characters');
  const project = args.find((v) => !v.startsWith('--')) || process.cwd();

  let recorder = null;
  if (recordPath) {
    await mkdir(path.dirname(path.resolve(recordPath)), { recursive: true });
    recorder = createWriteStream(path.resolve(recordPath), { flags: 'a' });
  }

  const fakeIn = new PassThrough();
  fakeIn.isTTY = true; fakeIn.isRaw = false; fakeIn.setRawMode = () => {};
  const stdin = process.stdin;
  for (const m of ['on', 'once', 'off', 'removeListener', 'addListener']) stdin[m] = (...a) => fakeIn[m](...a);
  stdin.resume = () => fakeIn.resume(); stdin.pause = () => fakeIn.pause();
  stdin.isTTY = true; stdin.setRawMode = () => {};

  const chunks = [];
  let bytes = 0;
  const live = new Set();
  const push = (chunk) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    if (!text) return;
    chunks.push(text); bytes += text.length;
    while (bytes > 1_500_000 && chunks.length > 1) bytes -= chunks.shift().length;
    recorder?.write(text);
    const payload = `data: ${Buffer.from(text, 'utf8').toString('base64')}\n\n`;
    for (const res of live) res.write(payload);
  };
  process.stdout.isTTY = true; process.stdout.columns = 132; process.stdout.rows = 38;
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => { push(chunk); return true; };
  process.env.TERM = 'xterm-256color';

  const authorized = (url, req) => {
    const value = url.searchParams.get('token') || req.headers['x-apex-token'];
    if (typeof value !== 'string' || value.length !== token.length) return false;
    return timingSafeEqual(Buffer.from(value), Buffer.from(token));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && (url.pathname === '/xterm.js' || url.pathname === '/xterm.css')) {
      const name = url.pathname.slice(1), type = name.endsWith('.css') ? 'text/css' : 'text/javascript';
      res.writeHead(200, { 'content-type': type + '; charset=utf-8', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' });
      res.end(await readFile(new URL('../web/vendor/' + name, import.meta.url)));
      return;
    }
    if (!authorized(url, req)) { res.writeHead(401, { 'content-type': 'text/plain' }); res.end('Unauthorized. Use the URL printed by apex cockpit.'); return; }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE.replace('<div id="badge">APEX cockpit</div>', `<div id="badge" class="${control ? '' : 'ro'}">APEX cockpit</div>`));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`data: ${Buffer.from(chunks.join(''), 'utf8').toString('base64')}\n\n`);
      live.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clearInterval(ping); live.delete(res); });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/input') {
      if (!control) { res.writeHead(403, { 'content-type': 'text/plain' }); res.end('Cockpit is read-only. Restart with --control to allow input.'); return; }
      let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => { fakeIn.write(body); res.writeHead(204); res.end(); });
      return;
    }
    res.writeHead(404); res.end('Not found');
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actualPort = server.address().port;
  const url = `http://127.0.0.1:${actualPort}/?token=${encodeURIComponent(token)}${control ? '&control=1' : ''}`;
  originalWrite(`APEX cockpit ${control ? 'control' : 'read-only'}: ${url}\n`);
  if (recordPath) originalWrite(`Recording ANSI stream: ${path.resolve(recordPath)}\n`);

  const { run } = await import('./main.js');
  try {
    await run(['--home', home, project]);
  } finally {
    for (const res of live) res.end();
    live.clear();
    await new Promise((resolve) => server.close(resolve));
    recorder?.end();
  }
}
