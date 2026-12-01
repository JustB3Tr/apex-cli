import test from 'node:test';
import assert from 'node:assert/strict';
import {link,mkdir,mkdtemp,readFile,rm,symlink,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {digest} from '../server/safe-content.js';
import {fileList,filePatch,fileRead,fileReadRange,fileReadSnapshot,fileWrite,scopedPath} from '../server/runtime/files.js';
import {repositoryTools} from '../server/repository-tools.js';
import {localVault} from '../server/vault.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-custom-vault-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}
async function put(root,name,content){const file=path.join(root,name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,content);return file;}
const denied=/vault|sensitive|unsafe|escapes/i;

test('configured vault is excluded from generic reads, listings, repository tools and writes',()=>scratch(async root=>{
 const vaultPath=path.join(root,'nested','Journal'),options={vaultPath},secret='---\nvisibility: private\n---\nneedle: confidential\n';
 await put(root,'nested/Journal/Shared/secret.md',secret);await put(root,'nested/Journal/AGENTS.md','needle: private instruction');await put(root,'nested/Journal/source.js','export const hiddenNeedle = "needle";');
 await put(root,'nested/Journal-other/public.js','export const visibleNeedle = "needle";');
 assert.equal(await fileRead(root,'nested/Journal/Shared/secret.md'),secret,'without a configured vault, ordinary project files remain accessible');
 await assert.rejects(()=>fileRead(root,'nested/Journal/Shared/secret.md',options),denied);
 await assert.rejects(()=>fileReadSnapshot(root,'nested/Journal/Shared/secret.md',options),denied);
 await assert.rejects(()=>fileReadRange(root,'nested/Journal/Shared/secret.md',{...options,startLine:1}),denied);
 await assert.rejects(()=>fileList(root,'nested/Journal',undefined,options),denied);
 const list=await fileList(root,'nested',undefined,options);assert.deepEqual(list.map(row=>row.name),['Journal-other']);
 const paged=await fileList(root,'nested',{offset:0,limit:10},options);assert.deepEqual(paged.entries.map(row=>row.name),['Journal-other']);assert.equal(paged.total,1);
 await assert.rejects(()=>fileWrite(root,'nested/Journal/Shared/secret.md','changed',options),denied);
 await assert.rejects(()=>fileWrite(root,'nested/Journal/new/deep.md','changed',options),denied);
 await assert.rejects(()=>filePatch(root,'nested/Journal/Shared/secret.md',{expectedHash:digest(secret),content:'changed'},options),denied);
 await assert.rejects(()=>filePatch(root,'nested/Journal/new.md',{expectedHash:null,content:'changed'},options),denied);
 assert.equal(await readFile(path.join(vaultPath,'Shared','secret.md'),'utf8'),secret);
 const repo=repositoryTools(root,options);
 assert.deepEqual((await repo.searchText({query:'needle'})).matches.map(row=>row.path),['nested/Journal-other/public.js']);
 assert.deepEqual((await repo.findFiles({query:'Journal'})).files.map(row=>row.path),['nested/Journal-other/public.js']);
 assert.deepEqual((await repo.symbols({query:'Needle'})).symbols.map(row=>row.name),['visibleNeedle']);
 await assert.rejects(()=>repo.searchText({query:'needle',path:'nested/Journal'}),denied);
 await assert.rejects(()=>repo.findFiles({path:'nested/Journal'}),denied);
 await assert.rejects(()=>repo.instructions({path:'nested/Journal/source.js'}),denied);
 assert.equal(await fileRead(root,'nested/Journal-other/public.js',options),'export const visibleNeedle = "needle";');
}));

test('vault boundary follows canonical aliases and rejects traversal and future vault writes',()=>scratch(async root=>{
 const vaultPath=path.join(root,'notes','HumanJournal'),options={vaultPath};
 await put(root,'notes/HumanJournal/memo.md','confidential');await put(root,'notes/sibling.txt','public');
 await symlink(path.join(root,'notes'),path.join(root,'alias'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(()=>fileRead(root,'alias/HumanJournal/memo.md',options),denied);
 await assert.rejects(()=>fileWrite(root,'alias/HumanJournal/new/memo.md','changed',options),denied);
 await assert.rejects(()=>fileRead(root,'notes/../notes/HumanJournal/memo.md',options),denied);
 await assert.rejects(()=>scopedPath(root,'../outside',{write:true,...options}),/escapes/i);
 assert.equal(await fileRead(root,'alias/sibling.txt',options),'public');
 const aliasOptions={vaultPath:path.join(root,'alias','HumanJournal')};
 await assert.rejects(()=>fileRead(root,'notes/HumanJournal/memo.md',aliasOptions),denied);
 await assert.rejects(()=>fileWrite(root,'notes/HumanJournal/missing.txt','changed',aliasOptions),denied);
 const future={vaultPath:path.join(root,'future','Vault')};
 await assert.rejects(()=>fileWrite(root,'future/Vault/new.md','changed',future),denied);
 await assert.rejects(()=>filePatch(root,'future/Vault/new.md',{expectedHash:null,content:'changed'},future),denied);
 await fileWrite(root,'future/Vault-neighbor/new.md','public',future);
 assert.equal(await readFile(path.join(root,'future','Vault-neighbor','new.md'),'utf8'),'public');
}));

test('hardlinked vault files cannot be read, searched, listed or changed through project aliases',()=>scratch(async root=>{
 const vaultPath=path.join(root,'Journal'),options={vaultPath},secret='needle: confidential hardlink';
 const source=await put(root,'Journal/Shared/secret.md',secret);await link(source,path.join(root,'innocent.txt'));
 for(const read of [()=>fileRead(root,'innocent.txt',options),()=>fileReadSnapshot(root,'innocent.txt',options),()=>fileReadRange(root,'innocent.txt',options)])await assert.rejects(read,/hard.link|unsafe/i);
 await assert.rejects(()=>fileWrite(root,'innocent.txt','changed',options),/hard.link|unsafe/i);
 await assert.rejects(()=>filePatch(root,'innocent.txt',{expectedHash:digest(secret),content:'changed'},options),/hard.link|unsafe/i);
 assert.equal((await fileList(root,'.',undefined,options)).some(row=>row.name==='innocent.txt'),false);
 const repo=repositoryTools(root,options);assert.equal((await repo.searchText({query:'needle'})).matches.length,0);assert.equal((await repo.findFiles({query:'innocent'})).files.length,0);
 assert.equal(await readFile(source,'utf8'),secret);
}));

test('vault-specific access remains functional, including shared/private visibility',()=>scratch(async root=>{
 const vaultPath=path.join(root,'Journal'),vault=localVault(vaultPath);await vault.init();
 await vault.note({id:'private',visibility:'private',content:'private marker boundary'});
 await vault.note({id:'shared',visibility:'shared',content:'shared marker boundary'});
 const shared=await vault.search('marker boundary',{visibility:'shared'}),all=await vault.search('marker boundary',{visibility:'private'});
 assert.ok(shared.some(row=>row.text.includes('shared marker boundary')));assert.ok(shared.every(row=>!row.text.includes('private marker boundary')));
 assert.ok(all.some(row=>row.text.includes('private marker boundary')));
 await assert.rejects(()=>fileRead(root,'Journal/Home.md',{vaultPath}),denied);
}));
