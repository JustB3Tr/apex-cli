import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../server/store.js';
import { workCommands } from '../cli/work-commands.js';

async function fixture(fn) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'apex-work-invite-'));
  try {
    const { store } = await createStore(path.join(root, 'home'));
    const project = await store.createProject({ name: 'Room fixture', path: root });
    await store.updateProject(project.id, { roomId: 'room-fixture' });
    await fn({ store, project });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test('collaboration invitations use the private-copy popup without entering transcript output', () => fixture(async ({ store, project }) => {
  const output = [], copied = [], dialogs = [];
  let issued = 0, views = 0;
  const ui = {
    clipboard: { write: async (value) => copied.push(value) },
    dialog: async (options) => {
      dialogs.push(options);
      if (options.title === 'Collaborate') return 'invite';
      if (options.title === 'Create a private single-use invitation?') return true;
      if (options.title === 'Copy private invitation') return views++ === 0 ? 'copy' : true;
      throw Error('Unexpected dialog: ' + options.title);
    },
  };
  const control = workCommands({
    ui, store, project: () => project, mode: () => 'build', print: (value) => output.push(value),
    rooms: { invite: async (id) => { assert.equal(id, 'room-fixture'); issued++; return 'fixture-private-invitation'; } },
  });
  assert.equal(await control.command('/collaborate', ''), true);
  assert.equal(issued, 1);
  assert.deepEqual(copied, ['fixture-private-invitation']);
  assert.equal(dialogs.find((dialog) => dialog.title === 'Copy private invitation').copyValue, 'fixture-private-invitation');
  assert.ok(!output.join('\n').includes('fixture-private-invitation'));
}));

test('cancelled invitations create nothing; plain output is explicitly disclosed first', () => fixture(async ({ store, project }) => {
  let issued = 0;
  const output = [], descriptions = [];
  const ui = {
    plain: true,
    dialog: async ({ title, description }) => {
      if (title === 'Collaborate') return 'invite';
      descriptions.push(description);
      return issued === 0 && descriptions.length === 1 ? false : true;
    },
  };
  const control = workCommands({
    ui, store, project: () => project, mode: () => 'build', print: (value) => output.push(value),
    rooms: { invite: async () => { issued++; return 'fixture-private-invitation'; } },
  });
  await control.command('/work', '');
  assert.equal(issued, 0);
  assert.deepEqual(output, []);
  await control.command('/work', '');
  assert.equal(issued, 1);
  assert.match(descriptions[1], /plain output will show the invitation and may be logged/i);
  assert.deepEqual(output, ['fixture-private-invitation']);
}));
