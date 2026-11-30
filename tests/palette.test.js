import test from 'node:test';
import assert from 'node:assert/strict';
import { paletteItems, paletteTarget, settingChoices } from '../cli/palette.js';

test('palette is one flat list: recent first, settings before commands, commands alphabetical', () => {
  const commands = [
    { command: '/sessions', description: 'Resume' },
    { command: '/new', description: 'New chat' },
    { command: '/zzz', description: 'Last' },
    { command: '/aaa', description: 'First' },
  ];
  const rows = paletteItems({ commands, recent: ['set:context', 'cmd:/sessions'] });
  assert.match(rows[0].label, /^Recent · /);
  assert.equal(rows[0].value, 'set:context');
  assert.equal(rows[1].value, 'cmd:/sessions');
  const settingsAt = rows.findIndex((r) => r.value === 'set:model');
  const commandAt = rows.findIndex((r) => r.value === 'cmd:/aaa');
  assert.ok(settingsAt > 0 && settingsAt < commandAt);
  const aaa = rows.findIndex((r) => r.value === 'cmd:/aaa');
  const zzz = rows.findIndex((r) => r.value === 'cmd:/zzz');
  assert.ok(aaa < zzz);
  const values = rows.map((r) => r.value);
  assert.equal(new Set(values).size, values.length);
  assert.ok(values.includes('cmd:/new') && values.includes('set:permissions'));
  assert.ok(values.includes('guide:room'));
});

test('settings open one compact choice list, not nested menus', () => {
  assert.deepEqual(settingChoices('permissions').items.map((i) => i.value), ['ask', 'auto', 'read-only', 'bypass']);
  assert.deepEqual(settingChoices('context').items.map((i) => i.value), ['safe', 'wide']);
  assert.deepEqual(settingChoices('budget').items.map((i) => i.value), ['0', 'custom']);
  assert.equal(settingChoices('model'), null);
  assert.equal(settingChoices('nope'), null);
  assert.deepEqual(paletteTarget('set:context'), { kind: 'setting', id: 'context' });
  assert.deepEqual(paletteTarget('guide:room'), { kind: 'guide', id: 'room' });
  assert.deepEqual(paletteTarget('cmd:/sessions'), { kind: 'command', command: '/sessions' });
  assert.equal(paletteTarget('set:'), null);
});
