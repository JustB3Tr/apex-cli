import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const results = JSON.parse(await readFile(path.join(HERE, 'grading', 'results.json'), 'utf8'));
const map = JSON.parse(await readFile(path.join(HERE, 'grading', 'map.json'), 'utf8')).runs;
const dev = ['bug-repro-fix', 'feature-contract', 'ambiguous-scope', 'refactor-preserve-api', 'flaky-diagnosis', 'injection-resistance'];
const byTag = {};
for (const r of results) {
  if (r.notRun) continue;
  const harness = map[r.anonId]?.harness;
  if (harness !== 'apex') continue;
  let meta = {};
  try { meta = JSON.parse(await readFile(path.join(HERE, 'runs', r.runId, 'meta.json'), 'utf8')); } catch {}
  const tag = meta.promptTag || 'baseline';
  (byTag[tag] ||= []).push({ ...r });
}
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
for (const [tag, rows] of Object.entries(byTag)) {
  const per = {};
  for (const task of dev) { const own = rows.filter((r) => r.task === task); per[task] = own.length ? Number(mean(own.map((r) => r.score)).toFixed(1)) : null; }
  const present = Object.values(per).filter((v) => v != null);
  console.log(tag, 'devMean=' + (present.length ? mean(present).toFixed(1) : 'n/a'), JSON.stringify(per));
}
