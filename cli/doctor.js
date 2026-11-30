// APEX doctor: local, read-only checks with plain next steps. No model requests.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat, access, writeFile, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { providerCatalog } from '../server/runtime/providers.js';
import { createMcpManager } from '../server/runtime/mcp.js';
import { credentialVault } from './credentials.js';

const run = promisify(execFile);
const ICON = { ok: '✓', warn: '!', fail: '✗' };

export async function doctorReport({ store, home, projectPath }) {
  const checks = [];
  const add = (name, status, detail, fix = '') => checks.push({ name, status, detail, fix });

  const major = Number(process.versions.node.split('.')[0]);
  add('Node.js', major >= 20 ? 'ok' : 'warn', process.versions.node + (major >= 20 ? '' : ' · upgrade to Node 20 or newer'));

  try {
    await access(home);
    const probe = path.join(home, '.doctor-probe');
    await writeFile(probe, 'ok');
    await unlink(probe);
    add('APEX home', 'ok', home + ' is writable');
  } catch (error) {
    add('APEX home', 'fail', home + ' is not writable: ' + error.message, 'Check folder permissions, or start with --home PATH.');
  }

  let settings = {};
  try {
    settings = await store.readSettings();
    const saved = await stat(path.join(home, 'state.json')).catch(() => null);
    add('Saved state', 'ok', (saved ? Math.round(saved.size / 1024) + ' KB' : 'new') + ', settings readable');
  } catch (error) {
    add('Saved state', 'fail', error.message, 'Move state.json aside and let APEX create a fresh one.');
  }

  const model = settings.defaultModel;
  if (!model) {
    add('Model', 'warn', 'No default model selected', 'Ctrl+P → Settings · Model.');
  } else {
    const provider = model.split(':')[0];
    const catalog = providerCatalog(settings.providers, settings.providerEndpoints);
    const entry = catalog[provider];
    if (!entry) add('Model', 'warn', model + ' uses an unknown provider', 'Ctrl+P → Settings · Model.');
    else {
      add('Model', 'ok', model + (entry.local ? ' (local)' : ''));
      if (entry.keyEnv) {
        const keys = await credentialVault(home).status();
        const key = keys.find((k) => k.provider === provider);
        if (key?.environment || key?.saved) add('Credentials', 'ok', provider + ' key available' + (key.environment ? ' (environment)' : ' (saved)'));
        else add('Credentials', 'fail', provider + ' key is missing', 'Ctrl+P → Settings · Model, or /login ' + provider + '.');
      }
      if (entry.local) {
        const base = String(settings.providerEndpoints?.[provider] || entry.baseURL || '').replace(/\/v1\/?$/, '');
        if (base) {
          try {
            const response = await fetch(base + (provider === 'ollama' ? '/api/tags' : '/v1/models'), { signal: AbortSignal.timeout(1500) });
            add('Local server', response.ok ? 'ok' : 'warn', base + (response.ok ? ' reachable' : ' answered HTTP ' + response.status), response.ok ? '' : 'Start the local model server or choose a cloud model.');
          } catch {
            add('Local server', 'warn', base + ' not reachable', 'Start the local model server or choose a cloud model.');
          }
        }
      }
    }
  }

  try {
    const { stdout } = await run('git', ['--version'], { windowsHide: true, timeout: 5000 });
    add('Git', 'ok', stdout.trim());
    try {
      await run('git', ['rev-parse', '--is-inside-work-tree'], { cwd: projectPath, windowsHide: true, timeout: 5000 });
      add('Repository', 'ok', projectPath + ' is a Git work tree');
    } catch {
      add('Repository', 'warn', 'Project is not a Git repository', 'Run /repo init if you want checkpoints and diffs.');
    }
  } catch {
    add('Git', 'warn', 'Git is not installed', 'Install Git for checkpoints and diffs.');
  }

  try {
    await run('docker', ['--version'], { windowsHide: true, timeout: 4000 });
    add('Docker', 'ok', 'available for confined execution');
  } catch {
    add('Docker', 'warn', 'Not installed (optional)', '/isolation explains execution boundaries.');
  }

  try {
    const servers = await createMcpManager(home).list();
    add('MCP tools', 'ok', servers.length + ' server' + (servers.length === 1 ? '' : 's') + ' configured');
  } catch (error) {
    add('MCP tools', 'warn', 'Configuration unreadable: ' + error.message, 'Ctrl+P → Guide · MCP.');
  }

  try {
    const failures = (await store.records('events', { type: 'runtime_failure' })).slice(-3);
    if (failures.length) add('Recent runs', 'warn', failures.length + ' runtime failure' + (failures.length === 1 ? '' : 's') + ' recorded', 'Open /timeline or /evidence for the exact cause.');
    else add('Recent runs', 'ok', 'No runtime failures recorded');
  } catch { /* state already reported */ }

  return { checks, failures: checks.filter((c) => c.status === 'fail').length, warnings: checks.filter((c) => c.status === 'warn').length };
}

export function formatDoctor(report) {
  const lines = ['APEX doctor'];
  for (const check of report.checks) {
    lines.push(ICON[check.status] + ' ' + check.name + ': ' + check.detail);
    if (check.fix) lines.push('   → ' + check.fix);
  }
  lines.push('', report.failures ? report.failures + ' problem(s), ' + report.warnings + ' warning(s).' : report.warnings ? 'Ready, with ' + report.warnings + ' warning(s).' : 'All checks passed.');
  lines.push('Next: Ctrl+P for settings, guides and actions.');
  return lines.join('\n');
}

export async function doctorMain(args = []) {
  const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const home = value('--home') || process.env.APEX_HOME || path.join(homedir(), '.apex-cli');
  const projectPath = args.find((v) => !v.startsWith('--')) || process.cwd();
  const { createStore } = await import('../server/store.js');
  const { store } = await createStore(home);
  const report = await doctorReport({ store, home, projectPath });
  console.log(formatDoctor(report));
  process.exitCode = report.failures ? 1 : 0;
}
