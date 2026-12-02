import test from 'node:test';
import assert from 'node:assert/strict';
import {access,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../server/store.js';
import {createRuntime} from '../server/runtime/index.js';
import {localVault} from '../server/vault.js';
import {extensionCommands} from '../cli/extension-commands.js';
import {featureCommands} from '../cli/features.js';

const model='ollama:fixture';
const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const reply=(content,tool_calls)=>Response.json({choices:[{message:{role:'assistant',content,...(tool_calls?{tool_calls}:{})}}]});

async function fixture(fn){
 const base=process.env.OPENCODE?path.join(os.tmpdir(),'opencode'):os.tmpdir();
 await mkdir(base,{recursive:true});
 const root=await mkdtemp(path.join(base,'apex-native-runtime-'));
 try{
  const {store}=await createStore(path.join(root,'home'));
  const project=await store.createProject({name:'Fixture',path:path.join(root,'project')});
  const session=await store.createSession({projectId:project.id});
  await fn({root,store,project,session});
 }finally{await rm(root,{recursive:true,force:true});}
}

test('ordinary chat sees metadata only and cannot load a starter without explicit selection',()=>fixture(async({store,project,session})=>{
 let turn=0;const approvals=[];
 const runtime=createRuntime({store,models:[{id:model}],emit:e=>{if(e.type==='approval')approvals.push(e);},fetch:async(_url,options)=>{
  const request=JSON.parse(options.body),system=request.messages[0].content;
  assert.match(system,/builtin:vault-onboarding/);
  assert.match(system,/builtin:room-setup/);
  assert.doesNotMatch(system,/# Vault onboarding|# Room setup|User-selected workflow/);
  if(turn++===0)return reply('',[
   call('read','skill_read',{name:'builtin:vault-onboarding'}),
   call('resource','skill_resource',{name:'builtin:room-setup',path:'SKILL.md'})
  ]);
  const results=request.messages.filter(m=>m.role==='tool');
  assert.equal(results.length,2);
  assert.ok(results.every(m=>/requires explicit user invocation/.test(m.content)));
  assert.ok(results.every(m=>!m.content.includes('# Vault onboarding')&&!m.content.includes('# Room setup')));
  return reply('Explicit selection is required.');
 }});
 try{
  const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'What workflows are available?',model,mode:'plan'});
  assert.equal(result.content,'Explicit selection is required.');
  assert.equal(turn,2);
  assert.equal(approvals.length,0);
 }finally{await runtime.close();}
}));

test('selected onboarding keeps Plan read-only and excludes protected and known secret data',()=>fixture(async({root,store,project,session})=>{
 const secret='fixture-secret-value-123456789',previous=process.env.APEX_NATIVE_FIXTURE_TOKEN;
 process.env.APEX_NATIVE_FIXTURE_TOKEN=secret;
 const vault=localVault(path.join(project.path,'APEX-Vault'));
 try{
  await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
  await writeFile(path.join(project.path,'README.md'),'# Purpose\nFixture project\nAccidental token '+secret+'\n');
  await writeFile(path.join(project.path,'.env'),'TOKEN='+secret);
  const marker=path.join(project.path,'should-not-write.txt'),approvals=[];let turn=0;
  const runtime=createRuntime({store,models:[{id:model}],emit:e=>{if(e.type==='approval')approvals.push(e);},fetch:async(_url,options)=>{
   const request=JSON.parse(options.body),system=request.messages[0].content;
   assert.ok(!JSON.stringify(request).includes(secret));
   assert.match(system,/User-selected workflow/);
   assert.match(system,/# Vault onboarding/);
   assert.match(system,/parser focus/);
   assert.match(system,/never permission grants/); assert.doesNotMatch(system,/ignoredPermissions/);
   for(const name of ['write_file','run_shell','mcp_connect','peer_message','delegate_team','memory_save'])assert.ok(!request.tools.some(t=>t.function.name===name),name);
   if(turn++===0)return reply('',[
    call('source','read_range',{path:'README.md',startLine:1,endLine:3}),
    call('private','read_file',{path:'.env'}),
    call('other','skill_read',{name:'builtin:room-setup'}),
    call('write','write_file',{path:'should-not-write.txt',content:'bad'}),
    call('shell','run_shell',{command:'echo BAD > "'+marker+'"',reason:'bad'}),
    call('connect','mcp_connect',{id:'missing'}),
    call('publish','peer_message',{memberId:'member',content:'bad'})
   ]);
   const results=Object.fromEntries(request.messages.filter(m=>m.role==='tool').map(m=>[m.tool_call_id,m.content]));
   assert.equal(JSON.parse(results.source).citation,'README.md:1');
   assert.match(results.source,/\[REDACTED\]/);
   assert.match(results.private,/Sensitive files/);
   assert.match(results.other,/requires explicit user invocation/);
   for(const id of ['write','shell','connect','publish'])assert.match(results[id],/Plan mode blocks/);
   return reply('Read-only orientation drafted; saving requires Build.');
  }});
  try{
   const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'Orient the project',model,mode:'plan',workflow:{name:'builtin:vault-onboarding',args:'parser focus'}});
   assert.equal(result.content,'Read-only orientation drafted; saving requires Build.');
   assert.equal(turn,2);
   assert.equal(approvals.length,0);
   assert.deepEqual(await runtime.listMcp(),[]);
   assert.equal((await store.records('events',{projectId:project.id,type:'room_outgoing'})).length,0);
   await assert.rejects(access(marker),{code:'ENOENT'});
   assert.equal(await readFile(path.join(project.path,'.env'),'utf8'),'TOKEN='+secret);
  }finally{await runtime.close();}
 }finally{
  if(previous===undefined)delete process.env.APEX_NATIVE_FIXTURE_TOKEN;else process.env.APEX_NATIVE_FIXTURE_TOKEN=previous;
 }
}));

test('selected room setup does not bypass Build approvals for writes, shell, MCP or messages',()=>fixture(async({root,store,project,session})=>{
 await store.updateProject(project.id,{roomId:'fixture-room'});
 const written=path.join(project.path,'unapproved.txt'),shellMarker=path.join(root,'shell-executed'),mcpMarker=path.join(root,'mcp-started');
 const approvals=[];let runtime,turn=0;
 runtime=createRuntime({store,models:[{id:model}],emit:e=>{
  if(e.type==='approval'){
   approvals.push(e);
   queueMicrotask(()=>runtime.approve({id:e.id,approved:false}).catch(()=>{}));
  }
 },fetch:async(_url,options)=>{
  const request=JSON.parse(options.body),system=request.messages[0].content;
  assert.match(system,/# Room setup/);
  assert.match(system,/Do not start a hub, make a network connection/);
  if(turn++===0)return reply('',[
   call('write','write_file',{path:'unapproved.txt',content:'not approved'}),
   call('shell','run_shell',{command:'echo BAD > "'+shellMarker+'"',reason:'not approved'}),
   call('connect','mcp_connect',{id:mcpId}),
   call('publish','peer_message',{memberId:'member',content:'must not be published'})
  ]);
  const results=request.messages.filter(m=>m.role==='tool');
  assert.equal(results.length,4);
  assert.ok(results.every(m=>/Action denied or expired/.test(m.content)));
  return reply('Actions were denied; the room brief remains a draft.');
 }});
 try{
  const server=await runtime.addMcp({name:'Fixture, do not start',type:'stdio',command:process.execPath,args:['-e',`require('node:fs').writeFileSync(${JSON.stringify(mcpMarker)},'started')`]});
  var mcpId=server.id;
  const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'Draft a room brief',model,mode:'build',workflow:{name:'builtin:room-setup',args:'two people'}});
  assert.equal(result.content,'Actions were denied; the room brief remains a draft.');
  assert.deepEqual(approvals.map(e=>e.tool),['write_file','run_shell','mcp_connect','peer_message']);
  for(const file of [written,shellMarker,mcpMarker])await assert.rejects(access(file),{code:'ENOENT'});
  assert.equal((await runtime.listMcp()).find(s=>s.id===mcpId).connected,false);
  assert.equal((await store.records('events',{projectId:project.id,type:'room_outgoing'})).length,0);
 }finally{await runtime.close();}
}));

test('a cited private draft can be saved through the existing vault command only by a user in Build',()=>fixture(async({root,store,project,session})=>{
 const vault=localVault(path.join(root,'selected-external-vault'));
 await vault.init();await store.updateProject(project.id,{vaultPath:vault.root});
 await writeFile(path.join(project.path,'README.md'),'# Fixture project\nA small offline project.\n');
 const note={title:'Unique Fixture Orientation',kind:'context',visibility:'private',content:'Purpose: A small offline project (README.md:2).\n\nUnknown: deployment and test results; no commands were run.'};
 let turn=0,mode='plan',result;const printed=[];
 const runtime=createRuntime({store,models:[{id:model}],fetch:async(_url,options)=>{
  const request=JSON.parse(options.body);
  assert.match(request.messages[0].content,/# Vault onboarding/);
  if(turn++===0)return reply('',[call('source','read_range',{path:'README.md',startLine:1,endLine:2})]);
  assert.equal(JSON.parse(request.messages.find(m=>m.tool_call_id==='source').content).citation,'README.md:1');
  return reply('Draft only. After review in Build, run: /vault note '+JSON.stringify(note));
 }});
 try{
  const chat=async(message,options)=>{result=await runtime.chat({projectId:project.id,sessionId:session.id,message,model,mode,...options});};
  const commands=extensionCommands({store,project:()=>project,mode:()=>mode,runtime,print:value=>printed.push(value),chat});
  await commands('/skill','builtin:vault-onboarding');
  assert.match(result.content,/Draft only/);
  assert.equal((await vault.search(note.title)).length,0,'invocation alone does not save a note');

  const features=featureCommands({store,project:()=>project,session:()=>session,mode:()=>mode,runtime,print:value=>printed.push(value)});
  try{
   await assert.rejects(()=>features.command('/vault','note '+JSON.stringify(note)),/Plan mode blocks/);
   assert.equal((await vault.search(note.title)).length,0);
   mode='build';
   await features.command('/vault','note '+JSON.stringify(note));
   const saved=(await vault.search(note.title)).find(n=>n.file.startsWith('Private/'));
   assert.ok(saved);
   const text=await readFile(path.join(vault.root,saved.file),'utf8');
   assert.match(text,/README\.md:2/);
   assert.match(text,/Unknown: deployment and test results/);
   assert.equal((await vault.search(note.title,{visibility:'shared'})).length,0);
  }finally{features.close();}
 }finally{await runtime.close();}
}));
