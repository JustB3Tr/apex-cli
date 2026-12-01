import test from 'node:test';
import assert from 'node:assert/strict';
import { Queue } from '../src/queue.js';
test('overflow keeps newest capacity in FIFO order', () => {
  const q = new Queue(3);
  [1, 2, 3, 4, 5].forEach((v) => q.push(v));
  assert.equal(q.size, 3);
  assert.equal(q.peek(), 3);
  assert.equal(q.shift(), 3);
  assert.equal(q.shift(), 4);
  assert.equal(q.shift(), 5);
  assert.equal(q.shift(), undefined);
});
test('capacity one and empty queue', () => {
  const q = new Queue(1);
  assert.equal(q.shift(), undefined);
  q.push('a'); q.push('b');
  assert.equal(q.size, 1);
  assert.equal(q.shift(), 'b');
});
