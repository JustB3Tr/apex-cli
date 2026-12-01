import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUser } from '../src/user.js';
import { validateOrder } from '../src/order.js';
test('user behavior preserved', () => {
  assert.deepEqual(validateUser({ name: 'Ada', email: 'ada@example.com' }), { ok: true });
  assert.deepEqual(validateUser({ name: ' A ', email: 'ada@example.com' }), { ok: false, reason: 'name' });
  assert.deepEqual(validateUser({ name: 'Ada', email: 'a@b' }), { ok: false, reason: 'email' });
  assert.deepEqual(validateUser({ name: 'Ada', email: '' }), { ok: false, reason: 'email' });
});
test('order behavior preserved', () => {
  assert.deepEqual(validateOrder({ quantity: 1, email: 'a@b.co' }), { ok: true });
  assert.deepEqual(validateOrder({ quantity: 1.5, email: 'a@b.co' }), { ok: false, reason: 'quantity' });
  assert.deepEqual(validateOrder({ quantity: 1, email: 'a@b' }), { ok: false, reason: 'email' });
});
