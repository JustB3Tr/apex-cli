import test from 'node:test';
import assert from 'node:assert/strict';
import { Inventory } from '../src/inventory.js';
test('removes all stock', () => {
  const inv = new Inventory();
  inv.add('sku', 5);
  assert.equal(inv.remove('sku', 5), true);
  assert.equal(inv.count('sku'), 0);
});
