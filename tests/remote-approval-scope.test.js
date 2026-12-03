import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createStore} from '../server/store.js';
import {createRemoteHost,remoteClient} from '../server/remote.js';

async function waitFor(fn){const end=Date.now()+6000;while(Date.now()<end){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,20));}throw Error('Fixture timed out');}

function fixtureFetch(){return async(_url,opts)=>{const body=JSON.parse(opts.body),hasTool=body.messages.some(m=>m.role==='tool');return Response.json({choices:[{message:hasTool?{role:'assistant',content:'Fixture write completed.'}:{role:'assistant',content:'',tool_calls:[{id:'w1',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'secret-target.txt',content:'approved'})}}]}}]});};}

test('a paired viewer never receives pending tool arguments and can release its own device',async()=>{
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-remote-scope-'));
 let host;
 try{
  const {store}=await createStore(home),p=await store.createProject({name:'Fixture',path:path.join(home,'project')}),s=await store.createSession({projectId:p.id});
  host=await createRemoteHost({store,projectId:p.id,sessionId:s.id,model:'ollama:fixture',maxUSD:0,allowApprovals:true,runtimeOptions:{models:[{id:'ollama:fixture'}],fetch:fixtureFetch()}});
  const controller=remoteClient(host.endpoint);
  await controller.pair(host.pair().code,'Controller');
  const viewer=remoteClient(host.endpoint);
  const viewerPair=host.pair('viewer');
  await viewer.pair(viewerPair.code,'Viewer');

  const id=randomUUID();
  await controller.turn('Write the fixture file',{id,mode:'build'});
  const pending=await waitFor(async()=> (await controller.state()).approvals.find(a=>a.status==='pending'));

  // The controller sees the pending tool call with its arguments.
  assert.ok(JSON.stringify(await controller.state()).includes('secret-target.txt'),'controller should see the pending tool arguments');

  // The viewer's state must not carry approvals, because they contain raw tool args.
  const viewerState=await viewer.state();
  assert.deepEqual(viewerState.approvals,[]);
  assert.equal(JSON.stringify(viewerState).includes('secret-target.txt'),false,'viewer saw pending tool arguments');

  // A viewer must be able to leave on its own; before the fix this route was gated to controllers.
  await viewer.leave();
  await assert.rejects(()=>viewer.state(),/revoked/);
  await assert.rejects(()=>viewer.approve(pending.id,true),/revoked/);

  // Release the waiting approval so the host can shut down cleanly.
  await controller.approve(pending.id,true).catch(()=>{});
 }finally{await host?.close();await rm(home,{recursive:true,force:true});}
});

test('a controller still receives and can answer a pending approval',async()=>{
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-remote-ctrl-'));
 let host;
 try{
  const {store}=await createStore(home),p=await store.createProject({name:'Fixture',path:path.join(home,'project')}),s=await store.createSession({projectId:p.id});
  host=await createRemoteHost({store,projectId:p.id,sessionId:s.id,model:'ollama:fixture',maxUSD:0,allowApprovals:true,runtimeOptions:{models:[{id:'ollama:fixture'}],fetch:fixtureFetch()}});
  const controller=remoteClient(host.endpoint);
  await controller.pair(host.pair().code,'Controller');
  const id=randomUUID();
  await controller.turn('Write the fixture file',{id,mode:'build'});
  const pending=await waitFor(async()=> (await controller.state()).approvals.find(a=>a.status==='pending'));
  assert.equal(pending.tool,'write_file');
  await controller.approve(pending.id,true);
  await waitFor(async()=> (await controller.state()).turns.find(t=>t.id===id&&t.status==='complete'));
 }finally{await host?.close();await rm(home,{recursive:true,force:true});}
});
