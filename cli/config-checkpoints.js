// Configuration checkpoints: a narrow safety net for the settings screen.
//
// A checkpoint holds selected non-secret settings - model, mode, permissions,
// effort, budget, context policy, cache timer, animation, provider endpoints
// and custom provider definitions. It never holds credentials, chats, files,
// room membership or anything an account owns, and restoring it touches
// nothing but those settings.
import {scrub} from '../server/safe-content.js';

export const CHECKPOINT_LIMIT=10;

export const TRACKED=[
 {key:'defaultModel',label:'Model'},
 {key:'defaultMode',label:'Mode'},
 {key:'permissions',label:'Permissions'},
 {key:'defaultEffort',label:'Reasoning effort'},
 {key:'maxTurnUSD',label:'Spending limit per turn'},
 {key:'contextPolicy',label:'Context window'},
 {key:'cacheTimer',label:'Cache timer'},
 {key:'motion',label:'Animation'},
 {key:'providerEndpoints',label:'Provider endpoints'},
 {key:'providers',label:'Custom providers'},
];

const TRACKED_KEYS=new Set(TRACKED.map(row=>row.key));
export const labelFor=key=>TRACKED.find(row=>row.key===key)?.label||key;

/** A short, readable value for a settings entry. */
export function describeValue(value){
 if(value===undefined||value===null||value==='')return 'not set';
 if(typeof value==='boolean')return value?'on':'off';
 if(typeof value==='number')return String(value);
 if(typeof value==='object'){
  if(Array.isArray(value))return value.length?value.join(', '):'none';
  if(value.mode)return String(value.mode)+Object.keys(value).filter(k=>k!=='mode').map(k=>' ('+k+' '+(value[k]??'')+')').join('');
  const keys=Object.keys(value);
  return keys.length?keys.map(k=>k+': '+value[k]).join(', '):'none';
 }
 return String(value);
}

/** The tracked settings, sanitized. Anything secret-looking is left out. */
export function snapshot(settings={}){
 const result={};
 for(const {key} of TRACKED){
  const value=settings[key];
  if(value===undefined)continue;
  if(/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(key))continue;
  const text=typeof value==='string'?value:JSON.stringify(value);
  if(typeof text!=='string'||text.length>4000)continue;
  if(scrub(text)!==text)continue;
  result[key]=value;
 }
 return result;
}

/** What changed between the checkpoint and the settings in force now. */
export function diffSettings(current={},saved={}){
 const rows=[];
 for(const {key,label} of TRACKED){
  const before=current[key],after=saved[key];
  const same=JSON.stringify(before===undefined?null:before)===JSON.stringify(after===undefined?null:after);
  if(same)continue;
  rows.push({key,label,from:before,to:after});
 }
 return rows;
}

/** The stored checkpoints, oldest first, bounded and sanitized. */
export function checkpointList(settings={}){
 const rows=Array.isArray(settings.checkpoints)?settings.checkpoints:[];
 return rows.filter(row=>row&&typeof row.id==='string'&&row.settings&&typeof row.settings==='object').map(row=>({
  id:row.id,
  name:String(row.name||'Checkpoint').slice(0,60),
  createdAt:row.createdAt||null,
  settings:snapshot(row.settings),
 })).slice(-CHECKPOINT_LIMIT);
}

/** A checkpoint without secrets, ready to store. */
export function makeCheckpoint({id,name,createdAt,settings}){
 return {id,name:String(name||'Checkpoint').slice(0,60),createdAt:createdAt||new Date().toISOString(),settings:snapshot(settings)};
}

/** Home entry for the checkpoint screen. */
export async function configCheckpoints(c){
 const {ui,store}=c;
 if(!ui||!store)return;
 const item=(value,label,description='')=>({value,label,description});
 let rounds=0;
 while(rounds++<50){
  const settings=await store.readSettings();
  const checkpoints=checkpointList(settings);
  const items=[
   item('save','Save this configuration','Keep model, mode, permissions, effort, budget, context, timer, animation and endpoints'),
   ...checkpoints.map(row=>item('restore:'+row.id,row.name,(row.createdAt||'')+' · '+diffSettings(settings,row.settings).length+' setting(s) differ')),
   ...(checkpoints.length?[]:[item('none','No checkpoints yet','Saving one takes a moment and stores no secrets','empty')]),
   ...(checkpoints.length?[item('delete','Delete a checkpoint','Remove a saved configuration snapshot')]:[]),
   item('back','Back to Home','Return to the Home menu'),
  ];
  const choice=await ui.dialog({title:'Configuration checkpoints',description:'Save the settings you are happy with now, and return to them later. Credentials, chats, files and rooms are never part of a checkpoint.',path:['Home','Set up','Checkpoints'],items});
  if(!choice||choice==='back')return;
  if(choice==='none')continue;
  if(choice==='save'){
   const live=await store.readSettings(),included=TRACKED.filter(row=>Object.hasOwn(snapshot(live),row.key)).map(row=>row.label);
   if(!included.length){await ui.dialog({title:'Nothing to save yet',description:'Choose a model, permissions and a spending limit first with /setup, then save this configuration.',path:['Home','Set up','Checkpoints','Save'],items:[item('ok','Back','Continue')]});continue;}
   const name=await ui.dialog({title:'Name this configuration',description:'For example: before the demo, or plan mode. Esc goes back.',path:['Home','Set up','Checkpoints','Save'],input:true});
   if(name===null)continue;
   const row=makeCheckpoint({id:'cp-'+Date.now().toString(36),name:String(name).trim()||'Checkpoint',createdAt:new Date().toISOString(),settings:live});
   const next=[...checkpointList(live).map(entry=>({id:entry.id,name:entry.name,createdAt:entry.createdAt,settings:entry.settings})),row].slice(-CHECKPOINT_LIMIT);
   await store.writeSettings({checkpoints:next});
   await ui.dialog({title:'Configuration saved',description:'Saved "'+row.name+'". It holds '+included.join(', ')+', and no credentials.',items:[item('ok','Back','Continue')]});
   continue;
  }
  if(choice==='delete'){
   const target=await ui.dialog({title:'Delete a checkpoint',description:'Choose a saved configuration to remove.',path:['Home','Set up','Checkpoints','Delete'],items:checkpoints.map(row=>item(row.id,row.name,row.createdAt||''))});
   if(target===null)continue;
   const live=await store.readSettings();
   await store.writeSettings({checkpoints:checkpointList(live).filter(row=>row.id!==target).map(row=>({id:row.id,name:row.name,createdAt:row.createdAt,settings:row.settings}))});
   continue;
  }
  if(!choice.startsWith('restore:'))continue;
  const id=choice.slice('restore:'.length);
  const live=await store.readSettings(),checkpoint=checkpointList(live).find(row=>row.id===id);
  if(!checkpoint)continue;
  const changes=diffSettings(live,checkpoint.settings);
  const summary=changes.length?changes.map(row=>row.label+': '+describeValue(row.from)+' → '+describeValue(row.to)).join('\n'):'The current settings already match this checkpoint.';
  const confirm=await ui.dialog({title:'Restore this configuration?',description:(changes.length?'These settings change:\n'+summary:'Nothing changes.')+'\n\nCredentials, chats, files and rooms are untouched.',path:['Home','Set up','Checkpoints','Restore'],items:[item('restore','Restore these settings','Apply the saved configuration now'),item('keep','Keep what I have now','Do not change anything')]});
  if(confirm!=='restore')continue;
  const patch={};
  for(const {key} of TRACKED)if(Object.hasOwn(checkpoint.settings,key))patch[key]=checkpoint.settings[key];
  await store.writeSettings(patch);
  c.apply?.(patch);
  await ui.dialog({title:'Configuration restored',description:'Restored "'+checkpoint.name+'". Credentials and your data were not touched.',items:[item('ok','Back','Continue')]});
 }
}
