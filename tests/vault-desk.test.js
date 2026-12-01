import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {localVault} from '../server/vault.js';
import {systemPrompt} from '../server/runtime/prompt.js';
import {createStore} from '../server/state-store.js';
import {createRuntime} from '../server/runtime/index.js';
import {vaultCommands} from '../cli/vault-commands.js';
import {previewVaultExport, exportVaultBundle, previewVaultImport, importVaultBundle} from '../server/vault-transfer.js';

const scratch = async fn => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'apex-vault-desk-'));
  try { return await fn(root); }
  finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
};

test('vault summary and delete stay inside the vault and refresh the index', () => scratch(async root => {
  const vault = localVault(path.join(root, 'vault'));
  await vault.init();
  const shared = await vault.note({ title: 'Shared decision', content: 'Use bounded context.', kind: 'decision' });
  const priv = await vault.note({ title: 'Private note', content: 'Local only.', visibility: 'private' });
  const summary = await vault.summary();
  assert.equal(summary.notes, 2);
  assert.equal(summary.private, 1);
  assert.equal(summary.shared, 1);
  assert.ok(summary.recent.includes(shared.file));
  assert.ok(summary.recent.includes(priv.file));

  const removed = await vault.remove(priv.file);
  assert.equal(removed.removed, true);
  const after = await vault.summary();
  assert.equal(after.notes, 1);
  assert.equal(after.private, 0);
  assert.equal((await vault.search('only')).filter(note => note.file === priv.file).length, 0);

  await assert.rejects(() => vault.remove('../outside.md'), /vault note/);
  await assert.rejects(() => vault.remove('Outbox/draft.md'), /vault note/);
}));

test('system prompt names the project vault and asks for durable notes', () => {
  const prompt = systemPrompt({
    project: { name: 'Fixture', path: 'C:/fixture' },
    memory: [],
    mode: 'build',
    vault: { root: 'C:/fixture/APEX-Vault', notes: 3, private: 1, shared: 2, recent: ['Shared/abc.md'] }
  });
  assert.match(prompt, /Project vault \(durable memory\): 3 note\(s\)/);
  assert.match(prompt, /vault_note/);
  assert.match(prompt, /never permission/);
  assert.match(prompt, /Shared\/abc\.md/);
});

test('runtime advertises vault_note and injects the vault digest every turn', () => scratch(async root => {
  const { store } = await createStore(path.join(root, 'state'));
  const project = await store.createProject({ name: 'Vault project', path: path.join(root, 'project') });
  const vault = localVault(path.join(root, 'vault'));
  await vault.init();
  await vault.note({ title: 'Entry point', content: 'src/index.js starts the app.' });
  await store.updateProject(project.id, { vaultPath: vault.root });
  const session = await store.createSession({ projectId: project.id });
  let body = null;
  const runtime = createRuntime({
    store,
    getCredential: async () => 'fixture-not-real-key',
    models: [{ id: 'openai:fixture', inputPrice: 1e-7, outputPrice: 1e-7 }],
    fetch: async (url, init) => {
      body = JSON.parse(init.body);
      return Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    }
  });
  try {
    const result = await runtime.chat({ projectId: project.id, sessionId: session.id, model: 'openai:fixture', message: 'hello' });
    assert.equal(result.error, undefined);
    assert.equal(result.content, 'ok');
    assert.ok(body.tools.some(tool => tool.function.name === 'vault_note'));
    assert.match(body.messages[0].content, /Project vault \(durable memory\): 1 note\(s\)/);
  } finally {
    await runtime.close();
  }
}));

test('interactive vault desk writes, reports and deletes a note through dialogs', () => scratch(async root => {
  const { store } = await createStore(path.join(root, 'state'));
  const project = await store.createProject({ name: 'Desk project', path: path.join(root, 'project') });
  const vault = localVault(path.join(root, 'vault'));
  await vault.init();
  await store.updateProject(project.id, { vaultPath: vault.root });

  const printed = [];
  const prompts = [];
  const deskSteps = ['write', 'delete', 'status', 'close'];
  let noteFile = null;
  const ui = {
    async dialog(options) {
      prompts.push(options.title);
      if (options.title === 'Vault desk') return deskSteps.shift();
      if (options.title === 'Note title') return 'Desk note';
      if (options.title === 'Note content') return 'Written from the vault desk.';
      if (options.title === 'Visibility') return 'private';
      if (options.title === 'Delete which note?') {
        const found = await vault.search('Written from the vault desk.');
        noteFile = found.find(note => note.file !== 'Home.md')?.file ?? null;
        assert.ok(noteFile, 'the note written through the desk must be listed for deletion');
        return noteFile;
      }
      if (options.title === 'Delete this note?') return true;
      throw Error('Unexpected vault desk dialog: ' + options.title);
    },
    async vaultGraph() { return null; }
  };
  const command = vaultCommands({ ui, store, project: () => project, mode: () => 'build', print: value => printed.push(value) });
  assert.equal(await command.command('/vault', ''), true);
  assert.deepEqual(prompts.slice(0, 6), ['Vault desk', 'Note title', 'Note content', 'Visibility', 'Vault desk', 'Delete which note?']);
  const results = printed.map(value => { try { return JSON.parse(value); } catch { return null; } }).filter(Boolean);
  assert.ok(results.some(value => value.removed === true && value.file === noteFile));
  // The status line reports the resolved vault folder, which can differ from
  // the requested path when a temporary folder is reached by an 8.3 name.
  const vaultRoot = await realpath(vault.root);
  const roots = await Promise.all(results.map(value => value.root ? realpath(value.root).catch(() => value.root) : null));
  assert.ok(results.some((value, index) => value.summary && roots[index] === vaultRoot));
  const summary = await vault.summary();
  assert.equal(summary.notes, 0);
}));

test('vault bundle export and import round-trips notes without overwriting existing files', () => scratch(async root => {
  const { store } = await createStore(path.join(root, 'state'));
  const setup = async name => {
    const project = await store.createProject({ name, path: path.join(root, name) });
    await mkdir(project.path, { recursive: true });
    const vault = localVault(path.join(root, name + '-vault'));
    await vault.init();
    await store.updateProject(project.id, { vaultPath: vault.root });
    return { project, vault };
  };
  const source = await setup('source');
  await source.vault.note({ title: 'Export decision', content: 'Keep exports reviewed.', kind: 'decision' });
  const preview = await previewVaultExport(store, source.project.id, { scope: 'shared' });
  const file = path.join(source.project.path, 'bundle.json');
  const written = await exportVaultBundle(store, source.project.id, file, preview);
  assert.equal(written.encrypted, false);
  assert.ok(written.files >= 1);
  await assert.rejects(() => exportVaultBundle(store, source.project.id, file, preview), /already exists/);

  const target = await setup('target');
  const importPreview = await previewVaultImport(store, target.project.id, file);
  const imported = await importVaultBundle(store, target.project.id, importPreview);
  assert.equal(imported.overwritten, 0);
  const found = await target.vault.search('Keep exports reviewed.');
  assert.ok(found.some(note => note.file.startsWith('Decisions/')));
}));
