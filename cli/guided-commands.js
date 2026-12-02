import {menuHelp} from './menu-help.js';
import {homeMenu} from './home-menu.js';
import {extensionManager} from '../server/extensions.js';

import {modelMenu,mcpMenu,vaultSetupMenu,spendingMenu} from './menus.js';

const item=(value,label,description='')=>({value,label,description});

// A typed /command is never a menu answer: cancel the menu and run it instead.
const COMMAND_LINE=/^\/[A-Za-z][\w-]*(?:\s|$)/;
class Cancelled extends Error{constructor(command){super('Cancelled');this.command=command||null;}}

export function guidedCommands(c){

 const knownCommand=value=>{
  if(typeof value!=='string'||!COMMAND_LINE.test(value.trim()))return false;
  const name=value.trim().split(/\s+/)[0].toLowerCase(),known=Array.isArray(c.ui?.commands)?c.ui.commands.map(row=>String(row.command||row).toLowerCase()).filter(Boolean):[];
  return !known.length||known.includes(name);
 };

 const choose=async(title,items)=>{const value=await c.ui.dialog({title,description:items.length?menuHelp(title,{items}):'Nothing available yet. Esc returns.',items:items.length?items:[item(null,'Back')]});if(value===null)throw new Cancelled();if(knownCommand(value)&&!items.some(row=>String(row.value)===value))throw new Cancelled(value.trim());return value;};

 const ask=async(title,secret=false)=>{const value=await c.ui.dialog({title,description:menuHelp(title,{secret}),input:true,secret});if(value===null)throw new Cancelled();if(knownCommand(value))throw new Cancelled(value.trim());return value.trim();};

 const provider=async()=>choose('Choose provider',Object.entries(await c.runtime.listProviders()).map(([id,p])=>item(id,p.name||id,id)));

 const send=c.dispatch;

 async function run(name,rest){

  // The Home menu works in plain mode too, so the doors are reachable over
  // SSH and on a dumb terminal. /help and /menu keep printing their index
  // there, because a person in plain mode reads rather than browses.
  if(name==='/home'&&!rest){
   await homeMenu({...c,dispatch:async line=>{const [command,...args]=line.split(' ');if(line==='/memory find'){const query=await ask('Search project memory');await send(line+' '+query);}else if(!await run(command,args.join(' ')))await send(line);}});return true;
  }

  if(['/help','/menu'].includes(name)&&!rest&&!c.ui?.plain){
   await homeMenu({...c,dispatch:async line=>{const [command,...args]=line.split(' ');if(line==='/memory find'){const query=await ask('Search project memory');await send(line+' '+query);}else if(!await run(command,args.join(' ')))await send(line);}});return true;
  }
  let providerAction;

  if(name==='/provider'&&['setup','add','remove'].includes(rest)){providerAction=rest==='setup'?undefined:rest;rest='';}

  if(name==='/endpoint'&&rest&&!/\s/.test(rest)&&(await c.runtime.listProviders())[rest]){await send('/endpoint '+rest+' '+await ask('API base URL'));return true;}

  if(name==='/mcp'&&['setup','add','browse','install','auth','enable','disable','inspect','connect','remove'].includes(rest)){await mcpMenu(c,rest==='browse'||rest==='install'?'browse':undefined);return true;}

  if(name==='/vault'&&(['setup','init'].includes(rest)||!rest&&!(await c.store.getProject(c.project().id)).vaultPath)){if(c.mode()==='plan'){const decision=await choose('Set up a vault?', [item(false,'Stay in Plan'),item(true,'Switch to Build','Approvals remain enabled')]);if(!decision)return true;await c.setPermissions('ask');}await vaultSetupMenu(c);return true;}

  if(name==='/room'&&['create','join'].includes(rest.trim())){
   if(rest.trim()==='join'){await send('/room join');return true;}
   const project=await c.store.getProject(c.project().id),room=project.roomId?await c.store.record('rooms',project.roomId):null;
   const settings=await c.store.readSettings(),saved=[...new Set([...(settings.roomServers||[]),...(await c.store.records('rooms',{})).map(r=>r.endpoint)].filter(Boolean))];
   const action=await choose('Create a room',[
    ...(room?[item('open','Open your current group',room.name)]:[]),
    ...saved.map(url=>item(url,'Use saved collaboration server',url)),
    item('join','I have a friend invitation','Join directly; no server address needed'),
    item('create','Connect a new collaboration server','One-time administrator setup'),item(null,'Back')]);
   if(action==='open'){await send('/group');return true;}
   if(action==='join')return run('/room','join');
   const url=action==='create'?await ask('Collaboration server HTTPS address'):action;
   if(!url)throw new Cancelled();await send('/room create '+url);return true;
  }

  if(rest)return false;

  if(['/provider','/providers'].includes(name)){

   const action=providerAction||await choose('Providers',[item('model','Choose provider and model'),item('login','Save API key'),item('endpoint','Configure endpoint'),item('add','Add custom provider'),item('remove','Remove custom provider'),item('status','View provider status')]);

   if(action==='model'){const selected=await modelMenu(c,{configure:true});if(selected)await send('/model '+selected.model);}

   else if(action==='status')await send('/providers');

   else if(action==='add'){const id=await ask('Provider ID'),url=await ask('API base URL'),key=await ask('API key environment variable name');const protocol=await choose('API protocol',['openai-compatible','anthropic','responses','google'].map(v=>item(v,v)));await send('/provider add '+[id,url,key,protocol].join(' '));}

   else if(action==='remove'){const settings=await c.store.readSettings(),id=await choose('Remove custom provider',Object.keys(settings.providers||{}).map(id=>item(id,id)));if(await choose('Remove '+id+'?',[item(false,'Cancel'),item(true,'Remove configuration')]))await send('/provider remove '+id);}

   else await send('/'+action+' '+await provider()+(action==='endpoint'?' '+await ask('API base URL'):''));return true;

  }

  if(['/login','/logout','/endpoint','/auth'].includes(name)){

   const id=await choose(name.slice(1),[...(name==='/login'||name==='/logout'?[item('apex','APEX account')]:[]),...(name==='/login'||name==='/auth'?[item('codex','Codex native'),item('claude','Claude native')]:[]),...Object.entries(await c.runtime.listProviders()).map(([id,p])=>item(id,p.name||id))]);

   await send(name+' '+id+(name==='/endpoint'?' '+await ask('API base URL'):''));return true;

  }

  if(name==='/models'){await send('/models '+await provider());return true;}

  if(name==='/pricing'){const selected=await modelMenu(c);if(selected)await send('/pricing '+selected.model+' '+await ask('Input USD per million tokens')+' '+await ask('Output USD per million tokens'));return true;}

  if(name==='/budget'&&!rest){await spendingMenu(c);return true;}

  const choices={

   '/permissions':[['read-only','Plan · read-only'],['ask','Build · ask'],['auto','Build · auto'],['bypass','Build · bypass permissions (includes shell execution)']],

   '/mode':[['plan','Plan'],['build','Build']],

   '/motion':[['full','Full animation'],['reduced','Reduced animation'],['off','Off']],

   '/context':[['inspect','Inspect assembled context'],['private','Private context'],['shared','Shared project context']],

   '/repo':[['status','Repository status'],['init','Initialize Git'],['connect','Connect remote'],['clone','Clone repository'],['sync','Sync repository'],['save','Save commit'],['push','Save and push']],

   '/share':[['export','Export chat file'],['import','Import chat file'],['publish','Publish chat to connected room']],

   '/pack':[['inspect','Inspect tool pack'],['install','Install tool pack']],

   '/room':[['status','Room status','See the room connected to this project'],['create','Create room','Use a collaboration server to start a shared room'],['join','Join using invitation','Paste the invitation your friend sent you'],['invite','Create invitation','Copy an invitation and send it privately'],['members','Members','See who is in the room'],['pull','Sync messages','Fetch the latest shared messages'],['say','Send message','Write a message to the shared room'],['leave','Leave room','Disconnect this project from the room']],

   '/memory':[['find','Search project memory']],

  };

  if(choices[name]){

   const title=name==='/repo'?'Repository':name[1].toUpperCase()+name.slice(2);

   const action=await choose(title,choices[name].map(([v,l,d])=>item(v,l,d)));let arg='';

   if(name==='/repo'&&action==='clone')arg=' '+JSON.stringify({remote:await ask('Git remote URL'),destination:await ask('Destination folder')});

   else if(name==='/repo'&&['connect','save','push'].includes(action))arg=' '+await ask(action==='connect'?'Git remote URL':'Commit message');

   else if(name==='/pack'||name==='/share'&&action!=='publish')arg=' '+await ask('File path');

   else if(name==='/room'&&['create','join'].includes(action))return run('/room',action);

   else if(name==='/room'&&action==='say')arg=' '+await ask('Message');

   else if(name==='/memory')arg=' '+await ask('Search project memory');

   await send(name+' '+action+arg);return true;

  }

  if(name==='/team'){const goal=await ask('What should the team finish?');if(goal)await send('/team '+goal);return true;}

  if(name==='/project-copy'){const folder=await ask('Copy project to folder');if(folder)await send(name+' '+folder);return true;}

  if(name==='/job'){

   const action=await choose('Jobs',[item('list','List saved jobs'),item('new','Create job'),item('show','Inspect job'),item('start','Start saved job'),item('resume','Resume reconciled job'),item('cancel','Cancel job')]);

   if(action==='list')await send('/job');

   else if(action==='new'){const goal=await ask('Job objective'),maxUSD=Number(await ask('Job allowance USD · 0 blocks paid requests'));if(!Number.isFinite(maxUSD)||maxUSD<0)throw Error('Enter a nonnegative allowance');await send('/job new '+JSON.stringify({goal,maxUSD}));}

   else{const rows=await c.store.records('jobs',{projectId:c.project().id}),id=await choose('Choose job',rows.map(j=>item(j.id,j.goal,j.status)));await send('/job '+action+' '+id);}return true;

  }

  if(name==='/commands'){const rows=await c.store.records('events',{projectId:c.project().id,type:'shell_command'}),id=await choose('Saved command receipts',rows.slice(-30).reverse().map(r=>item(r.id,r.data.command,'exit '+r.data.exitCode)));const action=await choose('Command receipt',[item('inspect','Inspect output'),item('send','Ask model about this output')]);await send('/commands '+(action==='send'?'send ':'')+id);return true;}

  if(name==='/skills'||name==='/plugin'){

   const ext=extensionManager(c.store.home),isSkill=name==='/skills';

   const action=await choose(isSkill?'Skills':'Plugins',[item('browse',isSkill?'Choose installed skill':'Browse catalogs'),item('install',isSkill?'Install local skill folder':'Install plugin from catalog'),item('enable','Enable'),item('disable','Disable')]);

   if(isSkill){if(action==='install')await send('/skills install '+await ask('Skill folder'));else{const rows=(await ext.skills(c.project(),{includeDisabled:action==='enable'})).filter(r=>action!=='enable'||r.disabled),id=await choose('Choose skill',rows.map(r=>item(r.id,r.id,r.description)));await send('/skills '+(action==='browse'?'show':action)+' '+id);}}

   else if(action==='browse'||action==='install'){const markets=await ext.markets();if(!markets.some(m=>m.id==='apex-official'))await ext.addMarket('builtin');const rows=await ext.search(''),id=await choose('Plugin catalog',rows.map(r=>item(r.id,r.name||r.id,r.description)));await send('/plugin '+(action==='browse'?'inspect':'install')+' '+id);}

   else{const rows=(await ext.list()).filter(r=>r.projectId===c.project().id),id=await choose('Installed plugins',rows.map(r=>item(r.id,r.name||r.id)));await send('/plugin '+action+' '+id);}return true;

  }

  return false;

 }

 return async(name,rest='')=>{if(!c.ui)return false;try{return await run(name,rest);}catch(error){if(error instanceof Cancelled){if(error.command)await c.dispatch(error.command);return true;}if(error.code==='APEX_MENU_CANCELLED')return true;throw error;}};

}
