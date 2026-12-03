import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,access,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../server/store.js';
import {createRuntime} from '../server/runtime/index.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-cancel-batch-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

// A cancel that lands between two tool calls in one batch must stop the second
// tool from running. The runtime checks the abort signal at the top of the loop.
test('cancelling mid-batch prevents the remaining tool calls from executing',()=>scratch(async root=>{
 const project=path.join(root,'project');await mkdir(project,{recursive:true});
 const {store}=await createStore(path.join(root,'home'));
 const p=await store.createProject({name:'P',path:project});
 const s=await store.createSession({projectId:p.id});
 const external=new AbortController();
 let activities=0;
 const runtime=createRuntime({store,bypassPermissions:()=>true,models:[{id:'ollama:fixture'}],emit:event=>{
  // The 'tool' event fires after a tool completes, before the next loop
  // iteration. Aborting here must stop the second tool from running.
  if(event.type==='tool'&&activities++===0)external.abort();
 },fetch:async()=>Response.json({choices:[{message:{role:'assistant',content:'',tool_calls:[
  {id:'a',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'first.txt',content:'first'})}},
  {id:'b',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'second.txt',content:'second'})}}
 ]}}]})});
 try{
  const result=await runtime.chat({projectId:p.id,sessionId:s.id,model:'ollama:fixture',message:'write two files',signal:external.signal});
  assert.match(result.error||'',/Cancelled/,'turn did not report cancellation');
  await access(path.join(project,'first.txt'));
  await assert.rejects(()=>access(path.join(project,'second.txt')),/ENOENT/,'second tool ran after cancellation');
  const evidence=await store.records('events',{projectId:p.id,type:'tool_evidence'});
  assert.equal(evidence.filter(e=>e.data.tool==='write_file').length,1,'more than one write_file executed');
 }finally{await runtime.close();}
}));