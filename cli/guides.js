// Plain-language guides for the big features. Reachable from Ctrl+P, never the front page.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { roomSecrets } from '../server/room-secrets.js';
import { digest } from '../server/safe-content.js';
import { mcpMarketplace } from '../server/mcp-catalog.js';
import { extensionManager } from '../server/extensions.js';

export const GUIDES = [
  { id: 'setup', label: 'Setup · first-time guide', description: 'Vault, provider, permissions and a first task' },
  { id: 'room', label: 'Room · connect people', description: 'Create a shared room (local hub included) or join with an invitation' },
  { id: 'model', label: 'Model · connect a provider', description: 'Pick a local model or connect a provider key' },
  { id: 'plugins', label: 'Marketplace · plugins and skills', description: 'Install plugins that add commands and workflows' },
  { id: 'mcp', label: 'MCP · add tools', description: 'Browse ready-made tools or connect a server' },
  { id: 'doctor', label: 'Doctor · check my setup', description: 'Local checks for keys, model server, Git and recent failures' },
  { id: 'vault', label: 'Vault · notes and context', description: 'Set up or inspect the local project vault' },
  { id: 'team', label: 'Team · delegate a goal', description: 'Propose scoped agents with approval' },
  { id: 'repo', label: 'Repository · git', description: 'Initialize, connect or inspect Git' },
  { id: 'jobs', label: 'Jobs · background work', description: 'Create a bounded job with a spending cap' },
  { id: 'attention', label: 'Attention · parked work', description: 'Review questions and paused jobs' },
];

const item = (value, label, description = '') => ({ value, label, description });

const waitForHub = (child, limit = 8000) => new Promise((resolve) => {
  let buf = '', settled = false;
  const finish = (value) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
  const timer = setTimeout(() => finish(null), limit);
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    const endpoint = buf.match(/APEX collaboration hub (\S+)/)?.[1];
    const file = buf.match(/Owner bootstrap token file: (.+)/)?.[1];
    if (endpoint && file) finish({ endpoint: endpoint.replace(/\/$/, ''), file: file.trim() });
  });
  child.stderr.on('data', () => {});
  child.on('exit', () => finish(null));
});

async function startLocalHub(context) {
  const home = path.join(context.store.home, 'hub');
  const executable = fileURLToPath(new URL('../bin/apex.js', import.meta.url));
  for (const port of [8789, 8790, 8791, 8792]) {
    const child = spawn(process.execPath, [executable, 'hub', '--home', home, '--port', String(port)], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const info = await waitForHub(child);
    if (!info) { child.kill(); continue; }
    child.stdout.destroy(); child.stderr.destroy(); child.unref();
    await context.store.writeSettings({ localHub: { pid: child.pid, endpoint: info.endpoint, home } });
    const token = (await readFile(info.file, 'utf8')).trim();
    const secrets = roomSecrets(context.store.home);
    await secrets.set('hub-owner:' + digest(info.endpoint), { token });
    return info.endpoint;
  }
  throw Error('Could not start a local hub on ports 8789-8792');
}

async function roomGuide(c) {
  const ui = c.ui;
  const choice = await ui.dialog({
    title: 'Room guide',
    description: 'Bring one other person into this project. Each person keeps their own API key; the room shares messages and context, not credentials.',
    items: [
      item('create', 'Start a room for this project', 'Easiest: run a hub on this computer and send one invitation'),
      item('join', 'Join someone else’s room', 'Paste the invitation they sent you'),
    ],
  });
  if (choice === null) return;

  if (choice === 'join') {
    await c.command('/room join');
    return;
  }

  const where = await ui.dialog({
    title: 'Where should the room live?',
    description: 'The hub is a small local server. For a real friend on another computer it needs a reachable HTTPS address; on this computer it is loopback only.',
    items: [
      item('local', 'Start one on this computer', 'Fastest for a rehearsal or a shared machine'),
      item('remote', 'Use a hub I already have', 'Paste its HTTPS URL; the owner token is asked once'),
    ],
  });
  if (where === null) return;

  let endpoint;
  if (where === 'local') {
    c.print('Starting a local collaboration hub…');
    endpoint = await startLocalHub(c);
    c.print('Hub ready at ' + endpoint);
  } else {
    const url = await ui.dialog({ title: 'Hub URL', description: 'The HTTPS address printed by the hub owner.', input: true });
    if (!url) return;
    endpoint = url.trim();
  }

  await c.command('/room create ' + endpoint);
  await c.command('/room invite');
  await ui.dialog({
    title: 'What your friend does',
    description: 'Send the invitation privately. Your friend installs APEX, runs /room join, pastes it with F7, then /group to chat. Each person still uses their own model and key.' + (where === 'local' ? ' The rehearsal hub stays running on this computer at ' + endpoint + '; stop it with /room hub stop.' : ''),
    items: [item(true, 'Done')],
  });
}

async function mcpGuide(c) {
  const choice = await c.ui.dialog({
    title: 'MCP tools guide',
    description: 'MCP servers add tools such as browser testing, documentation lookup or Roblox Studio. Nothing connects or starts without your approval.',
    items: [
      item('browse', 'Browse ready-made tools', 'Recommended: pick from the curated catalog'),
      item('manual', 'Paste a config or connect an existing server', 'Advanced'),
    ],
  });
  if (choice === null) return;
  if (choice === 'manual') return c.command('/mcp');
  const rows = mcpMarketplace(c.store.home).list('');
  if (!rows.length) return c.print('No curated tools are available in this build.');
  const id = await c.ui.dialog({
    title: 'MCP marketplace',
    description: 'Pick a tool. You will see exactly what it runs before anything connects.',
    items: rows.map((row) => item(row.id, row.name, row.description)),
  });
  if (id) await c.command('/mcp install ' + id);
}

async function pluginGuide(c) {
  const extensions = extensionManager(c.store.home);
  let rows = await extensions.search('');
  if (!rows.length) {
    await extensions.addMarket('builtin').catch(() => {});
    rows = await extensions.search('');
  }
  if (!rows.length) return c.print('No plugin catalogs are configured. Use /plugin marketplace add builtin.');
  const choice = await c.ui.dialog({
    title: 'Plugin marketplace',
    description: 'Plugins add commands and skills. Installation is reviewed; nothing runs automatically.',
    items: [
      ...rows.map((row) => item(row.id, row.name + (row.version ? ' · ' + row.version : ''), row.description)),
      item('__installed__', 'See installed plugins'),
    ],
  });
  if (choice === null) return;
  if (choice === '__installed__') return c.command('/plugin list');
  await c.command('/plugin install ' + choice);
  await c.ui.dialog({
    title: 'Plugin installed',
    description: 'Its commands and skills are available now. /skills lists workflows; /plugin list manages plugins.',
    items: [item(true, 'Done')],
  });
}

async function modelGuide(c) {
  const choice = await c.ui.dialog({
    title: 'Model guide',
    description: 'APEX can use a local model or a provider key you already have. Nothing is sent until you start a task.',
    items: [
      item('local', 'Use a local model', 'Ollama, LM Studio, llama.cpp or vLLM on this computer'),
      item('api', 'Connect an API provider', 'OpenRouter, OpenAI, Anthropic and others'),
    ],
  });
  if (choice === null) return;
  if (choice === 'local') {
    await c.command('/model');
    c.print('Local models need no key. If the list is empty, start your model server and run /model again.');
  } else {
    await c.command('/providers');
    c.print('The provider menu can save a key or choose a model. Keys are stored locally and hidden.');
  }
}

async function repoGuide(c) {
  const choice = await c.ui.dialog({
    title: 'Repository guide',
    description: 'APEX can work with an existing checkout or start Git in this folder.',
    items: [item('init', 'Initialize Git here'), item('menu', 'Open repository actions')],
  });
  if (choice === null) return;
  await c.command(choice === 'init' ? '/repo init' : '/repo');
}

async function teamGuide(c) {
  const goal = await c.ui.dialog({ title: 'Team goal', description: 'What should the team finish? Up to three scoped agents can work on it after you approve.', input: true });
  if (!goal?.trim()) return;
  await c.command('/team ' + goal.trim());
}

async function jobGuide(c) {
  const choice = await c.ui.dialog({
    title: 'Background job guide',
    description: 'A job survives the terminal and has its own spending cap. It starts only when you explicitly start it.',
    items: [item('menu', 'Open job actions'), item('later', 'Not now')],
  });
  if (choice === 'menu') await c.command('/job');
}

export async function runGuide(id, context) {
  if (!context.ui) throw Error('Guides need an interactive terminal');
  if (id === 'setup') return context.command('/setup');
  if (id === 'room') return roomGuide(context);
  if (id === 'model') return modelGuide(context);
  if (id === 'plugins') return pluginGuide(context);
  if (id === 'mcp') return mcpGuide(context);
  if (id === 'doctor') return context.command('/doctor');
  if (id === 'vault') return context.command('/vault');
  if (id === 'team') return teamGuide(context);
  if (id === 'repo') return repoGuide(context);
  if (id === 'jobs') return jobGuide(context);
  if (id === 'attention') return context.command('/attention');
  throw Error('Unknown guide');
}
