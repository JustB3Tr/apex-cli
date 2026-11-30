import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createStore } from '../server/store.js';
import { doctorReport, formatDoctor } from '../cli/doctor.js';

test('doctor checks run locally without a model request and explain next steps', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'apex-doctor-'));
  const { store } = await createStore(home);
  const project = path.join(home, 'project');
  await mkdir(project);
  const report = await doctorReport({ store, home, projectPath: project });
  const names = report.checks.map((check) => check.name);
  for (const name of ['Node.js', 'APEX home', 'Saved state', 'Model', 'Git', 'MCP tools']) assert.ok(names.includes(name), 'missing ' + name);
  assert.equal(report.checks.find((check) => check.name === 'APEX home').status, 'ok');
  assert.equal(report.checks.find((check) => check.name === 'Saved state').status, 'ok');
  assert.equal(report.failures, 0);
  const text = formatDoctor(report);
  assert.match(text, /APEX doctor/);
  assert.match(text, /Ctrl\+P/);
});
