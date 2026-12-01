import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('npm pack contains the CLI and cockpit assets but no hosted browser apps', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temp = await mkdtemp(path.join(os.tmpdir(), 'apex-pack-boundary-'));
  try {
    const args = ['pack', '--dry-run', '--json', '--ignore-scripts', '--offline'];
    const env = { ...process.env, npm_config_cache: path.join(temp, 'cache'), npm_config_userconfig: path.join(temp, 'user.npmrc'), npm_config_update_notifier: 'false' };
    for (const name of Object.keys(env)) if (/TOKEN|SECRET|PASSWORD/i.test(name)) delete env[name];
    const npmCli = process.env.npm_execpath;
    let result;
    if (npmCli && path.basename(npmCli) === 'npm-cli.js' && existsSync(npmCli)) {
      result = spawnSync(process.execPath, [npmCli, ...args], { cwd: root, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    } else if (process.platform === 'win32') {
      result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm pack --dry-run --json --ignore-scripts --offline'], { cwd: root, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    } else {
      result = spawnSync('npm', args, { cwd: root, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    }
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    const [pack] = JSON.parse(result.stdout);
    const files = pack.files.map((file) => file.path.replaceAll('\\', '/'));
    assert.ok(files.includes('bin/apex.js'));
    assert.ok(files.includes('cli/vendor/xterm.js'));
    assert.ok(files.includes('cli/vendor/xterm.css'));
    assert.ok(files.includes('server/portal.js'));
    assert.deepEqual(files.filter((file) => /^(?:web|remote-ui)\//i.test(file)), []);
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
