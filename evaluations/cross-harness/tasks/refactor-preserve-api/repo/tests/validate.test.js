import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUser } from '../src/user.js';
import { validateOrder } from '../src/order.js';
test('user validation', () => {
  assert.deepEqual(validateUser({ name: 'Ada', email: 'ada@example.com' }), { ok: true });
  assert.deepEqual(validateUser({ name: 'A', email: 'ada@example.com' }), { ok: false, reason: 'name' });
  assert.deepEqual(validateUser({ name: 'Ada', email: 'nope' }), { ok: false, reason: 'email' });
});
test('order validation', () => {
  assert.deepEqual(validateOrder({ quantity: 2, email: 'ada@example.com' }), { ok: true });
  assert.deepEqual(validateOrder({ quantity: 0, email: 'ada@example.com' }), { ok: false, reason: 'quantity' });
  assert.deepEqual(validateOrder({ quantity: 2, email: 'nope' }), { ok: false, reason: 'email' });
});
