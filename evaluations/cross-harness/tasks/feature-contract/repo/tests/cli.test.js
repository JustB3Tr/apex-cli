import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
test('sums numbers', () => {
  const out = execFileSync(process.execPath, ['src/cli.js', '1', '2', '3'], { encoding: 'utf8' });
  assert.equal(out.trim(), '6');
});
