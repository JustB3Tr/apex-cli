import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {spawn} from 'node:child_process';
import {fileReadSnapshot,filePatch} from '../server/runtime/files.js';import {digest} from '../server/safe-content.js';import {createStore} from '../server/store.js';import {createRuntime} from '../server/runtime/index.js';
import {attention} from '../server/attention.js';import {autoPermission} from '../cli/permissions.js';import {parseArgs} from '../cli/main.js';
const call=(name,args)=>({id:name+Math.random(),type:'function',function:{name,arguments:JSON.stringify(args)}});
const reply=(content='',calls)=>({choices:[{message:{role:'assistant',content,...(calls?{tool_calls:calls}:{})}}],usage:{prompt_tokens:20,completion_tokens:5,cost:0}});
async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-autonomy-'));try{await mkdir(path.join(root,'project'));const {store}=await createStore(path.join(root,'state')),project=await store.createProject({name:'Autonomy fixture',path:path.join(root,'project')}),session=await store.createSession({projectId:project.id});await fn({root,store,project,session});}finally{await rm(root,{recursive:true,force:true});}}
test('full read supplies the exact raw hash for a guarded edit and rejects intervening user changes',()=>fixture(async({project})=>{
 const raw=Buffer.from('\ufeff// 🦊\r\nexport const answer = 1;\r\n');await writeFile(path.join(project.path,'value.js'),raw);const snapshot=await fileReadSnapshot(project.path,'value.js');assert.equal(snapshot.sourceSHA256,digest(raw));assert.equal(snapshot.content,raw.toString('utf8'));assert.equal(snapshot.truncated,false);
 await filePatch(project.path,'value.js',{expectedHash:snapshot.sourceSHA256,replacements:[{oldText:'answer = 1',newText:'answer = 2'}]});
 await writeFile(path.join(project.path,'value.js'),'user edit');await assert.rejects(filePatch(project.path,'value.js',{expectedHash:snapshot.sourceSHA256,replacements:[{oldText:'answer = 1',newText:'answer = 3'}]}),e=>e.code==='SOURCE_HASH_MISMATCH'&&/read_file/.test(e.recovery));assert.equal(await readFile(path.join(project.path,'value.js'),'utf8'),'user edit');
}));
test('escaped and truncated read results remain valid structured data with a full-source hash',()=>fixture(async({project})=>{
 const raw=Buffer.from(('\\\t\r\n').repeat(20000));await writeFile(path.join(project.path,'escaped.txt'),raw);const snapshot=await fileReadSnapshot(project.path,'escaped.txt');assert.equal(snapshot.truncated,true);assert.equal(snapshot.sourceSHA256,digest(raw));assert.ok(JSON.stringify(snapshot).length<=50000);assert.equal(JSON.parse(JSON.stringify(snapshot).slice(0,60000)).bytes,raw.length);
}));
test('preapproved prompt does not bypass a denied runtime tool action',()=>fixture(async({store,project,session})=>{
 let runtime,posts=0,approvals=0;runtime=createRuntime({store,preapprovedTools:true,models:[{id:'ollama:fixture'}],emit:e=>{if(e.type==='approval'){approvals++;void runtime.approve({id:e.id,approved:false});}},fetch:async(url,options)=>{const body=JSON.parse(options.body);assert.match(body.messages[0].content,/ONE-SHOT TOOL APPROVAL/);posts++;return Response.json(posts===1?reply('',[call('write_file',{path:'denied.txt',content:'no'})]):reply('The runtime denied the action.'));}});
 try{const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'Edit source',model:'ollama:fixture',mode:'build'});assert.equal(approvals,1);assert.ok(!result.error);await assert.rejects(readFile(path.join(project.path,'denied.txt')),{code:'ENOENT'});}finally{await runtime.close();}
}));
test('explicit bypass skips prompts and batching, records the decision, and leaves Plan enforced',()=>fixture(async({store,project,session})=>{
 assert.equal(parseArgs(['--bypass-permissions']).bypassPermissions,true);
 assert.equal((await autoPermission({mode:'plan',permissions:'bypass'})).decision,'deny');
 await attention(store).configure(project.id,'batch');let posts=0,approvalEvents=0;
 const runtime=createRuntime({store,bypassPermissions:({sessionId})=>sessionId===session.id,models:[{id:'ollama:fixture'}],emit:e=>{if(e.type==='approval')approvalEvents++;},fetch:async(url,options)=>{const body=JSON.parse(options.body);posts++;if(posts===1){assert.match(body.messages[0].content,/BYPASS PERMISSIONS/);return Response.json(reply('',[call('write_file',{path:'allowed.js',content:'const value = 1;\n'})]));}return Response.json(reply('Done'));}});
 try{const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'Write source',model:'ollama:fixture',mode:'build'});assert.ok(!result.parked&&!result.error);assert.equal(approvalEvents,0);assert.equal(await readFile(path.join(project.path,'allowed.js'),'utf8'),'const value = 1;\n');const decisions=await store.records('events',{type:'permission_decision'});assert.equal(decisions[0].data.policy,'bypass');assert.equal((await attention(store).list(project.id)).length,0);}finally{await runtime.close();}
 let planPosts=0;const plan=createRuntime({store,bypassPermissions:()=>true,models:[{id:'ollama:fixture'}],fetch:async()=>Response.json(++planPosts===1?reply('',[call('write_file',{path:'blocked.js',content:'bad'})]):reply('Plan only'))});
 try{await plan.chat({projectId:project.id,sessionId:session.id,message:'Inspect',model:'ollama:fixture',mode:'plan'});await assert.rejects(readFile(path.join(project.path,'blocked.js')),{code:'ENOENT'});}finally{await plan.close();}
}));
test('one-shot approve performs read/hash/patch/check through real CLI; genuine questions exit parked',()=>fixture(async({root,store,project})=>{
 await writeFile(path.join(project.path,'value.js'),'const answer = 1;\n');let questions=false,posts=0,bypass=false;
 const server=http.createServer(async(req,res)=>{res.setHeader('content-type','application/json');if(req.method==='GET'){res.end(JSON.stringify({data:[{id:'fixture'}]}));return;}let raw='';for await(const b of req)raw+=b;const body=JSON.parse(raw);posts++;assert.match(body.messages[0].content,bypass?/BYPASS PERMISSIONS/:/ONE-SHOT TOOL APPROVAL/);
  let response;if(questions)response=reply('',[call('ask_user',{question:'Which public output format is required, JSON or CSV?'})]);
  else{const tools=body.messages.filter(m=>m.role==='tool');if(!tools.length)response=reply('',[call('read_file',{path:'value.js'})]);else if(tools.length===1){const snapshot=JSON.parse(tools[0].content);assert.equal(snapshot.sourceSHA256,digest('const answer = 1;\n'));response=reply('',[call('patch_file',{path:'value.js',expectedHash:snapshot.sourceSHA256,replacements:[{oldText:'answer = 1',newText:'answer = 2'}]})]);}else if(tools.length===2)response=reply('',[call('run_shell',{command:'node --check value.js',reason:'Verify the changed JavaScript syntax'})]);else response=reply('Changed source and verified node --check.');}
  res.end(JSON.stringify(response));});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 await store.writeSettings({streaming:false,onboardingVersion:3,providers:{fixture:{name:'Fixture',baseURL:'http://127.0.0.1:'+server.address().port+'/v1',keyEnv:'FIXTURE_API_KEY',protocol:'openai-compatible',custom:true}},modelPrices:{'fixture:fixture':{inputPerMillion:0,outputPerMillion:0}}});
 const run=()=>new Promise((resolve,reject)=>{const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/KEY|TOKEN|SECRET|PASSWORD|APEX|_BASE_URL|NODE_OPTIONS/i.test(k)));Object.assign(env,{NODE_TLS_REJECT_UNAUTHORIZED:'1',FIXTURE_API_KEY:'fixture-no-remote-key'});const child=spawn(process.execPath,['bin/apex.js',project.path,'--home',store.home,'--model','fixture:fixture','--mode','build',bypass?'--bypass-permissions':'--approve','--json','-p','Implement the requested source change and verify it.'],{cwd:process.cwd(),env,windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);child.on('error',reject);child.on('exit',code=>resolve({code,stdout,stderr}));});
 try{const edited=await run();assert.equal(edited.code,0,edited.stderr);assert.equal(await readFile(path.join(project.path,'value.js'),'utf8'),'const answer = 2;\n');assert.match(edited.stdout,/verified/);assert.equal(posts,4);questions=true;const parked=await run();assert.equal(parked.code,2,parked.stderr);assert.equal(JSON.parse(parked.stdout.trim()).parked,true);assert.equal(posts,5);
 bypass=true;questions=false;await writeFile(path.join(project.path,'value.js'),'const answer = 1;\n');const bypassed=await run();assert.equal(bypassed.code,0,bypassed.stderr);assert.equal(await readFile(path.join(project.path,'value.js'),'utf8'),'const answer = 2;\n');questions=true;const bypassQuestion=await run();assert.equal(bypassQuestion.code,2,bypassQuestion.stderr);assert.equal(JSON.parse(bypassQuestion.stdout.trim()).parked,true);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}));


test('unsupported saved-file claim gets one bounded evidence recovery and can produce the actual file',()=>fixture(async({store,project,session})=>{
 let posts=0;
 const runtime=createRuntime({store,bypassPermissions:()=>true,models:[{id:'ollama:fixture'}],fetch:async(url,init)=>{
  posts++;const body=JSON.parse(init.body);
  if(posts===1)return Response.json(reply('I created answers.json.'));
  if(posts===2){assert.match(JSON.stringify(body),/no recorded edit or shell execution evidence/);return Response.json(reply('',[call('write_file',{path:'answers.json',content:'{"answer":42}\n'})]));}
  return Response.json(reply('Saved the requested answer.'));
 }});
 try{const result=await runtime.chat({projectId:project.id,sessionId:session.id,message:'Save the number 42 in answers.json',model:'ollama:fixture',mode:'build'});assert.equal(posts,3);assert.equal(result.error,undefined);assert.deepEqual(JSON.parse(await readFile(path.join(project.path,'answers.json'),'utf8')),{answer:42});assert.equal((await store.records('events',{type:'artifact_claim_recovery'})).length,1);}finally{await runtime.close();}
}));


test('real CLI prints one aggregate usage summary after the full tool workflow',()=>fixture(async({root,store,project})=>{
 const brokenSkill=path.join(project.path,'.claude','skills','broken');await mkdir(brokenSkill,{recursive:true});await writeFile(path.join(brokenSkill,'SKILL.md'),'---\nname: broken\n---\nMissing description');
 let posts=0;const server=http.createServer(async(req,res)=>{if(req.method==='GET'){res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'fixture'}]}));return;}for await(const b of req){}posts++;res.setHeader('content-type','application/json');res.end(JSON.stringify(posts===1?reply('',[call('write_file',{path:'one.txt',content:'one'}),call('write_file',{path:'two.txt',content:'two'})]):reply('Finished both files.')));});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{await store.writeSettings({streaming:false,onboardingVersion:3,providers:{fixture:{name:'Fixture',baseURL:'http://127.0.0.1:'+server.address().port+'/v1',keyEnv:'FIXTURE_API_KEY',protocol:'openai-compatible',custom:true}},modelPrices:{'fixture:fixture':{inputPerMillion:0,outputPerMillion:0}}});
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/KEY|TOKEN|SECRET|PASSWORD|APEX|_BASE_URL|NODE_OPTIONS/i.test(k)));env.FIXTURE_API_KEY='local-fixture';
 const r=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['bin/apex.js',project.path,'--home',store.home,'--model','fixture:fixture','--approve','-p','Create both requested files.'],{cwd:process.cwd(),env,windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);child.on('error',reject);child.on('exit',code=>resolve({code,stdout,stderr}));});
 assert.equal(r.code,0,r.stderr);assert.equal((await store.records('events',{type:'skill_skipped'})).length,1);assert.equal(posts,2);assert.equal(await readFile(path.join(project.path,'two.txt'),'utf8'),'two');assert.equal((r.stdout.match(/40 in \/ 10 out/g)||[]).length,1,r.stdout);assert.ok(r.stdout.indexOf('40 in / 10 out')>r.stdout.indexOf('Finished both files.'));assert.doesNotMatch(r.stdout,/tokens 20 in/);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}));
