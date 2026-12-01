import test from 'node:test';import assert from 'node:assert/strict';
import {inspectMessage,confirmSecretMessage,SECRET_ACTIONS} from '../cli/secret-guard.js';
import {preferences,aliasProblem,resolveAlias,myApexMenu} from '../cli/my-apex.js';
import {paletteItems} from '../cli/palette.js';
import {detectSecrets} from '../server/safe-content.js';
import {homeMenu} from '../cli/home-menu.js';

const KEY='sk-live-abcdefghijklmnopqrstuvwxyz0123456789';
const AWS='AKIAIOSFODNN7EXAMPLE';
const JWT='eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';

test('a credential-shaped message is noticed locally and named by kind',()=>{
 const check=inspectMessage('here is my key '+KEY);
 assert.equal(check.guarded,true);
 assert.ok(check.summary.includes('provider API key'));
 assert.ok(!check.summary.includes(KEY),'the warning never repeats the secret');
 assert.deepEqual(detectSecrets('just a normal sentence about keys').length,0);
 assert.equal(inspectMessage('ordinary text').guarded,false);
});

test('safe paste names every kind it finds, including AWS keys and tokens',()=>{
 const kinds=detectSecrets('aws '+AWS+' and '+JWT).map(row=>row.kind).sort();
 assert.deepEqual(kinds,['aws-key','jwt']);
});

test('safe paste lets a plain message through and cancels on escape',async()=>{
 assert.equal(await confirmSecretMessage({dialog:async()=>{throw Error('no dialog for plain text');}},'hello there'),SECRET_ACTIONS.SEND);
 assert.equal(await confirmSecretMessage({dialog:async()=>null},'key '+KEY),SECRET_ACTIONS.CANCEL);
});

test('safe paste offers edit, send once and do not send',async()=>{
 let offered=null;
 const answer=await confirmSecretMessage({dialog:async o=>{offered=o;return o.items[0].value;}},'token '+KEY);
 assert.equal(answer,SECRET_ACTIONS.EDIT);
 assert.deepEqual(offered.items.map(row=>row.value),['edit','send','cancel']);
 assert.ok(offered.description.includes('provider API key'));
});

test('pins and aliases are stored as explicit, bounded preferences',()=>{
 const value=preferences({pins:['/model','/model','nope',42,'/vault'],aliases:{'/notes':'/vault','bad':'/model','/':'/x'}});
 assert.deepEqual(value.pins,['/model','/vault']);
 assert.deepEqual(value.aliases,{'/notes':'/vault'});
 assert.deepEqual(preferences({}).pins,[]);
});

test('an alias may not shadow a built-in command',()=>{
 assert.equal(aliasProblem('',[{command:'/model'}]),'Type a name such as /notes.');
 assert.equal(aliasProblem('notes',[]),'An alias starts with a slash.');
 assert.equal(aliasProblem('/model',[{command:'/model'}]),'/model is a built-in command. Choose another name.');
 assert.equal(aliasProblem('/notes',[{command:'/model'}]),'');
});

test('an alias never overrides a real command',()=>{
 assert.equal(resolveAlias('/model',{'/model':'/vault'},[{command:'/model'}]),null);
 assert.equal(resolveAlias('/notes',{'/notes':'/vault'},[{command:'/model'}]),'/vault');
 assert.equal(resolveAlias('/other',{'/notes':'/vault'},[]),null);
});

test('the palette shows personal aliases next to the commands',()=>{
 const rows=paletteItems({commands:[{command:'/model'}],aliases:{'/notes':'/vault'}});
 const alias=rows.find(row=>row.value==='cmd:/notes');
 assert.ok(alias,'the alias is listed');
 assert.match(alias.description,/runs \/vault/);
});

test('home offers My APEX and shows pinned commands',async()=>{
 const titles=[],sent=[];
 const settings={pins:['/model'],aliases:{'/notes':'/vault'}};
 const answers=['mine','/model',null];
 await homeMenu({ui:{commands:[{command:'/model'}],dialog:async o=>{titles.push(o.title);return answers.shift();}},store:{readSettings:async()=>settings},dispatch:async line=>sent.push(line)});
 assert.deepEqual(titles,['Home','Yours','Home']);
 assert.deepEqual(sent,['/model']);
});

test('My APEX saves an alias and refuses a name that shadows a command',async()=>{
 const written=[];
 const answers=['alias:add','/notes','/vault','back'];
 await myApexMenu({ui:{commands:[{command:'/vault'}],dialog:async o=>answers.shift()},store:{readSettings:async()=>({}),writeSettings:async v=>written.push(v)}});
 assert.deepEqual(written,[{aliases:{'/notes':'/vault'}}]);
});

test('My APEX explains why a name cannot be used',async()=>{
 const written=[],seen=[];
 const answers=['alias:add','/vault',null];
 await myApexMenu({ui:{commands:[{command:'/vault'}],dialog:async o=>{seen.push(o.title);return answers.shift();}},store:{readSettings:async()=>({}),writeSettings:async v=>written.push(v)}});
 assert.ok(seen.includes('That name cannot be used'));
 assert.deepEqual(written,[]);
});
