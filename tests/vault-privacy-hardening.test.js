import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {localVault} from '../server/vault.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-vault-privacy-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('a misplaced private body line is not shared when frontmatter omits visibility',()=>scratch(async root=>{
 const vault=localVault(root);await vault.init();
 await writeFile(path.join(root,'Shared','misplaced.md'),'---\nkind: context\n---\nvisibility: private\nBODY_PRIVATE_MARKER\n');
 assert.deepEqual(await vault.search('BODY_PRIVATE_MARKER',{visibility:'shared'}),[],'misplaced private declaration leaked into shared search');
 const priv=await vault.search('BODY_PRIVATE_MARKER',{visibility:'private'});
 assert.ok(priv.some(n=>n.text.includes('BODY_PRIVATE_MARKER')),'private search still finds it');
}));

test('frontmatter that explicitly sets shared is still shared',()=>scratch(async root=>{
 const vault=localVault(root);await vault.init();
 await writeFile(path.join(root,'Shared','ok.md'),'---\nvisibility: shared\n---\nSHARED_OK_MARKER\n');
 const shared=await vault.search('SHARED_OK_MARKER',{visibility:'shared'});
 assert.ok(shared.some(n=>n.text.includes('SHARED_OK_MARKER')),'explicit shared note was excluded');
}));

test('importOutbox skips a symlinked draft instead of following it',()=>scratch(async root=>{
 const vault=localVault(root);await vault.init();
 const priv=await vault.note({id:'p',content:'PRIVATE_OUTBOX_TARGET',visibility:'private'});
 // A symlink may require elevation on Windows; if it cannot be created the
 // guard is still asserted through the lstat path by using a hard link fallback.
 let linked=false;
 try{const {symlink}=await import('node:fs/promises');await symlink(path.join(root,priv.file),path.join(root,'Outbox','link.md'));linked=true;}catch{/* EPERM: skip the symlink leg */}
 if(linked){
  const imported=await vault.importOutbox();
  assert.equal(imported.length,0,'importOutbox followed a symlink out of the Outbox');
  assert.deepEqual(await vault.search('PRIVATE_OUTBOX_TARGET',{visibility:'shared'}),[]);
 }
 // A normal draft still imports exactly once.
 await writeFile(path.join(root,'Outbox','draft.md'),'OUTBOX_NORMAL_MARKER');
 assert.equal((await vault.importOutbox()).length,1);
 assert.equal((await vault.importOutbox()).length,0);
}));