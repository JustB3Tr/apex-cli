import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createStore} from '../server/store.js';import {featureCommands} from '../cli/features.js';
import {mcpMenu} from '../cli/menus.js';
test('room setup optionally remembers encrypted owner credential and copies invitation without transcript disclosure',async()=>{
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-room-menu-'));
 try{const {store}=await createStore(home),project=await store.createProject({name:'Room test',path:home}),session=await store.createSession({projectId:project.id});let prompts=0,invitationViews=0;const output=[],popups=[],tokens=[],copied=[];
 const c={store,project:()=>project,session:()=>session,model:()=>null,mode:()=> 'build',print:v=>output.push(v),confirm:async()=>true,ui:{clipboard:{write:async value=>copied.push(value)},dialog:async o=>{popups.push(o);if(o.title==='Copy private invitation')return invitationViews++===0?'copy':true;if(o.secret){prompts++;return 'fixture-owner-secret';}return true;}},rooms:{create:async(id,url,token)=>{tokens.push(token);await store.updateProject(id,{roomId:'room-fixture'});return {id:'room-fixture'};},invite:async()=> 'fixture-private-invitation'}};
 const features=featureCommands(c);await features.command('/room','create https://collab.example');await features.command('/room','create https://collab.example/');assert.equal(prompts,1);assert.deepEqual(tokens,['fixture-owner-secret','fixture-owner-secret']);await features.command('/room','invite');assert.equal(popups.at(-1).copyValue,'fixture-private-invitation');assert.deepEqual(copied,['fixture-private-invitation']);assert.ok(!output.join('').includes('fixture-private-invitation'));assert.ok(!JSON.stringify(await store.readSettings()).includes('fixture-owner-secret'));
 }finally{await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
test('Roblox setup saves one local configuration and proceeds to explicit connection menu',async()=>{
 if(!['win32','darwin'].includes(process.platform))return;
 const rows=[],answers=['roblox',true,null],c={project:()=>({id:'fixture'}),mode:()=> 'build',ui:{withOverlay:fn=>fn(),dialog:async()=>answers.shift()},runtime:{listMcp:async()=>rows,addMcp:async r=>{const row={...r,id:'roblox-fixture'};rows.push(row);return row;}}};
 await mcpMenu(c);assert.equal(rows.length,1);assert.equal(rows[0].name,'Roblox_Studio');assert.equal(rows[0].type,'stdio');if(process.platform==='win32'){assert.ok(rows[0].envNames.includes('LOCALAPPDATA'));assert.match(rows[0].args[2],/cd \/d/);}
});
