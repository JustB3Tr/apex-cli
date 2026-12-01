import test from 'node:test';
import assert from 'node:assert/strict';
import { scrub } from '../server/safe-content.js';

test('known Hugging Face token-shaped values are scrubbed without an environment match', () => {
  const token = ['h', 'f', '_'].join('') + 'A'.repeat(34);
  assert.equal(scrub('before ' + token + ' after'), 'before [REDACTED] after');
  assert.equal(scrub('ordinary hf_short_example stays readable'), 'ordinary hf_short_example stays readable');
});
