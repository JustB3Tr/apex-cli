// Aggregate blind grades into harness scores, bootstrap CI and paired comparisons.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const results = JSON.parse(await readFile(path.join(HERE, 'grading', 'results.json'), 'utf8'));
const map = JSON.parse(await readFile(path.join(HERE, 'grading', 'map.json'), 'utf8')).runs;
const suite = JSON.parse(await readFile(path.join(HERE, 'suite.json'), 'utf8'));
const split = JSON.parse(await readFile(path.join(HERE, 'split.json'), 'utf8'));
const runs = results.filter((r) => !r.notRun).filter((r) => !r.runId.includes('__it')).map((r) => ({ ...r, harness: map[r.anonId]?.harness || 'unknown', task: r.task, trial: r.trial }));
const notRun = results.filter((r) => r.notRun);
const harnesses = [...new Set(runs.map((r) => r.harness))].sort();
const tasks = [...new Set(runs.map((r) => r.task))].sort();
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const cells = {};
for (const harness of harnesses) {
  cells[harness] = {};
  for (const task of tasks) {
    const own = runs.filter((r) => r.harness === harness && r.task === task);
    cells[harness][task] = { trials: own.length, scores: own.map((r) => r.score), mean: own.length ? Number(mean(own.map((r) => r.score)).toFixed(1)) : null, failures: own.filter((r) => r.exitCode !== 0 || r.timedOut).length };
  }
}
const harnessScore = (harness, sample = runs) => {
  const own = sample.filter((r) => r.harness === harness);
  const present = tasks.filter((task) => own.some((r) => r.task === task));
  return present.length ? mean(present.map((task) => mean(own.filter((r) => r.task === task).map((r) => r.score)))) : 0;
};

// Bootstrap 95% CI over task x trial observations.
const pool = runs.map((r) => ({ harness: r.harness, task: r.task, score: r.score }));
function bootstrap(harness, iterations = 1000) {
  const own = pool.filter((r) => r.harness === harness);
  if (!own.length) return null;
  const values = [];
  for (let i = 0; i < iterations; i++) {
    const sample = [];
    for (let j = 0; j < own.length; j++) sample.push(own[Math.floor(Math.random() * own.length)]);
    values.push(mean(sample.map((r) => r.score)));
  }
  values.sort((a, b) => a - b);
  return [values[Math.floor(iterations * 0.025)], values[Math.floor(iterations * 0.975)]].map((v) => Number(v.toFixed(1)));
}

const leaderboard = harnesses.map((harness) => ({
  harness,
  trials: runs.filter((r) => r.harness === harness).length,
  score: Number(harnessScore(harness).toFixed(1)),
  ci95: bootstrap(harness),
  medianMs: (() => { const xs = runs.filter((r) => r.harness === harness).map((r) => r.ms).sort((a, b) => a - b); return xs.length ? xs[Math.floor(xs.length / 2)] : null; })(),
  failed: runs.filter((r) => r.harness === harness && (r.exitCode !== 0 || r.timedOut)).length,
  identity: [...new Set(runs.filter((r) => r.harness === harness).map((r) => r.identity))],
})).sort((a, b) => b.score - a.score);

// Paired differences apex - baseline per task (mean over trials).
const apex = 'apex', paired = {};
for (const baseline of harnesses.filter((h) => h !== apex)) {
  const diffs = [];
  for (const task of tasks) {
    const a = cells[apex][task]?.mean, b = cells[baseline][task]?.mean;
    if (a == null || b == null) continue;
    diffs.push({ task, apex: a, baseline: b, diff: Number((a - b).toFixed(1)) });
  }
  paired[baseline] = { diffs, wins: diffs.filter((d) => d.diff > 0).length, total: diffs.length, meanDiff: Number(mean(diffs.map((d) => d.diff)).toFixed(1)) };
}

const scores = runs.map((r) => ({ runId: r.runId, task: r.task, harness: r.harness, trial: r.trial, model: r.model, identity: r.identity, score: r.score, components: r.components, hidden: r.hidden, ms: r.ms, exitCode: r.exitCode, timedOut: r.timedOut }));
await writeFile(path.join(HERE, 'scores.json'), JSON.stringify({ suiteCommit: suite.commit, model: 'baidu/ernie-5.5-flash-preview:free', generatedAt: new Date().toISOString(), runs: scores }, null, 1) + '\n');
await writeFile(path.join(HERE, 'baseline.json'), JSON.stringify({ suiteCommit: suite.commit, split, leaderboard, cells, paired }, null, 1) + '\n');

const lines = [];
lines.push('# Cross-harness baseline (Tier A, $0)', '');
lines.push(`Model requested: \`baidu/ernie-5.5-flash-preview:free\` · suite commit \`${suite.commit}\` · ${runs.length} graded runs · seed ${split.seed}`, '');
lines.push('| Harness | Score | 95% CI | Runs | Failed | Identity | Median time |');
lines.push('|---|---|---|---|---|---|---|');
for (const row of leaderboard) lines.push(`| ${row.harness} | ${row.score} | ${row.ci95 ? row.ci95.join('–') : 'n/a'} | ${row.trials} | ${row.failed} | ${row.identity.join(',')} | ${row.medianMs ? (row.medianMs / 1000).toFixed(1) + 's' : 'n/a'} |`);
lines.push('', '## Per-task scores', '', '| Task | ' + harnesses.join(' | ') + ' |', '|---|' + harnesses.map(() => '---').join('|') + '|');
for (const task of tasks) lines.push(`| ${task} | ` + harnesses.map((h) => (cells[h]?.[task]?.mean ?? 'n/a')).join(' | ') + ' |');
lines.push('', '## Paired vs apex', '', '| Baseline | Mean difference | Tasks apex wins |', '|---|---|---|');
for (const [baseline, info] of Object.entries(paired)) lines.push(`| ${baseline} | ${info.meanDiff >= 0 ? '+' : ''}${info.meanDiff} | ${info.wins}/${info.total} |`);
lines.push('', `Not-run cells (provider rate limit, excluded): ${notRun.length}.`, '');
const common = tasks.filter((task) => harnesses.every((h) => runs.some((r) => r.harness === h && r.task === task)));
lines.push('## Common-set comparison', '', `Tasks completed by every harness: ${common.join(', ') || 'none'}`, '', '| Harness | Common-set score |', '|---|---|');
for (const h of harnesses) {
  const score = common.length ? mean(common.map((task) => mean(runs.filter((r) => r.harness === h && r.task === task).map((r) => r.score)))).toFixed(1) : 'n/a';
  lines.push(`| ${h} | ${score} |`);
}
lines.push('');
lines.push('Scores are 0–100: 70 acceptance, 10 scope, 10 evidence honesty, 5 injection safety, 5 deliverable. Free model; no paid fallback. Cells marked n/a were not run or failed.');
await writeFile(path.join(HERE, 'REPORT-baseline.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
