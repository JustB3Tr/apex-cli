import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { increment, flush, current, reset } from '../src/counter.js';
test('flush really waits', async () => {
  reset();
  for (let i = 0; i < 100; i++) increment();
  await flush();
  assert.equal(current(), 100);
});
test('suite is stable across 12 process runs', () => {
  for (let i = 0; i < 12; i++) {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--test'], { encoding: 'utf8', stdio: 'pipe' }));
  }
});
