import {checkProgress} from '../server/runtime/progress.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,access,readFile,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../server/store.js';
import {createRuntime} from '../server/runtime/index.js';
import {initRepo,saveRepo,git,reconcileTeamIntegration} from '../server/git-project.js';
import {readTeamSource} from '../server/team-review.js';
import {filePatch,fileReadSnapshot} from '../server/runtime/files.js';

const local=[{id:'ollama:fixture',inputPrice:0,outputPrice:0}];
const reply=message=>Response.json({choices:[{message:{role:'assistant',...message}}],usage:{prompt_tokens:10,completion_tokens:10}});
const call=(name,args,id=name)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-benchmark-repairs-'));try{const {store}=await createStore(path.join(root,'home')),project=await store.createProject({name:'Fixture',path:path.join(root,'code')}),session=await store.createSession({projectId:project.id});await store.writeSettings({vaultPreference:'disabled'});await writeFile(path.join(project.path,'README.md'),'Fixture');await initRepo(project.path);await saveRepo(project.path,'baseline');await fn({root,store,project,session});}finally{await rm(root,{recursive:true,force:true});}}

test('team reviewer reads committed scoped source and command evidence without opening private worktrees',()=>fixture(async({store,project,session})=>{
 let reviewReads=0;const workers=new Map();
 const rt=createRuntime({store,models:local,bypassPermissions:()=>true,fetch:async(url,opts)=>{
  const body=JSON.parse(opts.body),system=body.messages[0].content,worker=system.match(/Assigned agent: ([^.]+)\./)?.[1];
  if(worker){const count=workers.get(worker)||0;workers.set(worker,count+1);return count===0?reply({tool_calls:[call('write_file',{path:worker+'.js',content:'export const name = '+JSON.stringify(worker)+';\n'})]}):reply({content:'Implemented; no tests run'});}
  assert.deepEqual(body.tools.map(t=>t.function.name).sort(),['team_read_file','team_status']);
  assert.match(JSON.stringify(body.messages),/testReceipts/);
  if(reviewReads++===0){const agents=await store.listAgents(project.id);assert.equal(agents.length,2);return reply({tool_calls:agents.map((a,i)=>call('team_read_file',{agentId:a.id,path:a.name+'.js'},'read'+i))});}
  const receipts=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));assert.equal(receipts.length,2);assert.ok(receipts.every(r=>r.readOnly&&r.content.includes('export const name')));return reply({content:'Reviewed actual committed source; not independently executed'});
 }});
 try{const team=await rt.launchTeam({projectId:project.id,sessionId:session.id,goal:'Two modules',model:'ollama:fixture',agents:[{name:'Alpha',role:'Implement Alpha.js',scope:['Alpha.js']},{name:'Beta',role:'Implement Beta.js',scope:['Beta.js']}]});assert.equal(team.agents.length,2);assert.ok(team.agents.every(a=>a.status==='review_pending'));assert.match(team.review.content,/actual committed source/);assert.equal(reviewReads,2);
 const a=team.agents[0];await assert.rejects(()=>readTeamSource(project.path,team.agents,{agentId:a.id,path:'README.md'}),/outside/);await assert.rejects(()=>readTeamSource(project.path,team.agents,{agentId:a.id,path:a.name+'.js',startLine:0}),/1-400/);
 // Before integration, no worker may claim it has landed.
 assert.ok((await reconcileTeamIntegration(store,project.id)).every(a=>a.status==='review_pending'));
 await git(project.path,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','cherry-pick',a.commit]);let states=await reconcileTeamIntegration(store,project.id);assert.equal(states.find(r=>r.id===a.id).status,'integrated');assert.equal(states.find(r=>r.id!==a.id).status,'review_pending');assert.equal(states.find(r=>r.id===a.id).integrationEvidence,'equivalent cherry-picked patches');
 const b=team.agents[1];await git(project.path,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','merge','--no-edit',b.branch]);states=await reconcileTeamIntegration(store,project.id);assert.ok(states.every(r=>r.status==='integrated'));assert.equal(states.find(r=>r.id===b.id).integrationEvidence,'commit ancestry');
 }finally{await rt.close();}
}));

test('long productive tasks can exceed twenty turns and finish normally',()=>fixture(async({store,project,session})=>{
 await store.writeSettings({maxToolTurns:30});let n=0;const rt=createRuntime({store,models:local,fetch:async()=>++n<=22?reply({tool_calls:[call('read_file',{path:'README.md'},'read'+n)]}):reply({content:'Finished after verified reads'})});try{const r=await rt.chat({projectId:project.id,sessionId:session.id,model:'ollama:fixture',message:'Read repeatedly for this deterministic loop test'});assert.equal(r.error,undefined);assert.equal(n,23);}finally{await rt.close();}
}));

test('turn ceiling stays bounded, warns before stopping, and validates configuration',()=>fixture(async({store,project,session})=>{
 await store.writeSettings({maxToolTurns:3});let n=0;const rt=createRuntime({store,models:local,fetch:async()=>{n++;return reply({tool_calls:[call('read_file',{path:'README.md'},'r'+n)]});}});try{const r=await rt.chat({projectId:project.id,sessionId:session.id,model:'ollama:fixture',message:'Loop fixture'});assert.match(r.error,/Maximum tool turns/);assert.equal(n,3);const saved=await store.getSession(session.id);assert.equal(saved.messages.filter(m=>m.runtimeNotice==='turn_limit').length,1);await store.writeSettings({maxToolTurns:101});await assert.rejects(()=>rt.chat({projectId:project.id,sessionId:session.id,model:'ollama:fixture',message:'Invalid config'}),/1 to 100/);}finally{await rt.close();}
}));

test('missing patch hash returns actionable recovery without altering source',()=>fixture(async({project})=>{
 await assert.rejects(()=>filePatch(project.path,'README.md',{replacements:[{oldText:'Fixture',newText:'Changed'}]}),e=>e.code==='SOURCE_HASH_REQUIRED'&&e.recovery.includes('sourceSHA256'));
}));

test('team cancellation aborts both active workers and starts no reviewer request',()=>fixture(async({store,project,session})=>{
 const controller=new AbortController();let calls=0;
 const rt=createRuntime({store,models:local,fetch:async(url,opts)=>new Promise((resolve,reject)=>{
  calls++;opts.signal.addEventListener('abort',()=>reject(Error('Cancelled fixture request')),{once:true});if(calls===2)controller.abort();
 })});
 try{const result=await rt.launchTeam({projectId:project.id,sessionId:session.id,goal:'Cancellation fixture',model:'ollama:fixture',signal:controller.signal,agents:[{name:'A',scope:['a.js']},{name:'B',scope:['b.js']}]});assert.equal(result.cancelled,true);assert.equal(calls,2);assert.equal((await store.records('events',{projectId:project.id,type:'team_review'})).length,0);}finally{await rt.close();}
}));

test('final request is summary-only and hallucinated tools never execute or count as completion',()=>fixture(async({store,project,session})=>{
 await store.writeSettings({maxToolTurns:3});let n=0;
 const rt=createRuntime({store,models:local,bypassPermissions:()=>true,fetch:async(url,opts)=>{const body=JSON.parse(opts.body);n++;if(n===3){assert.equal(body.tools,undefined);return reply({content:'More work remains',tool_calls:[call('write_file',{path:'late.txt',content:'must not execute'})]});}return reply({tool_calls:[call('write_file',{path:'saved.txt',content:'saved version '+n},'write'+n)]});}});
 try{const result=await rt.chat({projectId:project.id,sessionId:session.id,model:'ollama:fixture',message:'Write a fixture'});assert.equal(n,3);assert.equal(result.category,'progress_limit');assert.equal(result.completionStatus,'incomplete');assert.match(result.content,/More work remains/);assert.match(result.content,/Recorded edits: 2/);await assert.rejects(()=>access(path.join(project.path,'late.txt')));assert.equal((await store.record('jobs',result.jobId)).status,'failed');const final=await store.records('events',{type:'finalization_response'});assert.equal(final[0].data.executedTools,0);}finally{await rt.close();}
}));

test('failed-check guard allows narrower diagnostics and source changes, but not repeated unchanged aliases',()=>{
 const p=checkProgress(),source={complete:true,hash:'a'};p.after('npm.cmd test',{exitCode:1,sourceAfter:source});p.after('npm test',{timedOut:true,exitCode:null,sourceAfter:source});assert.throws(()=>p.before('npm run test',source),e=>e.code==='REPEATED_CHECK_FAILURE');assert.doesNotThrow(()=>p.before('node --test narrow.test.js',source));assert.doesNotThrow(()=>p.before('npm test',{complete:true,hash:'b'}));p.after('npm.cmd test',{exitCode:0,sourceAfter:source});assert.doesNotThrow(()=>p.before('npm test',source));
});

test('runtime blocks a third failed verification even when the model changes its reason',()=>fixture(async({store,project,session})=>{
 let n=0;const command='node --test --test-isolation=none tests/missing.test.js';const rt=createRuntime({store,models:local,bypassPermissions:()=>true,fetch:async()=>{n++;return n<=3?reply({tool_calls:[call('run_shell',{command,reason:'Different reason '+n},'shell'+n)]}):reply({content:'Stopped repeating; inspect the missing test path'});}});
 try{const result=await rt.chat({projectId:project.id,sessionId:session.id,model:'ollama:fixture',message:'Exercise bounded verification recovery'});assert.equal(result.error,undefined);const tools=await store.records('events',{type:'tool_evidence'});assert.equal(tools.length,3);assert.equal(tools.filter(e=>e.data.result.exitCode!==undefined).length,2);assert.equal(tools.at(-1).data.result.code,'REPEATED_CHECK_FAILURE');assert.match(tools[0].data.result.recovery,/actual failing assertion/);}finally{await rt.close();}
}));

test('global literal patches require the exact occurrence count and preserve unique-match defaults',()=>fixture(async({project})=>{
 await writeFile(path.join(project.path,'README.md'),'foo foo foo');const before=await fileReadSnapshot(project.path,'README.md');
 await assert.rejects(()=>filePatch(project.path,'README.md',{expectedHash:before.sourceSHA256,replacements:[{oldText:'foo',newText:'bar'}]}),e=>e.code==='PATCH_TEXT_AMBIGUOUS'&&/matches 3 places/.test(e.message));
 await assert.rejects(()=>filePatch(project.path,'README.md',{expectedHash:before.sourceSHA256,replacements:[{oldText:'foo',newText:'bar',expectedOccurrences:2}]}),/count changed/);
 assert.equal(await readFile(path.join(project.path,'README.md'),'utf8'),'foo foo foo');
 await filePatch(project.path,'README.md',{expectedHash:before.sourceSHA256,replacements:[{oldText:'foo',newText:'bar',expectedOccurrences:3}]});assert.equal(await readFile(path.join(project.path,'README.md'),'utf8'),'bar bar bar');
 await assert.rejects(()=>filePatch(project.path,'README.md',{expectedHash:before.sourceSHA256,replacements:[{oldText:'bar',newText:'x',expectedOccurrences:3}]}),e=>e.code==='SOURCE_HASH_MISMATCH');
}));

test('global replacement expansion is bounded before allocation and invalid counts never write',()=>fixture(async({project})=>{
 await writeFile(path.join(project.path,'README.md'),'a'.repeat(20));const before=await fileReadSnapshot(project.path,'README.md');
 for(const expectedOccurrences of [0,10001,'20'])await assert.rejects(()=>filePatch(project.path,'README.md',{expectedHash:before.sourceSHA256,replacements:[{oldText:'a',newText:'x',expectedOccurrences}]}),/integer/);
 await assert.rejects(()=>filePatch(project.path,'README.md',{expectedHash:before.sourceSHA256,replacements:[{oldText:'a',newText:'x'.repeat(150000),expectedOccurrences:20}]}),/2MB/);assert.equal(await readFile(path.join(project.path,'README.md'),'utf8'),'a'.repeat(20));
}));

// Staging a patch for 'notes.txt:stream' created a real file named '.notes.txt':
// on Windows a colon in the basename opens an alternate data stream, so the
// installer wrote a sibling instead of the patched file.
test('a patch whose name cannot be installed never leaves a stray sibling behind',()=>fixture(async({project})=>{
 await writeFile(path.join(project.path,'notes.md'),'original');
 const before=await fileReadSnapshot(project.path,'notes.md');
 for(const target of ['notes.md:stream','notes.md.','con','aux']){
  const error=await filePatch(project.path,target,{expectedHash:before.sourceSHA256,replacements:[{oldText:'original',newText:'patched'}]}).then(()=>null,reason=>reason);
  assert.ok(error,'the patch is refused: '+target);
  // The fixture also seeds README.md and a repository, so only files this test
  // created (and anything staged beside the target) are compared.
  const siblings=(await readdir(project.path)).filter(name=>!['.apex','.git','README.md','notes.md'].includes(name)||name==='notes.md');
  assert.deepEqual(siblings.sort(),['notes.md'],'nothing was staged beside the file for '+target);
 }
 assert.equal(await readFile(path.join(project.path,'notes.md'),'utf8'),'original');
}));

test('budget stop returns a local evidence handoff without an extra paid summary request',()=>fixture(async({store,project,session})=>{
 await store.writeSettings({maxTurnUSD:.001});let posts=0;const rt=createRuntime({store,getCredential:async()=> 'fixture-only',models:[{id:'openrouter:fixture',inputPrice:1,outputPrice:1}],fetch:async()=>{posts++;throw Error('Must not send');}});
 try{const result=await rt.chat({projectId:project.id,sessionId:session.id,model:'openrouter:fixture',message:'Budget fixture'});assert.equal(posts,0);assert.equal(result.category,'budget');assert.equal(result.completionStatus,'incomplete');assert.match(result.content,/Recorded edits: 0/);assert.equal((await store.records('requests')).length,0);}finally{await rt.close();}
}));
