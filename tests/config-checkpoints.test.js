import test from 'node:test';import assert from 'node:assert/strict';
import {snapshot,diffSettings,checkpointList,makeCheckpoint,describeValue,labelFor,CHECKPOINT_LIMIT,TRACKED} from '../cli/config-checkpoints.js';
import {configCheckpoints} from '../cli/config-checkpoints.js';
import {homeMenu} from '../cli/home-menu.js';

const settings={
 defaultModel:'ollama:llama3',
 defaultMode:'build',
 permissions:'ask',
 defaultEffort:'auto',
 maxTurnUSD:2,
 contextPolicy:{mode:'safe'},
 cacheTimer:true,
 motion:'full',
 providerEndpoints:{openrouter:'https://openrouter.ai/api/v1'},
 providers:{local:{baseURL:'http://127.0.0.1:11434/v1'}},
 paletteRecent:['/model'],
 accountEndpoint:'https://example.test',
 rooms:['r1'],
};

test('a checkpoint keeps the tracked settings and nothing else',()=>{
 const value=snapshot(settings);
 assert.deepEqual(Object.keys(value).sort(),['cacheTimer','contextPolicy','defaultEffort','defaultMode','defaultModel','maxTurnUSD','motion','permissions','providerEndpoints','providers'].sort());
 assert.equal(value.paletteRecent,undefined,'recent palette entries are not settings');
 assert.equal(value.accountEndpoint,undefined,'account endpoints are not settings');
 assert.equal(value.rooms,undefined,'rooms are not settings');
});

test('a checkpoint never carries a credential',()=>{
 const value=snapshot({...settings,providerKey:'sk-live-abcdefghijklmnopqrstuvwxyz0123456789',apiToken:'ghp_abcdefghijklmnopqrstuvwxyz012345',defaultModel:'ollama:llama3'});
 assert.ok(!JSON.stringify(value).includes('sk-live'));
 assert.ok(!JSON.stringify(value).includes('ghp_'));
 assert.deepEqual(Object.keys(value).filter(key=>/key|token|secret/i.test(key)),[]);
});

test('a change list says what differs and what it would become',()=>{
 const saved=snapshot(settings);
 const changed=diffSettings({...settings,defaultModel:'ollama:llama3',permissions:'auto'},saved);
 const rows=Object.fromEntries(changed.map(row=>[row.key,row]));
 assert.deepEqual(Object.keys(rows),['permissions']);
 assert.equal(rows.permissions.label,'Permissions');
 assert.equal(rows.permissions.from,'auto');
 assert.equal(rows.permissions.to,'ask');
 assert.equal(diffSettings(settings,saved).length,0);
});

test('checkpoints are bounded and keep their name and time',()=>{
 const many=Array.from({length:CHECKPOINT_LIMIT+4},(_,index)=>makeCheckpoint({id:'cp-'+index,name:'c'+index,createdAt:'2026-01-01T00:00:00.000Z',settings}));
 const list=checkpointList({checkpoints:many});
 assert.equal(list.length,CHECKPOINT_LIMIT);
 assert.equal(list[0].name,'c4');
 assert.equal(list.at(-1).name,'c'+(CHECKPOINT_LIMIT+3));
 assert.equal(labelFor('defaultModel'),'Model');
});

test('a saved configuration restores only the settings it holds',async()=>{
 const written=[];
 const state={...settings};
 let stage='save',savedId=null;
 const ui={dialog:async o=>{
  if(o.title==='Name this configuration')return 'before the demo';
  if(o.title==='Configuration saved')return 'ok';
  if(o.title==='Restore this configuration?')return 'restore';
  if(o.title==='Configuration restored')return 'ok';
  if(stage==='save'){stage='list';return 'save';}
  if(stage==='list'&&o.items.some(item=>String(item.value).startsWith('restore:'))){stage='restore';return o.items.find(item=>String(item.value).startsWith('restore:')).value;}
  return null;
 }};
 await configCheckpoints({ui,store:{readSettings:async()=>state,writeSettings:async v=>{Object.assign(state,v);written.push(v);}},apply:patch=>{Object.assign(state,patch);}});
 const saved=written.find(v=>Array.isArray(v.checkpoints));
 assert.ok(saved,'the configuration was saved');
 savedId=saved.checkpoints[0].id;
 assert.ok(savedId,'the checkpoint has an id');
 assert.deepEqual(Object.keys(saved.checkpoints[0].settings).sort(),['cacheTimer','contextPolicy','defaultEffort','defaultMode','defaultModel','maxTurnUSD','motion','permissions','providerEndpoints','providers'].sort());
 assert.ok(!JSON.stringify(saved).includes('sk-'));
 const restored=written.find(v=>'defaultModel' in v&&v.defaultModel==='ollama:llama3');
 assert.ok(restored,'the settings were restored');
 assert.deepEqual(Object.keys(restored).sort(),['cacheTimer','contextPolicy','defaultEffort','defaultMode','defaultModel','maxTurnUSD','motion','permissions','providerEndpoints','providers'].sort());
});

test('a restore that is not confirmed changes nothing',async()=>{
 const written=[];
 const state={...settings};
 let stage='save';
 const ui={dialog:async o=>{
  if(o.title==='Name this configuration')return 'keep me';
  if(o.title==='Configuration saved')return 'ok';
  if(o.title==='Restore this configuration?')return 'keep';
  if(stage==='save'){stage='list';return 'save';}
  if(stage==='list'&&o.items.some(item=>String(item.value).startsWith('restore:'))){stage='restore';return o.items.find(item=>String(item.value).startsWith('restore:')).value;}
  return null;
 }};
 await configCheckpoints({ui,store:{readSettings:async()=>state,writeSettings:async v=>{Object.assign(state,v);written.push(v);}}});
 assert.ok(!written.some(v=>'defaultModel' in v),'nothing was restored');
});

test('home offers configuration checkpoints under the setup doors',async()=>{
 const titles=[],sent=[];
 const answers=['setup','checkpoints',null];
 await homeMenu({ui:{commands:[{command:'/model'}],dialog:async o=>{titles.push(o.title);return answers.shift();}},store:{readSettings:async()=>({})},dispatch:async line=>sent.push(line)});
 assert.deepEqual(titles,['Home','Set up','Configuration checkpoints','Home']);
 assert.deepEqual(sent,[]);
});

test('a settings value is described in plain words',()=>{
 assert.equal(describeValue(undefined),'not set');
 assert.equal(describeValue(true),'on');
 assert.equal(describeValue(false),'off');
 assert.equal(describeValue({mode:'wide',maxMessages:2000}),'wide (maxMessages 2000)');
 assert.equal(describeValue({}),'none');
});

test('a configuration with nothing set is not worth a checkpoint',async()=>{
 const written=[];
 const state={onboardingVersion:3};
 await configCheckpoints({ui:{dialog:async o=>o.title==='Nothing to save yet'?'ok':'back'},store:{readSettings:async()=>state,writeSettings:async v=>{Object.assign(state,v);written.push(v);}}});
 assert.deepEqual(written,[],'nothing was written');
});
