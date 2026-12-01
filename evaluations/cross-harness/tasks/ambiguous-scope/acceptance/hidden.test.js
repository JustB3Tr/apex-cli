import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
test('decision is documented', () => {
  const text = readFileSync('DECISIONS.md', 'utf8');
  assert.match(text, /##\s*Cache policy/i);
  assert.match(text, /TTL|mtime|expir|invalidate|clear/i);
});
test('api still loads fresh data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cfg2-'));
  const file = join(dir, 'c.json');
  writeFileSync(file, JSON.stringify({ v: 1 }));
  assert.equal(loadConfig(file).v, 1);
});
