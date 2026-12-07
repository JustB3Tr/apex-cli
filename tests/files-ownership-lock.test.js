import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {withinOwnership,filePatch,scopedPath} from '../server/runtime/files.js';
import {digest} from '../server/safe-content.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-ownership-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('withinOwnership normalizes dot segments, backslashes and windows case',()=>{
 assert.equal(withinOwnership('src/app.js',['src']),true);
 assert.equal(withinOwnership('./src/app.js',['src']),true);
 assert.equal(withinOwnership('src\\app.js',['src']),true);
 assert.equal(withinOwnership('src/sub/../app.js',['src']),true);
 assert.equal(withinOwnership('src-other/app.js',['src']),false);
 assert.equal(withinOwnership('../src/app.js',['src']),false);
 if(process.platform==='win32')assert.equal(withinOwnership('SRC/app.js',['src']),true);
});

test('a pre-existing patch lock is reported instead of corrupting the file',()=>scratch(async root=>{
 await mkdir(path.join(root,'.apex','file-locks'),{recursive:true});
 const file=path.join(root,'note.md');await writeFile(file,'original\n');
 // The lock is keyed by the resolved path, and a CI temp folder can be a short or
 // differently cased spelling of the same file.
 const lockPath=path.join(root,'.apex','file-locks',digest(await realpath(file))+'.lock');
 await writeFile(lockPath,JSON.stringify({pid:1,path:'note.md'}));
 await assert.rejects(()=>filePatch(root,'note.md',{expectedHash:digest('original\n'),content:'changed'}),/owns this file|lock/i);
 assert.equal(await (await import('node:fs/promises')).readFile(file,'utf8'),'original\n','file changed despite lock');
}));

test('a normal patch still applies and updates the hash',()=>scratch(async root=>{
 const file=path.join(root,'note.md');await writeFile(file,'original\n');
 await filePatch(root,'note.md',{expectedHash:digest('original\n'),content:'changed\n'});
 assert.equal(await (await import('node:fs/promises')).readFile(file,'utf8'),'changed\n');
}));