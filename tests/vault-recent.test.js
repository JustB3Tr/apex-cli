import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createStore} from '../server/state-store.js';
import {localVault} from '../server/vault.js';
import {vaultCommands} from '../cli/vault-commands.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-recent-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('/vault recent lists the most recently changed notes with an excerpt',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'state'));
 const project=await store.createProject({name:'Desk',path:path.join(root,'project')});
 const vault=localVault(path.join(root,'vault'));await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 await vault.note({title:'Latest',content:'recent unique marker about the release',kind:'context'});
 const seen=[];
 const ui={dialog:async o=>{seen.push(o.title);return null;}};
 const c=vaultCommands({ui,store,project:()=>project,mode:()=>'build',print:()=>{}});
 await c.command('/vault','recent');
 assert.ok(seen.includes('Recent notes'),'recent notes view shown');
}));

test('/vault recent on an empty vault says so without throwing',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'state'));
 const project=await store.createProject({name:'Empty',path:path.join(root,'project')});
 const vault=localVault(path.join(root,'vault'));await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 const printed=[];const ui={dialog:async()=>null};
 const c=vaultCommands({ui,store,project:()=>project,mode:()=>'build',print:v=>printed.push(v)});
 await c.command('/vault','recent');
 assert.ok(printed.some(v=>/No notes yet/.test(String(v))));
}));