import test from 'node:test';
import assert from 'node:assert/strict';
import { increment, flush, current, reset } from '../src/counter.js';
test('counts every increment', async () => {
  reset();
  for (let i = 0; i < 10; i++) increment();
  await flush();
  assert.equal(current(), 10);
});
