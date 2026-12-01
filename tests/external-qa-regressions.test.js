import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm, symlink, realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readModelResponse} from '../server/runtime/stream.js';
import {boundedJSON} from '../server/http-json.js';
import {createStore, sameProjectStorage} from '../server/state-store.js';
import {localVault} from '../server/vault.js';
import {filePatch, fileReadSnapshot} from '../server/runtime/files.js';

const run = promisify(execFile);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const openai = {protocol: 'openai-compatible'};
const anthropic = {protocol: 'anthropic'};
const google = {protocol: 'google'};

function sse(frames, {done = true} = {}) {
  const body = frames.map(frame => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`).join('') + (done ? 'data: [DONE]\n\n' : '');
  return new Response(body, {headers: {'content-type': 'text/event-stream'}});
}
function chat(delta, finish_reason = null, native_finish_reason = undefined) {
  return {choices: [{index: 0, delta, finish_reason, ...(native_finish_reason === undefined ? {} : {native_finish_reason})}]};
}
async function rejectCode(promise, code, pattern) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

test('OpenAI rejects invalid, empty and contradictory terminal reasons', async () => {
  await rejectCode(readModelResponse(sse([chat({}, 42)]), {provider: openai}), 'APEX_STREAM_INVALID', /invalid finish_reason/);
  await rejectCode(readModelResponse(sse([chat({}, '')]), {provider: openai}), 'APEX_STREAM_INVALID', /invalid finish_reason/);
  await rejectCode(readModelResponse(sse([chat({}, 'stop'), chat({}, 'tool_calls')]), {provider: openai}), 'APEX_STREAM_INVALID', /contradictory finish_reason/);
  await rejectCode(readModelResponse(sse([chat({}, 'stop', 7)]), {provider: openai}), 'APEX_STREAM_INVALID', /invalid native_finish_reason/);
});

test('OpenAI preserves absent, repeated and truncation terminal reasons', async () => {
  const nativeOnly = await readModelResponse(sse([chat({}, null, 'stop')]), {provider: openai});
  assert.equal(nativeOnly.choices[0].finish_reason, null);
  assert.equal(nativeOnly.choices[0].native_finish_reason, 'stop');
  const repeated = await readModelResponse(sse([chat({content: 'ok'}, 'stop'), chat({}, 'stop')]), {provider: openai});
  assert.equal(repeated.choices[0].finish_reason, 'stop');
  await rejectCode(readModelResponse(sse([chat({}, 'length'), chat({}, 'tool_calls')]), {provider: openai}), 'APEX_RESPONSE_TRUNCATED', /truncated/);
  await rejectCode(readModelResponse(sse([chat({}, 'stop'), chat({}, 'length')]), {provider: openai}), 'APEX_RESPONSE_TRUNCATED', /truncated/);
});

test('OpenAI rejects substantive content, reasoning, tools and refusal after a terminal reason', async () => {
  const empty = await readModelResponse(sse([chat({content: 'done'}, 'stop'), chat({content: ''})]), {provider: openai});
  assert.equal(empty.choices[0].message.content, 'done');
  await rejectCode(readModelResponse(sse([chat({}, 'stop'), chat({content: 'late'})]), {provider: openai}), 'APEX_STREAM_INVALID', /substantive content/);
  await rejectCode(readModelResponse(sse([chat({}, 'stop'), chat({refusal: 'late refusal'})]), {provider: openai}), 'APEX_STREAM_INVALID', /substantive content/);
  await rejectCode(readModelResponse(sse([chat({}, 'stop'), chat({reasoning: 'late thought'})]), {provider: openai}), 'APEX_STREAM_INVALID', /substantive content/);
  await rejectCode(readModelResponse(sse([chat({}, 'stop'), chat({tool_calls: [{index: 0, id: 'x', function: {name: 'read_file', arguments: '{"path":"x"}'}}]})]), {provider: openai}), 'APEX_STREAM_INVALID', /substantive content/);
});

test('Anthropic rejects invalid or contradictory stop reasons and content after stop', async () => {
  const start = {type: 'message_start', message: {type: 'message', role: 'assistant', content: [], usage: {input_tokens: 1, output_tokens: 0}}};
  const stream = frames => sse(frames, {done: false});
  await rejectCode(readModelResponse(stream([start, {type: 'message_delta', delta: {stop_reason: 'end_turn'}}, {type: 'message_delta', delta: {stop_reason: 'tool_use'}}, {type: 'message_stop'}]), {provider: anthropic}), 'APEX_STREAM_INVALID', /contradictory stop_reason/);
  await rejectCode(readModelResponse(stream([start, {type: 'message_delta', delta: {stop_reason: 5}}, {type: 'message_stop'}]), {provider: anthropic}), 'APEX_STREAM_INVALID', /invalid stop_reason/);
  await rejectCode(readModelResponse(stream([start, {type: 'message_delta', delta: {stop_reason: 'end_turn'}}, {type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}}, {type: 'content_block_stop', index: 0}, {type: 'message_stop'}]), {provider: anthropic}), 'APEX_STREAM_INVALID', /content after stop_reason/);
  const repeated = await readModelResponse(stream([start, {type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}}, {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: 'ok'}}, {type: 'content_block_stop', index: 0}, {type: 'message_delta', delta: {stop_reason: 'end_turn'}}, {type: 'message_delta', delta: {stop_reason: 'end_turn'}}, {type: 'message_stop'}]), {provider: anthropic});
  assert.equal(repeated.stop_reason, 'end_turn');
});

test('Gemini rejects invalid or contradictory finish reasons and content after finish', async () => {
  const stream = frames => sse(frames, {done: false});
  await rejectCode(readModelResponse(stream([{candidates: [{index: 0, content: {parts: []}, finishReason: 'STOP'}]}, {candidates: [{index: 0, content: {parts: []}, finishReason: 'MAX_TOKENS'}]}]), {provider: google}), 'APEX_STREAM_INVALID', /contradictory Gemini finishReason/);
  await rejectCode(readModelResponse(stream([{candidates: [{index: 0, content: {parts: []}, finishReason: 7}]}]), {provider: google}), 'APEX_STREAM_INVALID', /invalid Gemini finishReason/);
  await rejectCode(readModelResponse(stream([{candidates: [{index: 0, content: {parts: []}, finishReason: 'STOP'}]}, {candidates: [{index: 0, content: {parts: [{text: 'late'}]}}]}]), {provider: google}), 'APEX_STREAM_INVALID', /content after Gemini finish reason/);
  const repeated = await readModelResponse(stream([{candidates: [{index: 0, content: {parts: [{text: 'ok'}]}, finishReason: 'STOP'}]}, {candidates: [{index: 0, content: {parts: []}, finishReason: 'STOP'}]}]), {provider: google});
  assert.equal(repeated.candidates[0].finishReason, 'STOP');
});

test('boundedJSON honors a pre-aborted signal without reading the body', async () => {
  const response = new Response(new ReadableStream({start() {}}), {headers: {'content-type': 'application/json'}});
  const controller = new AbortController();
  controller.abort(new Error('pre-aborted'));
  await assert.rejects(() => boundedJSON(response, {signal: controller.signal}), /pre-aborted/);
  assert.equal(response.bodyUsed, false, 'pre-aborted call must not consume the body');
  assert.equal(response.body.locked, false, 'pre-aborted call must not hold a reader lock');
});

test('boundedJSON cancels an active reader on abort and releases its lock', async () => {
  let cancelled = false, streamController;
  const response = new Response(new ReadableStream({start(controller) { streamController = controller; }, cancel() { cancelled = true; }}), {headers: {'content-type': 'application/json'}});
  const controller = new AbortController();
  const pending = boundedJSON(response, {signal: controller.signal}).then(() => ({settled: true}), error => ({settled: false, error}));
  const timer = setTimeout(() => controller.abort(new Error('mid-aborted')), 25);
  try {
    const outcome = await Promise.race([pending, sleep(750).then(() => ({timeout: true}))]);
    assert.equal(outcome.timeout, undefined, 'boundedJSON did not settle after abort');
    assert.equal(outcome.settled, false);
    assert.match(outcome.error.message, /mid-aborted/);
    assert.equal(cancelled, true);
    assert.equal(response.body.locked, false);
  } finally {
    clearTimeout(timer);
    try { streamController.close(); } catch {}
  }
});

test('boundedJSON keeps byte bounds and strict UTF-8 while cancelling', async () => {
  let cancelled = false;
  const oversized = new Response(new ReadableStream({pull(controller) { controller.enqueue(new Uint8Array(256)); }, cancel() { cancelled = true; }}), {headers: {'content-type': 'application/json'}});
  await assert.rejects(() => boundedJSON(oversized, {maxBytes: 512}), /exceeds 512 byte JSON limit/);
  assert.equal(cancelled, true);
  await assert.rejects(() => boundedJSON(new Response(new Uint8Array([0xff, 0xfe]), {headers: {'content-type': 'application/json'}})), /encoded data|encoding|UTF-8/i);
  await assert.rejects(() => boundedJSON(new Response(new TextEncoder().encode('{"x":'), {headers: {'content-type': 'application/json'}})), SyntaxError);
});

test('readModelResponse forwards an abort signal to non-streaming JSON bodies', async () => {
  let cancelled = false, streamController;
  const response = new Response(new ReadableStream({start(controller) { streamController = controller; }, cancel() { cancelled = true; }}), {headers: {'content-type': 'application/json'}});
  const controller = new AbortController();
  const pending = readModelResponse(response, {signal: controller.signal}).then(() => ({settled: true}), error => ({settled: false, error}));
  const timer = setTimeout(() => controller.abort(new Error('json-aborted')), 25);
  try {
    const outcome = await Promise.race([pending, sleep(750).then(() => ({timeout: true}))]);
    assert.equal(outcome.timeout, undefined, 'readModelResponse JSON body did not settle after abort');
    assert.equal(outcome.settled, false);
    assert.match(outcome.error.message, /json-aborted/);
    assert.equal(cancelled, true);
    assert.equal(response.body.locked, false);
  } finally {
    clearTimeout(timer);
    try { streamController.close(); } catch {}
  }
});

test('project identity reuses exact paths and filesystem-identical directories', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'apex-qa-identity-'));
  try {
    const {store} = await createStore(path.join(root, 'state'));
    const target = path.join(root, 'project');
    const first = await store.createProject({name: 'First', path: target});
    const again = await store.createProject({name: 'Second', path: target});
    assert.equal(again.id, first.id);
    assert.equal(await sameProjectStorage(target, target), true);
    const other = path.join(root, 'other');
    await mkdir(other);
    assert.equal(await sameProjectStorage(target, other), false);
    assert.equal(await sameProjectStorage(path.join(root, 'missing'), target), false);
    const file = path.join(root, 'file.txt');
    await writeFile(file, 'x');
    assert.equal(await sameProjectStorage(file, path.join(file, 'child')), false);
    await assert.rejects(() => sameProjectStorage(null, target), /path|argument|string|Buffer|URL/i);
    const alias = path.join(root, 'alias');
    let linked = false;
    try { await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir'); linked = true; } catch (error) { t.diagnostic('symlink unavailable: ' + error.code); }
    if (linked) {
      const aliasProject = await store.createProject({name: 'Alias', path: alias});
      assert.equal(aliasProject.id, first.id);
    }
  } finally {
    await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  }
});

test('project identity does not merge distinct case-only paths or stale paths', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'apex-qa-case-'));
  try {
    if (process.platform === 'win32') {
      try { await run('fsutil', ['file', 'setCaseSensitiveInfo', root, 'enable']); } catch (error) { t.diagnostic('case-sensitive directory unavailable: ' + error.code); }
    }
    const upper = path.join(root, 'Foo'), lower = path.join(root, 'foo');
    await mkdir(upper);
    try { await mkdir(lower); } catch (error) {
      if (error.code === 'EEXIST') { t.skip('filesystem is case-insensitive'); return; }
      throw error;
    }
    const {store} = await createStore(path.join(root, 'state'));
    const first = await store.createProject({name: 'Upper', path: upper});
    const second = await store.createProject({name: 'Lower', path: lower});
    assert.notEqual(second.id, first.id);
    // The store keeps the real path, so compare with the resolved one: a
    // temporary folder may be reached through an 8.3 short name.
    assert.equal(second.path, await realpath(lower));

    const staleUpper = path.join(root, 'Stale'), staleLower = path.join(root, 'stale');
    await mkdir(staleUpper);
    const stale = await store.createProject({name: 'Stale', path: staleUpper});
    await rm(staleUpper, {recursive: true, force: true});
    await mkdir(staleLower);
    const fresh = await store.createProject({name: 'Fresh', path: staleLower});
    assert.notEqual(fresh.id, stale.id);
    assert.equal(fresh.path, await realpath(staleLower));
  } finally {
    await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  }
});

test('vault note sizing counts UTF-8 bytes and keeps accepted multilingual notes searchable', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'apex-qa-vault-'));
  try {
    const vault = localVault(root);
    await vault.init();
    await assert.rejects(() => vault.note({title: 'Oversize CJK', content: '中'.repeat(40000)}), /Note exceeds bound/);
    const boundary = 'é'.repeat(50000);
    assert.equal(Buffer.byteLength(boundary), 100000);
    await vault.note({title: 'Exact byte bound', content: boundary});
    const hits = await vault.search('é');
    assert.ok(hits.some(hit => hit.text.includes('é')));
  } finally {
    await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  }
});

test('filePatch preserves a UTF-8 BOM for replacements and full content', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'apex-qa-bom-'));
  const bom = Buffer.from([0xEF, 0xBB, 0xBF]);
  try {
    const replaceFile = path.join(root, 'replace.txt');
    await writeFile(replaceFile, Buffer.concat([bom, Buffer.from('original')]));
    const snapshot = await fileReadSnapshot(root, 'replace.txt');
    await filePatch(root, 'replace.txt', {expectedHash: snapshot.sourceSHA256, replacements: [{oldText: 'original', newText: 'changed'}]});
    const replaced = await readFile(replaceFile);
    assert.deepEqual([...replaced.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
    assert.equal(replaced.toString('utf8'), '\uFEFFchanged');

    const contentFile = path.join(root, 'content.txt');
    await writeFile(contentFile, Buffer.concat([bom, Buffer.from('original')]));
    const contentSnapshot = await fileReadSnapshot(root, 'content.txt');
    await filePatch(root, 'content.txt', {expectedHash: contentSnapshot.sourceSHA256, content: 'replaced'});
    const replacedContent = await readFile(contentFile);
    assert.deepEqual([...replacedContent.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
    assert.equal(replacedContent.toString('utf8'), '\uFEFFreplaced');

    const plainFile = path.join(root, 'plain.txt');
    await writeFile(plainFile, 'original');
    const plainSnapshot = await fileReadSnapshot(root, 'plain.txt');
    await filePatch(root, 'plain.txt', {expectedHash: plainSnapshot.sourceSHA256, content: 'replaced'});
    const plain = await readFile(plainFile);
    assert.notEqual(plain[0], 0xEF);
    assert.equal(plain.toString('utf8'), 'replaced');
  } finally {
    await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  }
});
