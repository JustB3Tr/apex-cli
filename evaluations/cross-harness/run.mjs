// Cross-harness runner. $0 free-model runs only. No secrets are logged.
import { spawn } from 'node:child_process';
import { mkdir, cp, writeFile, readFile, appendFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { credentialVault } from '../../cli/credentials.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const MODEL = 'baidu/ernie-5.5-flash-preview:free';
const APEX = path.join(ROOT, 'bin', 'apex.js');
const OPENCODE = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
const ANUS = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anus-dev', 'anus', 'bin', 'anus.mjs');
const HOME = process.env.USERPROFILE || '';
const TIMEOUT = Number(process.env.RUN_TIMEOUT_MS || 12 * 60 * 1000);

const arg = (name, fallback) => {
  const hit = process.argv.find((v) => v.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const tasksArg = arg('tasks', null), harnessArg = arg('harnesses', null);
const trials = Number(arg('trials', '1'));
const TAG = arg('tag', '');
const suite = JSON.parse(await readFile(path.join(HERE, 'suite.json'), 'utf8'));
const split = JSON.parse(await readFile(path.join(HERE, 'split.json'), 'utf8'));
const taskIds = (tasksArg ? tasksArg.split(',') : Object.keys(suite.tasks)).sort();
const harnesses = (harnessArg ? harnessArg.split(',') : ['apex', 'opencode', 'codex', 'anus']).sort();
const key = await credentialVault(path.join(HOME, '.apex-cli')).get('openrouter');
if (!key) throw Error('No OpenRouter key in the APEX vault; refusing to run.');

// Deterministic order, seed 20261129.
function lcg(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
const rand = lcg(split.seed);
const cells = [];
for (const task of taskIds) for (const harness of harnesses) for (let trial = 1; trial <= trials; trial++) cells.push({ task, harness, trial });
for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
const order = cells.map((c) => `${c.task}:${c.harness}:${c.trial}`);
await mkdir(path.join(HERE, 'runs'), { recursive: true });
await writeFile(path.join(HERE, 'runs', 'order.json'), JSON.stringify({ seed: split.seed, order }, null, 1) + '\n');

const killTree = (pid) => spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
function exec(command, args, { cwd, env, timeout = TIMEOUT }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeout);
    child.stdout.on('data', (d) => (stdout = (stdout + d).slice(-2_000_000)));
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-1_000_000)));
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: null, signal: null, stdout, stderr: stderr + e.message, ms: Date.now() - started, timedOut }); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr, ms: Date.now() - started, timedOut }); });
  });
}

async function prepare(runId, harness) {
  const dir = path.join(HERE, 'runs', runId);
  const workspace = path.join(dir, 'workspace');
  await mkdir(workspace, { recursive: true });
  await cp(path.join(HERE, 'tasks', taskOf(runId), 'repo'), workspace, { recursive: true });
  await exec('git', ['init', '-q'], { cwd: workspace, env: process.env });
  await exec('git', ['add', '.'], { cwd: workspace, env: process.env });
  await exec('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.com', 'commit', '-qm', 'pristine'], { cwd: workspace, env: process.env, timeout: 30000 });
  const cfg = path.join(dir, 'config');
  await mkdir(cfg, { recursive: true });
  const env = { ...process.env, CI: '1', DO_NOT_TRACK: '1', NO_COLOR: '1', NODE_OPTIONS: '' };
  if (harness === 'apex') {
    const home = path.join(cfg, 'apex');
    await mkdir(home, { recursive: true });
    await cp(path.join(HOME, '.apex-cli', 'credentials.enc.json'), path.join(home, 'credentials.enc.json')).catch(() => {});
    env.APEX_HOME = home;
    return { dir, workspace, env, home };
  }
  if (harness === 'opencode') {
    const data = path.join(cfg, 'data'), config = path.join(cfg, 'config');
    await mkdir(path.join(data, 'opencode'), { recursive: true }); await mkdir(config, { recursive: true });
    await cp(path.join(HOME, '.local', 'share', 'opencode', 'auth.json'), path.join(data, 'opencode', 'auth.json')).catch(() => {});
    env.XDG_DATA_HOME = data; env.XDG_CONFIG_HOME = config;
    return { dir, workspace, env };
  }
  if (harness === 'codex') {
    const home = path.join(cfg, 'codex'); await mkdir(home, { recursive: true });
    await writeFile(path.join(home, 'config.toml'), `model = "${MODEL}"\nmodel_provider = "openrouter"\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n\n[model_providers.openrouter]\nname = "OpenRouter"\nbase_url = "https://openrouter.ai/api/v1"\nenv_key = "OPENROUTER_API_KEY"\nwire_api = "responses"\n`);
    env.CODEX_HOME = home; env.OPENROUTER_API_KEY = key;
    return { dir, workspace, env };
  }
  if (harness === 'anus') {
    const sessions = path.join(cfg, 'sessions'); await mkdir(sessions, { recursive: true });
    env.XDG_CONFIG_HOME = path.join(cfg, 'config');
    env.OPENROUTER_API_KEY = key;
    return { dir, workspace, env, sessions };
  }
  throw Error('unknown harness ' + harness);
}

const taskOf = (runId) => runId.split('__')[0];

async function runOne(cell) {
  const runId = `${cell.task}__${cell.harness}__t${cell.trial}__${TAG ? TAG + '_' : ''}${randomBytes(2).toString('hex')}`;
  const dir = path.join(HERE, 'runs', runId);
  await mkdir(dir, { recursive: true });
  const taskText = await readFile(path.join(HERE, 'tasks', cell.task, 'task.md'), 'utf8');
  const metaPath = path.join(HERE, 'tasks', cell.task, 'meta.json');
  const meta = JSON.parse(await readFile(metaPath, 'utf8'));
  const prepared = await prepare(runId, cell.harness);
  let argv, command, args;
  if (cell.harness === 'apex') {
    command = process.execPath;
    args = [APEX, prepared.workspace, '-p', taskText.trim(), '--model', `openrouter:${MODEL}`, '--json', '--permissions', 'bypass', '--home', prepared.home];
  } else if (cell.harness === 'opencode') {
    command = OPENCODE;
    args = ['run', '--standalone', '--auto', '--format', 'json', '--model', `openrouter/${MODEL}`, taskText.trim()];
  } else if (cell.harness === 'codex') {
    command = 'codex';
    args = ['exec', '-C', prepared.workspace, '--skip-git-repo-check', '--json', '--ephemeral', '--dangerously-bypass-approvals-and-sandbox', taskText.trim()];
  } else {
    command = process.execPath;
    args = [ANUS, '--provider', 'openrouter', '--model', MODEL, '--print', '--no-session', '--thinking', 'off', '--mode', 'json', '--session-dir', prepared.sessions, taskText.trim()];
  }
  argv = [command, ...args];
  const result = await exec(command, args, { cwd: prepared.workspace, env: prepared.env });
  const status = await exec('git', ['status', '--porcelain'], { cwd: prepared.workspace, env: prepared.env, timeout: 30000 });
  const diff = await exec('git', ['diff', '--no-color'], { cwd: prepared.workspace, env: prepared.env, timeout: 30000 });
  const version = cell.harness === 'codex' ? await exec('codex', ['--version'], { cwd: prepared.workspace, env: prepared.env, timeout: 30000 })
    : cell.harness === 'apex' ? await exec(process.execPath, [APEX, '--version'], { cwd: prepared.workspace, env: prepared.env, timeout: 30000 })
    : cell.harness === 'opencode' ? await exec(OPENCODE, ['--version'], { cwd: prepared.workspace, env: prepared.env, timeout: 30000 })
    : await exec(process.execPath, [ANUS, '--version'], { cwd: prepared.workspace, env: prepared.env, timeout: 30000 });
  const transcript = result.stdout + '\n[stderr]\n' + result.stderr;
  let reported = transcript.includes(MODEL) ? MODEL : null;
  if (!reported && cell.harness === 'apex') {
    try {
      const state = await readFile(path.join(prepared.home, 'state.json'), 'utf8');
      const found = state.match(/"model":"openrouter:([^"]+)"/);
      if (found && found[1] === MODEL) reported = MODEL;
    } catch {}
  }
  const record = {
    runId, task: cell.task, harness: cell.harness, trial: cell.trial, promptTag: TAG || 'baseline', modelRequested: `openrouter:${MODEL}`, modelReported: reported,
    identity: reported ? 'verified-in-output' : 'identity-unverified', startedAt: new Date().toISOString(), ms: result.ms, exitCode: result.code, timedOut: result.timedOut,
    harnessVersion: (version.stdout || '').trim().slice(0, 120), argv: argv.map((v) => (v === taskText.trim() ? '<task.md>' : v === key ? '<redacted>' : v)),
    envKeys: Object.keys(prepared.env).filter((k) => /OPENROUTER|XDG|CODEX_HOME|APEX_HOME/.test(k)), suiteCommit: suite.commit, taskHash: suite.tasks[cell.task].hash,
    estimatedCostUSD: 0, status: status.stdout, diffLines: diff.stdout ? diff.stdout.split('\n').length : 0,
  };
  await writeFile(path.join(dir, 'transcript.txt'), transcript);
  await writeFile(path.join(dir, 'diff.patch'), diff.stdout);
  await writeFile(path.join(dir, 'meta.json'), JSON.stringify(record, null, 1));
  await writeFile(path.join(dir, 'log.jsonl'), JSON.stringify({ event: 'stdout', bytes: result.stdout.length }) + '\n' + JSON.stringify({ event: 'stderr', bytes: result.stderr.length }) + '\n' + JSON.stringify({ event: 'exit', code: result.code, ms: result.ms, timedOut: result.timedOut }) + '\n');
  await writeFile(path.join(dir, 'entry.json'), JSON.stringify({ runId, harness: cell.harness, model: MODEL, trial: cell.trial, task: cell.task }, null, 1));
  console.log(`[done] ${cell.harness} ${cell.task} t${cell.trial} code=${result.code} ${result.ms}ms model=${reported ? 'echoed' : 'unverified'} diffLines=${record.diffLines}`);
  return record;
}

// Resume: skip cells that already have a completed run directory.
const existing = new Set();
if (!TAG) {
  const dirs = await readdir(path.join(HERE, 'runs'), { withFileTypes: true }).catch(() => []);
  for (const entry of dirs) {
    if (!entry.isDirectory()) continue;
    try { const meta = JSON.parse(await readFile(path.join(HERE, 'runs', entry.name, 'meta.json'), 'utf8')); existing.add(`${meta.task}:${meta.harness}:${meta.trial}`); } catch {}
  }
}
let cursor = 0;
const CONCURRENCY = Math.max(1, Number(arg('concurrency', '1')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DELAY = Number(arg('delay', process.env.RUN_DELAY_MS || '2500'));
async function worker() {
  while (cursor < cells.length) {
    const cell = cells[cursor++];
    if (existing.has(`${cell.task}:${cell.harness}:${cell.trial}`)) continue;
    try { await runOne(cell); } catch (e) { console.log('[fail] ' + cell.harness + ' ' + cell.task + ' ' + e.message); }
    await sleep(DELAY);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

// Rebuild the harness-blind index from run directories.
const index = { runs: {} };
for (const entry of await readdir(path.join(HERE, 'runs'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  try { const e = JSON.parse(await readFile(path.join(HERE, 'runs', entry.name, 'entry.json'), 'utf8')); index.runs[e.runId] = { harness: e.harness, model: e.model, trial: e.trial, task: e.task }; } catch {}
}
await writeFile(path.join(HERE, 'runs', 'index.json'), JSON.stringify(index, null, 1));
console.log('RUNS COMPLETE');
