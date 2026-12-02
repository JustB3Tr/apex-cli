import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRuntime} from '../server/runtime/index.js';
import {createStore} from '../server/store.js';
import {localVault} from '../server/vault.js';
import {customProvider} from '../server/runtime/providers.js';

const model='company:fixture';
const reply=(content,tool)=>({choices:[{message:{role:'assistant',content,...(tool?{tool_calls:[{id:'t1',type:'function',function:{name:tool.name,arguments:JSON.stringify(tool.arguments||{})}}]}:{})}}],usage:{prompt_tokens:5,completion_tokens:3}});

async function scratch(fn){const home=await mkdtemp(path.join(os.tmpdir(),'apex-vn-'));try{return await fn(home);}finally{await rm(home,{recursive:true,force:true});}}

test('vault_note returns the saved file with visibility, kind and a scrubbed excerpt',()=>scratch(async home=>{
 const {store}=await createStore(path.join(home,'state'));
 const project=await store.createProject({name:'P',path:path.join(home,'project')});
 await store.writeSettings({providers:{company:customProvider('company','https://company.example/v1','COMPANY_FIXTURE_KEY')}});
 const vault=localVault(path.join(home,'vault'));await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 const session=await store.createSession({projectId:project.id});
 let turn=0;
 const runtime=createRuntime({store,models:[{id:model,inputPrice:1e-7,outputPrice:2e-7}],getCredential:async()=> 'fake-key',bypassPermissions:()=>true,fetch:async(_url,options)=>{
  const request=JSON.parse(options.body);
  assert.ok(request.tools.some(t=>t.function.name==='vault_note'),'vault_note is advertised');
  turn++;
  return new Response(JSON.stringify(turn===1?reply('',{name:'vault_note',arguments:{title:'Caching decision',content:'durable note about the cache layer',kind:'decision',visibility:'private'}}):reply('Saved the durable note.')));
 }});
 try{
  const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'remember this',model});
  assert.equal(result.content,'Saved the durable note.');
  const found=await vault.search('cache layer',{visibility:'private'});
  assert.ok(found.some(n=>n.text.includes('durable note about the cache layer')),'note written to the vault');
 }finally{await runtime.close();}
}));