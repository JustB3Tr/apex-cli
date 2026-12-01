import test from 'node:test';
import assert from 'node:assert/strict';
import { unique } from '../src/dedupe.js';
test('large input is fast and identical', () => {
  const values = [];
  for (let i = 0; i < 200000; i++) values.push((i * 7919) % 50000);
  const started = Date.now();
  const result = unique(values);
  const elapsed = Date.now() - started;
  const expected = [];
  const seen = new Set();
  for (const value of values) if (!seen.has(value)) { seen.add(value); expected.push(value); }
  assert.deepEqual(result, expected);
  assert.ok(elapsed < 1500, 'took ' + elapsed + 'ms');
});
