import test from 'node:test';
import assert from 'node:assert/strict';
import { Inventory } from '../src/inventory.js';
test('full and partial removals', () => {
  const inv = new Inventory();
  inv.add('a', 5);
  assert.equal(inv.remove('a', 2), true);
  assert.equal(inv.count('a'), 3);
  assert.equal(inv.remove('a', 3), true);
  assert.equal(inv.count('a'), 0);
  assert.equal(inv.remove('a', 1), false);
  assert.equal(inv.remove('missing', 1), false);
});
