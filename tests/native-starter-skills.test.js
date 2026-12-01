import test from 'node:test';
import assert from 'node:assert/strict';
import {access,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../server/store.js';
import {extensionManager} from '../server/extensions.js';
import {extensionCommands,EXTENSION_HELP} from '../cli/extension-commands.js';

const ids=['builtin:vault-onboarding','builtin:room-setup'];

async function fixture(fn){
 const base=process.env.OPENCODE?path.join(os.tmpdir(),'opencode'):os.tmpdir();
 await mkdir(base,{recursive:true});
 const root=await mkdtemp(path.join(base,'apex-native-skills-'));
 try{
  const {store}=await createStore(path.join(root,'home'));
  const project=await store.createProject({name:'Fixture',path:path.join(root,'project')});
  await fn({root,store,project,manager:extensionManager(store.home)});
 }finally{await rm(root,{recursive:true,force:true});}
}

test('bundled starters are visible without marketplace setup, downloads or script execution',()=>fixture(async({root,store,project,manager})=>{
 const marker=path.join(root,'executed');
 const folder=path.join(project.path,'.apex','skills','vault-onboarding');
 await mkdir(folder,{recursive:true});
 await writeFile(path.join(folder,'SKILL.md'),'---\nname: vault-onboarding\ndescription: A different project workflow\n---\n!`run-a-script`');
 await writeFile(path.join(folder,'script.js'),`require('node:fs').writeFileSync(${JSON.stringify(marker)},'executed')`);

 const skills=await manager.skills(project);
 assert.deepEqual(skills.slice(0,2).map(s=>s.id),ids);
 assert.ok(skills.some(s=>s.id==='project:vault-onboarding'));
 for(const id of ids){
  const skill=skills.find(s=>s.id===id);
  assert.equal(skill.builtin,true);
  assert.equal(skill.explicitOnly,true);
  assert.equal(skill.userInvocable,true);
  assert.equal(skill.ignoredPermissions,null);
  assert.equal(skill.disabled,false);
  await assert.rejects(()=>manager.readSkill(project,id),/explicit user invocation/);
 }
 assert.deepEqual(await manager.markets(),[]);
 assert.deepEqual(await manager.list(),[]);
 await assert.rejects(access(path.join(store.home,'extensions.json')),{code:'ENOENT'});
 await assert.rejects(access(marker),{code:'ENOENT'});

 const second=await store.createProject({name:'Other',path:path.join(root,'other')});
 assert.deepEqual((await manager.skills(second)).map(s=>s.id),ids);
}));

test('bundled skills use ordinary explicit invocation, resource bounds and disabled state',()=>fixture(async({project,manager})=>{
 const focus='parser $(not-a-shell-command)';
 const selected=await manager.readSkill(project,ids[0],{explicit:true,args:focus});
 assert.ok(selected.body.includes(focus));
 assert.ok(!selected.body.includes('$ARGUMENTS'));
 assert.match(selected.body,/source paths and line numbers/i);
 assert.match(selected.body,/visibility: "private"/);
 assert.match(selected.body,/not saved until/i);
 assert.match((await manager.resource(project,ids[0],'SKILL.md')).content,/# Vault onboarding/);
 await assert.rejects(()=>manager.resource(project,ids[0],'../../extensions.js'),/inside its source/);
 await assert.rejects(()=>manager.resource(project,ids[0],'.env'),/Private skill resource/);

 await manager.setSkillEnabled(ids[0],false);
 assert.ok(!(await manager.skills(project)).some(s=>s.id===ids[0]));
 assert.equal((await manager.skills(project,{includeDisabled:true})).find(s=>s.id===ids[0]).disabled,true);
 await assert.rejects(()=>manager.readSkill(project,ids[0],{explicit:true}),/Unknown or disabled/);
 await assert.rejects(()=>manager.resource(project,ids[0],'SKILL.md'),/Unknown skill/);
 await manager.setSkillEnabled(ids[0],true);
 assert.equal((await manager.readSkill(project,ids[0],{explicit:true})).disabled,false);
}));

test('the existing terminal commands discover, inspect, invoke and disable bundled workflows',()=>fixture(async({root,store,project,manager})=>{
 const printed=[],invocations=[];let mode='plan';
 const command=extensionCommands({store,project:()=>project,mode:()=>mode,runtime:{},print:value=>printed.push(value),chat:async(message,options)=>invocations.push({message,options})});
 assert.match(EXTENSION_HELP,/builtin:vault-onboarding/);
 assert.match(EXTENSION_HELP,/builtin:room-setup/);
 await command('/skills','');
 assert.ok(ids.every(id=>printed.some(line=>line.includes(id))));
 await command('/skills','show builtin:vault-onboarding');
 assert.ok(printed.some(line=>line.includes('# Vault onboarding')));
 assert.equal(invocations.length,0,'discovery and inspection must not invoke a model');

 const focus='API $(touch should-not-exist)';
 await command('/skill','builtin:vault-onboarding '+focus);
 await command('/builtin:room-setup','two collaborators');
 assert.deepEqual(invocations.map(v=>v.options.workflow),[
  {name:ids[0],args:focus},
  {name:ids[1],args:'two collaborators'}
 ]);
 await assert.rejects(access(path.join(root,'should-not-exist')),{code:'ENOENT'});
 await assert.rejects(()=>command('/skills','disable '+ids[1]),/Switch to Build/);
 mode='build';
 await command('/skills','disable '+ids[1]);
 await assert.rejects(()=>command('/builtin:room-setup',''),/Unknown or disabled/);
 assert.equal(invocations.length,2);
 assert.equal((await manager.skills(project,{includeDisabled:true})).find(s=>s.id===ids[1]).disabled,true);
 await command('/skills','enable '+ids[1]);
 assert.ok((await manager.skills(project)).some(s=>s.id===ids[1]));
}));

test('starter instructions name concrete safe boundaries and existing room workflows',()=>fixture(async({project,manager})=>{
 const vault=(await manager.readSkill(project,ids[0],{explicit:true})).body;
 const room=(await manager.readSkill(project,ids[1],{explicit:true})).body;
 for(const word of ['read_range','project_conventions','vault_search','/vault init','/vault note','Plan','Build','unknown','unverified'])assert.ok(vault.includes(word),word);
 for(const word of ['goal','scope','roles','context','acceptance','/room create','/room join','/room invite','/room say','private','approval'])assert.ok(room.toLowerCase().includes(word.toLowerCase()),word);
 assert.match(vault,/Never use shell commands.*bypass vault restrictions/i);
 assert.match(room,/Never send or publish content automatically/i);
 assert.match(room,/Do not start a hub, make a network connection/i);
 assert.match(room,/Never.*credentials|credentials.*out of the brief/i);
}));
