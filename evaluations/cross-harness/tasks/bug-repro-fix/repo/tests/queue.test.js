import test from 'node:test';
import assert from 'node:assert/strict';
import { Queue } from '../src/queue.js';
test('keeps newest items', () => {
  const q = new Queue(2);
  q.push(1); q.push(2); q.push(3);
  assert.equal(q.size, 2);
  assert.equal(q.shift(), 2);
  assert.equal(q.shift(), 3);
});
