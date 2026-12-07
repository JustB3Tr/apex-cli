import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRuntime} from '../server/runtime/index.js';
import {createStore} from '../server/store.js';
import {customProvider} from '../server/runtime/providers.js';

async function fixture(fetch,settings={},models=[{id:'company:fixture',inputPrice:1e-7,outputPrice:2e-7}]){
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-ph-')),previous=process.env.APEX_ALLOW_UNPRICED;delete process.env.APEX_ALLOW_UNPRICED;
 const {store}=await createStore(path.join(home,'state')),project=await store.createProject({name:'Fixture',path:path.join(home,'project')}),session=await store.createSession({projectId:project.id});
 await store.writeSettings({providers:{company:customProvider('company','https://company.example/v1','COMPANY_FIXTURE_KEY')},...settings});
 const runtime=createRuntime({store,getCredential:async()=> 'fake-key-no-inference',models,fetch});
 return {home,store,project,session,runtime,restore:()=>{if(previous!==undefined)process.env.APEX_ALLOW_UNPRICED=previous;}};
}
const chat=(f,message='test')=>f.runtime.chat({projectId:f.project.id,sessionId:f.session.id,message,model:'company:fixture'});

test('a rejected API key explains how to fix it',async()=>{
 let sends=0;const f=await fixture(async()=>{sends++;return new Response('{"error":{"message":"invalid api key"}}',{status:401,headers:{'content-type':'application/json'}});});
 try{const result=await chat(f);assert.match(result.error,/HTTP 401/);assert.match(result.error,/rejected the API key or access/);assert.match(result.error,/\/login/);assert.equal(sends,1);}
 finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

test('a provider 5xx settles billing as unknown, sends once, and reports the status',async()=>{
 let sends=0;const f=await fixture(async()=>{sends++;return new Response('{"error":{"message":"upstream boom"}}',{status:500,headers:{'content-type':'application/json'}});});
 try{const result=await chat(f);assert.match(result.error,/HTTP 500/);assert.match(result.error,/upstream boom/);assert.equal(sends,1);assert.ok(result.category&&result.category!=='cancelled');}
 finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

test('provider 429 surfaces Retry-After without an automatic retry',async()=>{
 let sends=0;const f=await fixture(async()=>{sends++;return new Response('',{status:429,headers:{'retry-after':'120'}});});
 try{const result=await chat(f);assert.match(result.error,/HTTP 429/);assert.match(result.error,/Retry after ~120 seconds/);assert.equal(sends,1);}
 finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

test('a non-apex provider error body is surfaced to the user',async()=>{
 const f=await fixture(async()=> new Response(JSON.stringify({error:{message:'quota exceeded for account'}}),{status:400,headers:{'content-type':'application/json'}}));
 try{const result=await chat(f);assert.match(result.error,/HTTP 400/);assert.match(result.error,/quota exceeded for account/);}
 finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

test('an HTML 200 response becomes a clean invalid-JSON failure without leaking the body',async()=>{
 const f=await fixture(async()=> new Response('<html><body>not json</body></html>',{status:200,headers:{'content-type':'text/html'}}));
 try{const result=await chat(f);assert.match(result.error,/not valid JSON/i);assert.ok(!result.error.includes('<html>'));}
 finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

test('a request timeout is reported distinctly from a user cancellation',async()=>{
 const f=await fixture(async(url,options)=> new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(new DOMException('aborted','TimeoutError')));}),{requestTimeoutMs:1000});
 try{const result=await chat(f);assert.match(result.error,/timed out after 1s/i);assert.notEqual(result.category,'cancelled');}
 finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

// The provider used the key and passed the work, but quoted no cost: the job must
// not be left 'needs_attention' or the next turn of the same chat is refused and a
// working setup is reported to the person as 'APEX stopped: Job is needs_attention'.
test('a provider that omits cost settles as unknown yet the turn still completes',async()=>{
 let posts=0;const f=await fixture(async()=>{
  posts++;
  return posts===1
   ? Response.json({choices:[{message:{role:'assistant',content:'',tool_calls:[{id:'t1',type:'function',function:{name:'list_files',arguments:'{"path":"."}'}}]}}],usage:{prompt_tokens:7,completion_tokens:4}})
   : Response.json({choices:[{message:{role:'assistant',content:'Verified listing.'}}],usage:{prompt_tokens:7,completion_tokens:4}});
 });
 try{const result=await chat(f);
  assert.equal(posts,2,result.error||'stopped before the second request');
  assert.equal(result.content,'Verified listing.','a working provider is not reported as stopped');
  assert.equal(posts,2,'the tool result was sent back to the provider');
  const state=await f.store.record('jobs',result.jobId);
  assert.notEqual(state.status,'needs_attention','the job is not parked on a settled cost');
  const [request]=await f.store.records('requests',{jobId:result.jobId});
  assert.equal(request.state,'unknown','the unnamed cost is left for /usage reconcile');
 }finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

test('an unreachable model catalog no longer masquerades as a pricing error',async()=>{
 let sends=0;const f=await fixture(async()=>{sends++;return new Response('nope',{status:500});}, {},null);
 // The person has to know which endpoint to check; a bare 'unreachable' sends
 // them hunting through every provider they configured.
 try{const result=await chat(f);assert.match(result.error,/catalog unreachable/i);assert.match(result.error,/company/,'the failing provider is named');assert.doesNotMatch(result.error,/Price unavailable/);assert.ok(sends<=1,'only the catalog probe, never a paid request');}
 finally{await f.runtime.close();f.restore();await rm(f.home,{recursive:true,force:true});}
});

test('a failed catalog for one provider does not mask pricing for another',async()=>{
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-ph-multi-')),previous=process.env.APEX_ALLOW_UNPRICED;delete process.env.APEX_ALLOW_UNPRICED;
 try{
  const {store}=await createStore(path.join(home,'state')),project=await store.createProject({name:'Fixture',path:path.join(home,'project')}),session=await store.createSession({projectId:project.id});
  await store.writeSettings({providers:{company:customProvider('company','https://company.example/v1','COMPANY_FIXTURE_KEY'),other:customProvider('other','https://other.example/v1','OTHER_FIXTURE_KEY')}});
  let fetches=0;
  const fetch=async url=>{fetches++;if(String(url).includes('company.example'))return new Response('boom',{status:500});if(String(url).includes('other.example'))return Response.json({data:[{id:'fixture'}]});return Response.json({data:[]});};
  const runtime=createRuntime({store,getCredential:async()=> 'fake-key-no-inference',fetch});
  try{
   await runtime.listModels('company');
   const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'test',model:'other:fixture'});
   assert.match(result.error,/Price unavailable/);
   assert.doesNotMatch(result.error,/catalog unreachable/);
   assert.equal(fetches,2,'two catalog probes, no paid inference');
  }finally{await runtime.close();}
 }finally{if(previous!==undefined)process.env.APEX_ALLOW_UNPRICED=previous;await rm(home,{recursive:true,force:true});}
});