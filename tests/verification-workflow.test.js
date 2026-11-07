import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {resolveHostCommand,executeRuntimeShell} from '../server/runtime/shell.js';import {fileWrite,fileReadSnapshot,filePatch} from '../server/runtime/files.js';
async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-verification-'));try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}}
test('host command resolution changes only a leading bare Node package launcher',async()=>{
 for(const command of ['node --version',"Write-Output 'npm test'",'npm.cmd test','npm-cache test'])assert.equal((await resolveHostCommand(command)).command,command);
 assert.equal((await resolveHostCommand('npm test',{platform:'linux'})).command,'npm test');
 if(process.platform==='win32'){const resolved=await resolveHostCommand('npm test --silent');assert.equal(resolved.resolved,true);assert.match(resolved.command,/npm\.cmd' test --silent$/);assert.ok(!/ExecutionPolicy/.test(resolved.command));}
});
test('real Windows npm test uses the cmd launcher and preserves successful and failed exit codes',{skip:process.platform!=='win32'},()=>scratch(async root=>{
 await writeFile(path.join(root,'package.json'),JSON.stringify({scripts:{test:'node --test test.cjs'}}));await writeFile(path.join(root,'test.cjs'),"require('node:test')('fixture',()=>{});\n");
 const passed=await executeRuntimeShell({projectPath:root,command:'npm test --silent',environment:{...process.env,NODE_TEST_CONTEXT:undefined}});assert.equal(passed.exitCode,0,passed.stderr);assert.match(passed.stdout,/pass 1/);assert.ok(passed.commandResolution);
 await writeFile(path.join(root,'test.cjs'),"require('node:test')('fixture',()=>{throw Error('intentional failure')});\n");const failed=await executeRuntimeShell({projectPath:root,command:'npm test --silent',environment:{...process.env,NODE_TEST_CONTEXT:undefined}});assert.notEqual(failed.exitCode,0);assert.match(failed.stdout,/intentional failure/);
}));
test('model whole-file writes preserve existing tests and permit precise versioned changes',()=>scratch(async root=>{
 await mkdir(path.join(root,'tests'));const before="import test from 'node:test';\ntest('existing',()=>{});\n";
 await fileWrite(root,'tests/fixture.test.js',before,{preserveExistingTests:true});await assert.rejects(fileWrite(root,'tests/fixture.test.js',"test('replacement',()=>{});",{preserveExistingTests:true}),e=>e.code==='TEST_OVERWRITE_BLOCKED');assert.equal(await readFile(path.join(root,'tests/fixture.test.js'),'utf8'),before);
 const read=await fileReadSnapshot(root,'tests/fixture.test.js');await filePatch(root,'tests/fixture.test.js',{expectedHash:read.sourceSHA256,replacements:[{oldText:"'existing'",newText:"'expanded existing'"}]});assert.match(await readFile(path.join(root,'tests/fixture.test.js'),'utf8'),/^import test/);
 await fileWrite(root,'extra.spec.js',before,{preserveExistingTests:true});await assert.rejects(fileWrite(root,'extra.spec.js','lost',{preserveExistingTests:true}),/Existing test file preserved/);
}));
