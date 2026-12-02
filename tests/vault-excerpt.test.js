import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createStore} from '../server/state-store.js';
import {localVault} from '../server/vault.js';
import {listVaultNotes} from '../server/vault-transfer.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-excerpt-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('listVaultNotes returns a short scrubbed excerpt with frontmatter stripped',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'state'));
 const project=await store.createProject({name:'P',path:path.join(root,'project')});
 const vault=localVault(path.join(root,'vault'));await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 const marker='durable unique excerpt marker about caching';
 await vault.note({title:'Cache decision',content:marker+' and more detail that runs on',kind:'decision'});
 const found=await listVaultNotes(store,project.id,{});
 const note=found.notes.find(n=>n.file.startsWith('Decisions/'));
 assert.ok(note,'decision note listed');
 assert.ok(typeof note.excerpt==='string'&&note.excerpt.length>0&&note.excerpt.length<=140);
 assert.ok(note.excerpt.includes('durable unique excerpt marker'));
 assert.ok(!note.excerpt.includes('visibility:'),'frontmatter stripped from excerpt');
}));

test('a matching query still returns the excerpt',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'state'));
 const project=await store.createProject({name:'P',path:path.join(root,'project')});
 const vault=localVault(path.join(root,'vault'));await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 await vault.note({title:'Searchable',content:'needle in the haystack of notes',kind:'context'});
 const found=await listVaultNotes(store,project.id,{query:'needle'});
 assert.ok(found.notes.some(n=>n.excerpt.includes('needle')));
}));