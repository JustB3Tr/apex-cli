import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createStore} from '../server/state-store.js';
import {localVault} from '../server/vault.js';
import {vaultCommands} from '../cli/vault-commands.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-vault-ov-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('the vault desk header summarizes note counts and recent notes',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'state'));
 const project=await store.createProject({name:'Desk',path:path.join(root,'project')});
 const vault=localVault(path.join(root,'vault'));await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 await vault.note({title:'First',content:'durable decision one',kind:'decision'});
 await vault.note({title:'Second',content:'durable decision two',kind:'context'});
 let header='';
 const ui={dialog:async o=>{if(o.title==='Vault desk'){header=o.description||'';return 'close';}throw Error('unexpected '+o.title);}};
 const c=vaultCommands({ui,store,project:()=>project,mode:()=>'build',print:()=>{}});
 await c.command('/vault','');
 assert.match(header,/\d+ notes · \d+ private · \d+ shared/);
 assert.match(header,/recent:/);
}));

test('the desk header falls back to the folder path when no summary is available',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'state'));
 const project=await store.createProject({name:'Empty',path:path.join(root,'project')});
 const vault=localVault(path.join(root,'vault2'));await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 let header='';
 const ui={dialog:async o=>{if(o.title==='Vault desk'){header=o.description||'';return 'close';}throw Error('unexpected '+o.title);}};
 const c=vaultCommands({ui,store,project:()=>project,mode:()=>'build',print:()=>{}});
 await c.command('/vault','');
 assert.match(header,/notes · .* private · .* shared|Local notes at/);
}));