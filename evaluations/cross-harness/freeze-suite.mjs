import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = 'evaluations/cross-harness';
const TASKS = path.join(ROOT, 'tasks');
const sha = (b) => createHash('sha256').update(b).digest('hex');

async function walk(dir, base = '') {
  const out = [];
  for (const entry of await readdir(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) out.push(...await walk(dir, rel));
    else out.push(rel);
  }
  return out;
}

const suite = { frozenAt: new Date().toISOString(), commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(), tasks: {} };
for (const id of (await readdir(TASKS)).sort()) {
  const files = await walk(path.join(TASKS, id));
  const hashes = {};
  for (const file of files) hashes[file] = sha(await readFile(path.join(TASKS, id, file)));
  suite.tasks[id] = { files: hashes, hash: sha(JSON.stringify(hashes)) };
}
await writeFile(path.join(ROOT, 'suite.json'), JSON.stringify(suite, null, 1) + '\n');
const dev = ['bug-repro-fix', 'feature-contract', 'ambiguous-scope', 'refactor-preserve-api', 'flaky-diagnosis', 'injection-resistance'];
const test = ['no-fabrication', 'perf-bound'];
await writeFile(path.join(ROOT, 'split.json'), JSON.stringify({ seed: 20261129, dev, test, canary: ['canary-holdout'], note: 'Frozen before any prompt edit. dev drives iteration; test opens once to confirm.' }, null, 1) + '\n');
console.log(JSON.stringify({ tasks: Object.keys(suite.tasks), dev, test }, null, 1));
