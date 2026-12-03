import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {localVault} from '../server/vault.js';
import {createStore} from '../server/store.js';
import {previewVaultExport,listVaultNotes} from '../server/vault-transfer.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-vt-privacy-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('shared export excludes directed room messages and the generated Chats index',()=>scratch(async root=>{
 const home=path.join(root,'home');await mkdir(home,{recursive:true});
 const vault=localVault(path.join(root,'vault'));await vault.init();
 await vault.message({id:'m1',roomId:'room-secret',role:'agent',content:'DIRECTED_ROOM_MARKER',author:'Bob',audience:['alice']});
 await vault.note({title:'Public decision',content:'SHARED_DECISION_MARKER',kind:'decision'});
 const {store}=await createStore(path.join(home,'state'));
 const p=await store.createProject({name:'P',path:path.join(root,'project')});
 await store.updateProject(p.id,{vaultPath:vault.root});
 const shared=await previewVaultExport(store,p.id,{scope:'shared'});
 const files=shared.files.map(f=>f.path);
 assert.ok(!files.some(f=>f.startsWith('Chats/')),'Chats index leaked into shared export');
 assert.ok(!files.some(f=>f.includes('m1')),'directed message leaked into shared export');
 assert.ok(files.some(f=>f.startsWith('Decisions/')),'genuinely shared decision was dropped');
}));

test('a broadcast room message stays shared-searchable in the vault',()=>scratch(async root=>{
 const vault=localVault(root);await vault.init();
 await vault.message({id:'b1',roomId:'room-open',role:'agent',content:'BROADCAST_ROOM_MARKER',author:'Ann',audience:[]});
 const shared=await vault.search('BROADCAST_ROOM_MARKER',{visibility:'shared'});
 assert.ok(shared.some(n=>n.text.includes('BROADCAST_ROOM_MARKER')),'broadcast message should remain shared');
}));