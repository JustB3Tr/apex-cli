import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {executeRuntimeShell} from '../server/runtime/shell.js';import {processRun} from '../server/runtime/process-run.js';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function running(pid){try{process.kill(pid,0);if(process.platform==='linux'&&/\) Z /.test(await readFile('/proc/'+pid+'/stat','utf8')))return false;return true;}catch{return false;}}
async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-process-lifecycle-'));try{const script=path.join(root,'tree.cjs'),pids=path.join(root,'owned-pids.json');await writeFile(script,`const{spawn}=require('node:child_process');const fs=require('node:fs');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'});fs.writeFileSync(process.argv[2],JSON.stringify({parent:process.pid,child:child.pid}));console.log('owned tree ready');setInterval(()=>{},1000);`);const quote=s=>"'"+s.replaceAll("'",process.platform==='win32'?"''":"'\\''")+"'",command=(process.platform==='win32'?'& ':'')+quote(process.execPath)+' '+quote(script)+' '+quote(pids);await fn({root,pids,command});}finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}}
async function assertStopped(pids){for(let i=0;i<60;i++){if(!await running(pids.parent)&&!await running(pids.child))return;await delay(50);}assert.equal(await running(pids.parent),false,'owned parent survives');assert.equal(await running(pids.child),false,'owned grandchild survives');}
test('host timeout terminates the shell, owned child and grandchild',()=>fixture(async({root,pids,command})=>{
 const result=await executeRuntimeShell({projectPath:root,command,profile:{mode:'host',timeoutMs:1500}}),owned=JSON.parse(await readFile(pids,'utf8'));assert.equal(result.timedOut,true);assert.match(result.cleanup,/owned_(tree|group)_terminated/);assert.ok(result.elapsedMs<8000);await assertStopped(owned);
}));
test('host cancellation terminates descendants before returning',()=>fixture(async({root,pids,command})=>{
 const controller=new AbortController(),promise=executeRuntimeShell({projectPath:root,command,signal:controller.signal,profile:{mode:'host',timeoutMs:7000}});let owned;for(let i=0;i<200;i++){try{owned=JSON.parse(await readFile(pids,'utf8'));break;}catch{await delay(20);}}assert.ok(owned,'child tree started');controller.abort();const result=await promise;assert.equal(result.cancelled,true);assert.equal(result.timedOut,false);assert.match(result.cleanup,/owned_(tree|group)_terminated/);await assertStopped(owned);
}));
test('invoking taskkill by absolute path rejects a planted taskkill.exe',{skip:process.platform!=='win32'},()=>fixture(async({root,pids,command})=>{
 // Cleanup trusts its launcher, so a taskkill.exe the project planted must not be
 // the one that runs: the trusted copy stops the tree and the planted stub stays put.
 // A stub that records being run: resolving the trusted copy is what makes this
 // distinguishable, since the trust check alone already refuses a planted launcher.
 const marker=path.join(root,'planted-ran.txt');
 await writeFile(path.join(root,'taskkill.exe'),'@echo off\r\necho planted > "'+marker+'"\r\n');
 const result=await executeRuntimeShell({projectPath:root,command,profile:{mode:'host',timeoutMs:1500}});
 assert.match(String(result.cleanup),/owned_|parent_exited_before_cleanup/,'cleanup reports what it did');
 assert.equal(await readFile(marker,'utf8').then(()=>true).catch(()=>false),false,'the project\'s own taskkill.exe never ran');
 const owned=JSON.parse(await readFile(pids,'utf8'));
 assert.ok(owned.parent>0);
 await assertStopped(owned);
}));
test('process output is bounded and UTF-8/binary data survives chunk boundaries',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'apex-output-lifecycle-'));try{const text=await processRun(process.execPath,['-e',"const b=Buffer.from('你好😀');for(const v of b)process.stdout.write(Buffer.from([v]));"],{cwd:root,env:process.env});assert.equal(text.exitCode,0);assert.equal(text.stdout,'你好😀');const binary=await processRun(process.execPath,['-e','process.stdout.write(Buffer.from([0,255,17]))'],{cwd:root,env:process.env,encoding:'buffer'});assert.deepEqual(binary.stdout,Buffer.from([0,255,17]));const capped=await processRun(process.execPath,['-e',"setInterval(()=>process.stdout.write('x'.repeat(1000)),1)"],{cwd:root,env:process.env,maxBuffer:2000,timeout:5000});assert.equal(capped.spawnError,'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');assert.ok(capped.stdout.length<=2000);assert.match(capped.cleanup,/owned_|parent_exited_before_cleanup/,'the tree was stopped');}finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
