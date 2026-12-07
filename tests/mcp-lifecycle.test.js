import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createMcpManager} from '../server/runtime/mcp.js';
import {createRuntime} from '../server/runtime/index.js';
import {createStore} from '../server/store.js';
import {extensionCommands} from '../cli/extension-commands.js';

const fixture=fileURLToPath(new URL('./fixtures/mcp-server.cjs',import.meta.url));
async function scratch(fn){const home=await mkdtemp(path.join(os.tmpdir(),'apex-mcp-life-'));try{return await fn(home);}finally{await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:50});}}

test('a server that advertises one tool name twice never enters the catalogue',()=>scratch(async home=>{
 const manager=createMcpManager(home);
 try{
  const config=await manager.add({name:'dupe',type:'stdio',command:process.execPath,args:[fixture,'duplicate']});
  await assert.rejects(()=>manager.connect(config.id),/Duplicate advertised tool name dup/);
  assert.deepEqual(manager.tools(),[]);
 }finally{await manager.close();}
}));

test('a closed transport rejects the pending call and permits a new connection',()=>scratch(async home=>{
 const manager=createMcpManager(home);
 try{
  const config=await manager.add({name:'alive',type:'stdio',command:process.execPath,args:[fixture,'crash']});
  const first=await manager.connect(config.id);
  assert.deepEqual(first.tools.map(t=>t.name),['alive']);
  await assert.rejects(Promise.race([
   manager.call(config.id,'alive',{}),
   delay(3000,undefined,{ref:false}).then(()=>{throw Error('Pending call did not settle after disconnect');})
  ]),/Connection closed/i);
  assert.equal((await manager.list()).find(c=>c.id===config.id).connected,false);
  const second=await manager.connect(config.id);
  assert.notEqual(second,first);
  assert.deepEqual(second.tools.map(t=>t.name),['alive']);
 }finally{await manager.close();}
}));

test('the resource command validates before approval and caps oversized output',()=>scratch(async home=>{
 const {store}=await createStore(path.join(home,'state'));
 const project=await store.createProject({name:'Fixture',path:path.join(home,'project')});
 const session=await store.createSession({projectId:project.id});
 const approvals=[],printed=[];
 const runtime=createRuntime({store,emit:event=>{
  if(event.type!=='approval')return;
  approvals.push(event);
  void runtime.approve({id:event.id,approved:true});
 }});
 try{
  const config=await runtime.addMcp({name:'resources',type:'stdio',command:process.execPath,args:[fixture,'resources']});
  await runtime.connectMcp({id:config.id,sessionId:session.id});
  const command=extensionCommands({store,runtime,project:()=>project,session:()=>session,mode:()=> 'build',print:value=>printed.push(value)});
  const read=uri=>command('/mcp','read '+config.id+' '+uri);
  await assert.rejects(()=>read('fixture://resources/two words'),/URI contains whitespace/);
  await assert.rejects(()=>read(''),/Enter a resource URI/);
  assert.deepEqual(approvals.map(event=>event.tool),['mcp_connect']);
  const uri='fixture://resources/two%20words';
  await read(' '+uri+' ');
  assert.equal(approvals.at(-1).args.uri,uri);
  assert.deepEqual(JSON.parse(printed.at(-1)),{contents:[{uri,text:'Fixture resource'}]});
  await read('fixture://resources/large');
  const large=JSON.parse(printed.at(-1));
  assert.equal(large.truncated,true);
  assert.ok(large.bytes>256*1024);
  assert.match(large.preview,/Résumé/);
  assert.ok(Buffer.byteLength(JSON.stringify(large))<8192);
 }finally{await runtime.close();}
}));
