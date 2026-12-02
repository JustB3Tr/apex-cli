import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {guidedCommands} from '../cli/guided-commands.js';
import {executionMenu} from '../cli/execution-menu.js';
import {popupSetup,effortMenu} from '../cli/menus.js';
import {createStore} from '../server/store.js';
import {jobs} from '../server/jobs.js';
import {personalTurnBudget} from '../server/turn-budget.js';
import {createRuntime} from '../server/runtime/index.js';
import {extensionManager} from '../server/extensions.js';
import {commandCatalog} from '../cli/permissions.js';
async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-guided-'));try{const {store}=await createStore(path.join(root,'state')),folder=path.join(root,'project');await mkdir(folder);const project=await store.createProject({name:'Menus',path:folder}),session=await store.createSession({projectId:project.id});await fn({root,store,project,session});}finally{await rm(root,{recursive:true,force:true});}}
test('personal unlimited setting is distinct from explicit funded zero',()=>{
 assert.equal(personalTurnBudget({maxTurnUSD:0},{}),null);
 assert.equal(personalTurnBudget({maxTurnUSD:12},{}),12);
 assert.equal(personalTurnBudget({},{}),1);
 assert.equal(personalTurnBudget({maxTurnUSD:0},{APEX_MAX_TURN_USD:'3'}),3);
});
test('pipe-separated command aliases remain discoverable without parsing documentation paths',()=>{
 const catalog=commandCatalog(' /collaborate | /work  Collaboration menus\n /plan /build  Modes\n /help  Read /docs/example');
 assert.ok(catalog.some(c=>c.command==='/work'));assert.ok(catalog.some(c=>c.command==='/build'));assert.ok(!catalog.some(c=>c.command==='/docs'));
});
test('uncapped jobs serialize, retain ambiguous holds and never weaken funded zero',()=>fixture(async({store,project,session})=>{
 const ledger=jobs(store),create=maxUSD=>ledger.create({projectId:project.id,sessionId:session.id,maxUSD});
 const unlimited=await create(null),r=await ledger.reserve(unlimited.id,{amount:4.1});await ledger.sent(r.id);await ledger.unknown(r.id,'Interrupted read');
 assert.equal((await ledger.summary(unlimited.id)).maxUSD,null);assert.equal((await ledger.summary(unlimited.id)).heldUSD,4.1);
 await assert.rejects(ledger.resume(unlimited.id),/Unresolved/);await assert.rejects(ledger.reserve(unlimited.id,{amount:1}),/needs_attention/);
 const zero=await create(0);await assert.rejects(ledger.reserve(zero.id,{amount:.01}),/budget/);
}));
test('actual paid request can exceed old hidden dollar cap only when personal cap is unlimited',()=>fixture(async({store,project,session})=>{
 let posts=0;const runtime=createRuntime({store,getCredential:async()=> 'fixture-only',models:[{id:'openrouter:fixture',inputPrice:.001,outputPrice:.001,contextLength:32000}],fetch:async()=>{posts++;return Response.json({choices:[{message:{role:'assistant',content:'Done'}}],usage:{prompt_tokens:10,completion_tokens:2,cost:.012}});}});
 try{await store.writeSettings({maxTurnUSD:0});const first=await runtime.chat({projectId:project.id,sessionId:session.id,model:'openrouter:fixture',message:'Fixture',mode:'plan'});assert.ok(!first.error,first.error);assert.equal(posts,1);const all=await store.records('jobs',{projectId:project.id});assert.equal(all[0].maxUSD,null);
 await store.writeSettings({maxTurnUSD:.01});const second=await runtime.chat({projectId:project.id,sessionId:session.id,model:'openrouter:fixture',message:'Fixture again',mode:'plan'});assert.match(second.error,/ceiling|budget/);assert.equal(posts,1);
 }finally{await runtime.close();}
}));
test('guided commands preserve argument shortcuts and cancel without dispatch',()=>fixture(async({store,project})=>{
 const dispatched=[],answers=['build',null],context={store,project:()=>project,ui:{dialog:async()=>answers.shift()},dispatch:async line=>dispatched.push(line)};
 const control=guidedCommands(context);assert.equal(await control('/motion','off'),false);assert.equal(await control('/permissions','auto'),false);assert.equal(await control('/mode',''),true);assert.deepEqual(dispatched,['/mode build']);assert.equal(await control('/mode',''),true);assert.equal(dispatched.length,1);
}));
test('provider and repository forms build existing commands without user JSON',()=>fixture(async({store,project})=>{
 const answers=['add','fixture','https://example.org/v1','FIXTURE_KEY','responses','clone','https://github.com/example/repo.git','C:/work/repo'],sent=[];
 const control=guidedCommands({store,project:()=>project,ui:{dialog:async()=>answers.shift()},dispatch:async line=>sent.push(line)});
 await control('/provider');await control('/repo');assert.equal(sent[0],'/provider add fixture https://example.org/v1 FIXTURE_KEY responses');assert.deepEqual(JSON.parse(sent[1].slice('/repo clone '.length)),{remote:'https://github.com/example/repo.git',destination:'C:/work/repo'});
}));
test('setup needs no spend entry, persists host choice and keeps approval mode separate',()=>fixture(async({store,project})=>{
 const answers=['custom','skip',false,'ask','host',true,'finish'],titles=[];let permission;
 const result=await popupSetup({store,project:()=>project,ui:{withOverlay:fn=>fn(),dialog:async o=>{titles.push(o.title);return answers.shift();}},setPermissions:async v=>permission=v});
 const settings=await store.readSettings();assert.equal(result.completed,true);assert.equal(settings.maxTurnUSD,0);assert.equal(settings.executionProfiles[project.id].mode,'host');assert.equal(permission,'ask');assert.ok(!titles.some(t=>t.includes('USD per turn')));assert.equal(answers.length,0);
}));
test('Docker menu selects installed images and public files without downloads',()=>fixture(async({store,project})=>{
 await mkdir(path.join(project.path,'src'));await mkdir(path.join(project.path,'.git'));const image='sha256:'+'a'.repeat(64),answers=['docker',image,'src','::done',true];
 const saved=await executionMenu({store,project:()=>project,ui:{dialog:async o=>{if(o.title.startsWith('Public files'))assert.ok(!o.items.some(r=>r.value==='.git'));return answers.shift();}}},{images:async()=>[{id:image,name:'fixture:local'}]});assert.equal(saved,true);assert.deepEqual((await store.readSettings()).executionProfiles[project.id].files,['src']);
 await assert.rejects(executionMenu({store,project:()=>project,ui:{dialog:async()=> 'docker'}},{images:async()=>{throw Error('Unavailable');}}),/No fallback/);assert.equal((await store.readSettings()).executionProfiles[project.id].mode,'docker');
}));
test('effort med shortcut persists medium',()=>fixture(async({store})=>{await effortMenu({store,print:()=>{}},'med');assert.equal((await store.readSettings()).defaultEffort,'medium');}));
test('disabled skills remain selectable for re-enabling without becoming model-visible',()=>fixture(async({store,project})=>{
 const folder=path.join(project.path,'.apex','skills','fixture');await mkdir(folder,{recursive:true});await writeFile(path.join(folder,'SKILL.md'),'---\nname: fixture\ndescription: Fixture workflow\n---\nRead local fixtures.');
 const extensions=extensionManager(store.home),localSkills=async()=>(await extensions.skills(project)).filter(s=>!s.builtin);await extensions.setSkillEnabled('project:fixture',false);assert.equal((await localSkills()).length,0);
 const answers=['enable','project:fixture'],sent=[];const control=guidedCommands({store,project:()=>project,ui:{dialog:async o=>{if(o.title==='Choose skill')assert.ok(o.items.some(r=>r.value==='project:fixture'));return answers.shift();}},dispatch:async line=>sent.push(line)});
 await control('/skills');assert.deepEqual(sent,['/skills enable project:fixture']);assert.equal((await localSkills()).length,0);
}));


test('room create and join guide before dispatch and cancellation sends nothing',()=>fixture(async({store,project})=>{
 const answers=['create','https://hub.example',null],sent=[],titles=[];
 const control=guidedCommands({store,project:()=>project,ui:{dialog:async o=>{titles.push(o.title);return answers.shift();}},dispatch:async line=>sent.push(line)});
 await control('/room','create');await control('/room','join');await control('/room','create');
 assert.deepEqual(sent,['/room create https://hub.example','/room join']);assert.ok(titles.includes('Create a room'));assert.ok(!titles.includes('Join a room')); // Joining goes straight to the private invitation field.
}));


test('command picker opens a setup menu instead of dumping help text',()=>fixture(async({store,project})=>{
 const answers=['all','/room','join',null],sent=[],titles=[];const control=guidedCommands({store,project:()=>project,ui:{commands:[{command:'/room',description:'Rooms'}],dialog:async o=>{titles.push(o.title);return answers.shift();}},dispatch:async line=>sent.push(line)});
 await control('/menu');assert.deepEqual(titles,['Home','Find an action','Room','Home']);assert.deepEqual(sent,['/room join']);
}));

test('room wizard reuses known server addresses without asking for an IP',()=>fixture(async({store,project})=>{
 await store.writeSettings({roomServers:['https://collab.example']});const sent=[],answers=['https://collab.example'];
 const control=guidedCommands({store,project:()=>project,ui:{dialog:async o=>{assert.ok(o.items.some(i=>i.value==='https://collab.example'));return answers.shift();}},dispatch:async line=>sent.push(line)});
 await control('/room','create');assert.deepEqual(sent,['/room create https://collab.example']);
}));

test('plain mode keeps the home doors and drops the command wall',()=>fixture(async({store,project})=>{
 const sent=[],titles=[];let items=null;
 const control=guidedCommands({store,project:()=>project,ui:{plain:true,commands:[{command:'/room',description:'Rooms'}],dialog:async o=>{titles.push(o.title);if(o.title==='Home')items=o.items;return null;}},dispatch:async line=>sent.push(line)});
 await control('/home');
 assert.deepEqual(titles,['Home']);
 assert.ok(items.some(i=>i.value==='my-apex'),'personal settings are reachable without a rich terminal');
 assert.ok(items.some(i=>i.value==='setup'));
 assert.ok(!items.some(i=>i.value==='all'),'a plain terminal does not print every command');
 assert.deepEqual(sent,[]);
}));
