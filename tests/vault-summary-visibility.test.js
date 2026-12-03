import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {localVault} from '../server/vault.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-vault-summary-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('summary with shared visibility omits private note names and counts',()=>scratch(async root=>{
 const vault=localVault(root);await vault.init();
 await vault.note({id:'p',title:'Private one',content:'PRIVATE_SUMMARY_MARKER',visibility:'private'});
 await vault.note({id:'s',title:'Shared one',content:'SHARED_SUMMARY_MARKER',visibility:'shared'});
 const all=await vault.summary({limit:8});
 assert.equal(all.private,1);
 assert.ok(all.recent.some(f=>/^Private\//i.test(f)),'default summary should include private notes');
 const shared=await vault.summary({limit:8,visibility:'shared'});
 assert.equal(shared.private,0,'shared summary reported private notes');
 assert.ok(shared.recent.every(f=>!/^Private\//i.test(f)),'shared summary leaked a private filename');
 assert.ok(!JSON.stringify(shared).includes('PRIVATE_SUMMARY_MARKER'));
}));

test('summary rejects an invalid visibility',()=>scratch(async root=>{
 const vault=localVault(root);await vault.init();
 await assert.rejects(()=>vault.summary({visibility:'bogus'}),/Invalid vault visibility/);
}));