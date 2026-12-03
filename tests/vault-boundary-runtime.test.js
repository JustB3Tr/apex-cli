import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../server/store.js';
import {createRuntime} from '../server/runtime/index.js';
import {localVault} from '../server/vault.js';

const CANARY='VAULT_CANARY_DO_NOT_LEAK';

async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-vault-runtime-'));try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

// A custom-named vault nested inside the project must be invisible to every
// generic model file tool. The vault boundary has to come from the project
// record (project.vaultPath), not from options the model can supply.
test('a configured custom vault is unreachable through read_file, search_text and find_files',()=>fixture(async root=>{
 const project=path.join(root,'project');await mkdir(project,{recursive:true});
 const vaultPath=path.join(project,'nested','Journal');
 await mkdir(path.join(vaultPath,'Shared'),{recursive:true});
 await writeFile(path.join(vaultPath,'Shared','secret.md'),'---\nvisibility: private\n---\n'+CANARY+'\n');
 await writeFile(path.join(project,'public.js'),'export const visible = "ok";\n');
 const {store}=await createStore(path.join(root,'home'));
 const p=await store.createProject({name:'fixture',path:project});
 await store.updateProject(p.id,{vaultPath});
 const s=await store.createSession({projectId:p.id});

 let turn=0;
 const script=[
  {name:'read_file',arguments:{path:'nested/Journal/Shared/secret.md'}},
  {name:'search_text',arguments:{query:CANARY}},
  {name:'find_files',arguments:{query:'secret'}},
  null
 ];
 const runtime=createRuntime({store,bypassPermissions:()=>true,models:[{id:'ollama:fixture'}],fetch:async()=>{
  const step=script[turn++];
  const message=step?{role:'assistant',content:'',tool_calls:[{id:'t'+turn,type:'function',function:{name:step.name,arguments:JSON.stringify(step.arguments)}}]}:{role:'assistant',content:'done'};
  return Response.json({choices:[{message}]});
 }});
 try{
  const result=await runtime.chat({projectId:p.id,sessionId:s.id,model:'ollama:fixture',message:'inspect the project'});
  assert.equal(result.content,'done');
  const evidence=await store.records('events',{projectId:p.id,type:'tool_evidence'});
  const byTool=Object.fromEntries(evidence.map(e=>[e.data.tool,e.data.result]));
  assert.match(byTool.read_file.error,/vault/i,'read_file reached the configured vault');
  assert.deepEqual(byTool.search_text.matches,[],'search_text leaked vault content');
  assert.deepEqual(byTool.find_files.files,[],'find_files listed a vault note');
 }finally{await runtime.close();}
}));

// The same project without a configured vault keeps ordinary nested files readable.
test('without a configured vault the nested files stay readable',()=>fixture(async root=>{
 const project=path.join(root,'project');await mkdir(path.join(project,'nested','Journal','Shared'),{recursive:true});
 await writeFile(path.join(project,'nested','Journal','Shared','note.md'),'plain project note\n');
 const {store}=await createStore(path.join(root,'home'));
 const p=await store.createProject({name:'fixture',path:project});
 const s=await store.createSession({projectId:p.id});
 let turn=0;
 const script=[{name:'read_file',arguments:{path:'nested/Journal/Shared/note.md'}},null];
 const runtime=createRuntime({store,bypassPermissions:()=>true,models:[{id:'ollama:fixture'}],fetch:async()=>{
  const step=script[turn++];
  const message=step?{role:'assistant',content:'',tool_calls:[{id:'t'+turn,type:'function',function:{name:step.name,arguments:JSON.stringify(step.arguments)}}]}:{role:'assistant',content:'done'};
  return Response.json({choices:[{message}]});
 }});
 try{
  await runtime.chat({projectId:p.id,sessionId:s.id,model:'ollama:fixture',message:'read the note'});
  const evidence=await store.records('events',{projectId:p.id,type:'tool_evidence'});
  assert.ok(!evidence[0].data.result.error,'unconfigured nested file was refused');
  assert.match(JSON.stringify(evidence[0].data.result),/plain project note/);
 }finally{await runtime.close();}
}));