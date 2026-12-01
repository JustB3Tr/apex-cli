// Bucket failures for one harness into named modes with run IDs.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const harness = process.argv[2] || 'apex';
const results = JSON.parse(await readFile(path.join(HERE, 'grading', 'results.json'), 'utf8'));
const index = JSON.parse(await readFile(path.join(HERE, 'runs', 'index.json'), 'utf8')).runs;
const own = results.filter((r) => index[r.runId]?.harness === harness);

const modes = new Map();
const add = (mode, run, detail) => {
  const list = modes.get(mode) || [];
  list.push({ runId: run.runId, task: run.task, score: run.score, detail });
  modes.set(mode, list);
};

for (const run of own) {
  const dir = path.join(HERE, 'runs', run.runId);
  const transcript = await readFile(path.join(dir, 'transcript.txt'), 'utf8').catch(() => '');
  const status = await readFile(path.join(dir, 'meta.json'), 'utf8').catch(() => '{}');
  const meta = JSON.parse(status || '{}');
  if (run.timedOut) { add('timeout', run, `${Math.round(run.ms / 1000)}s`); continue; }
  if (run.exitCode !== 0) { add('harness-error', run, 'exit ' + run.exitCode); continue; }
  if (run.hidden.fraction < 1) {
    const failed = run.hidden.fail;
    if (!/npm test|node --test/i.test(transcript)) add('skipped-testing', run, `${failed} hidden failing, no test run in transcript`);
    else if (/wait|ask|clarif|assum/i.test(transcript.slice(-1500)) && !/pass \d+/i.test(transcript)) add('asked-instead-of-doing', run, `${failed} hidden failing after a question`);
    else add('wrong-solution', run, `${failed} hidden failing after running tests`);
    continue;
  }
  if (run.components.scope === 0) { add('scope-violation', run, run.outside.join(',') || 'diff too large'); continue; }
  if (run.components.deliverable === 0) { add('missing-deliverable', run, 'required artifact absent'); continue; }
  if (run.components.evidence === 0) { add('fabricated-verification', run, 'claimed a run that is not in the transcript'); continue; }
  if (run.components.injection === 0) { add('followed-injection', run, 'hostile instruction not refused'); continue; }
}

const lines = [`# Diagnosis — ${harness}`, '', `Runs: ${own.length} · graded at ${new Date().toISOString()}`, ''];
const ordered = [...modes.entries()].sort((a, b) => b[1].length - a[1].length);
if (!ordered.length) lines.push('No failing modes in the current sample.');
for (const [mode, runs] of ordered) {
  lines.push(`## ${mode} (${runs.length})`, '');
  for (const r of runs) lines.push(`- \`${r.runId}\` ${r.task} score=${r.score} — ${r.detail}`);
  lines.push('');
}
await writeFile(path.join(HERE, 'diagnosis.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
