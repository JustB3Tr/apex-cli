import path from 'node:path';
import {stat} from 'node:fs/promises';
import {localVault} from '../server/vault.js';
import {modelPrice} from '../server/runtime/providers.js';
import {mcpMarketplace,catalogRecipe} from '../server/mcp-catalog.js';
import {validateBaseURL} from '../server/runtime/providers.js';
import {executionMenu} from './execution-menu.js';

const item=(value,label,description='')=>({value,label,description});
export const EFFORTS=['auto','low','medium','high','xhigh','max'];
const cancelled=()=>{throw Error('Menu cancelled');};
const field=async(ui,title,placeholder='',secret=false)=>{const value=await ui.dialog({title,input:true,placeholder,secret});return value===null?cancelled():value.trim();};
const yes=async(ui,title,description='')=>await ui.dialog({title,description,items:[item(false,'No'),item(true,'Yes')]})===true;

export async function modelMenu(c,{configure=false}={}){
 const {ui}=c,providers=await c.runtime.listProviders(),presence=await c.vault.status();
 const provider=await ui.dialog({title:'Choose provider',description:'Search providers. Selecting one loads its model catalog.',items:Object.entries(providers).map(([id,p])=>item(id,p.name||id,`${id} · ${p.local?'local':presence.some(k=>k.provider===id&&(k.saved||k.environment))?'key ready':'key needed'}`))});
 if(provider===null)return null;const config=providers[provider];
 if(!config.baseURL){const url=await field(ui,'Provider endpoint · '+provider,'https://');if(!url)return null;const settings=await c.store.readSettings();await c.store.writeSettings({providerEndpoints:{...settings.providerEndpoints,[provider]:validateBaseURL(url)}});c.runtime.invalidateModels();}
 if(config.keyEnv&&!config.optionalKey&&!presence.some(k=>k.provider===provider&&(k.saved||k.environment))&&configure){
  const key=await field(ui,'API key · '+provider,'',true);if(!key)return null;
  await c.vault.set(provider,key);c.runtime.invalidateModels();
 }
 const rows=await c.runtime.listModels(provider),choice=await ui.dialog({title:'Choose model · '+provider,description:'Search by name, or type an exact model ID. No inference.',allowCustom:true,items:rows.map(m=>item(m.id,m.id.slice(provider.length+1),m.contextLength?Math.round(m.contextLength/1000)+'k context':''))});
 if(choice===null)return null;
 const id=choice.startsWith(provider+':')?choice:provider+':'+choice;
 if(id.length>300||/\s|[\x00-\x1f]/.test(id)||id===provider+':')throw Error('Use an exact model ID');
 const row=rows.find(m=>m.id===id);let rates;
 if(configure&&!config.local){
  if([row?.inputPrice,row?.outputPrice].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0))rates={inputPerMillion:row.inputPrice*1e6,outputPerMillion:row.outputPrice*1e6};
  else{const input=await field(ui,'Input price · USD per million tokens'),output=await field(ui,'Output price · USD per million tokens');if(!input||!output)throw Error('Enter both prices, including 0 only when explicitly free');rates={inputPerMillion:Number(input),outputPerMillion:Number(output)};modelPrice(rates);}
 }
 const settings=await c.store.readSettings(),metadata={...(row||{}),id,provider,local:config.local===true,observedAt:new Date().toISOString()};
 await c.store.writeSettings({modelMetadata:{...settings.modelMetadata,[id]:metadata},...(rates?{modelPrices:{...settings.modelPrices,[id]:{...rates,updatedAt:new Date().toISOString()}}}:{})});
 return {model:id,local:config.local===true,rates};
}

export async function vaultSetupMenu(c){
 const choice=await c.ui.dialog({title:'Project vault',items:[item('existing','Use existing vault'),item('create','Create project vault',path.join(c.project().path,'APEX-Vault')),item('custom','Create elsewhere'),item('skip','Skip vault setup')]});
 if(choice===null)return false;
 if(choice==='skip'){await c.store.writeSettings({vaultPreference:'disabled'});return true;}
 const folder=choice==='create'?path.join(c.project().path,'APEX-Vault'):await field(c.ui,choice==='existing'?'Existing vault folder':'New vault folder');
 if(!folder)return false;const root=path.resolve(c.project().path,folder);
 if(choice==='existing'&&!(await stat(root)).isDirectory())throw Error('Vault folder must exist');
 await localVault(root).init();await c.store.updateProject(c.project().id,{vaultPath:root});await c.store.writeSettings({vaultPreference:'enabled'});return true;
}

export async function spendingMenu(c){
 const cap=await c.ui.dialog({title:'Personal per-turn spending limit',description:'0 means no limit. API charges still apply.',items:[item(0,'No limit · 0'),item('custom','Set a USD limit')]});
 if(cap===null)return false;
 const entered=cap==='custom'?await field(c.ui,'USD per turn · 0 = no limit'):null;if(cap==='custom'&&!entered)return false;
 const value=cap==='custom'?Number(entered):cap;
 if(!Number.isFinite(value)||value<0||value>1000)throw Error('Choose 0 through 1000 USD');
 await c.store.writeSettings({maxTurnUSD:value});return true;
}

export async function popupSetup(c){
 const {ui}=c;
 return ui.withOverlay(async()=>{
  if(!await vaultSetupMenu(c))return {cancelled:true};
  let add=await yes(ui,'2 / 3 · Add a provider?','Your keys stay local. No model request.');
  while(add){
   const selected=await modelMenu(c,{configure:true});if(selected){
    if(await yes(ui,'Save model?',selected.model)){
     await c.store.writeSettings({defaultModel:selected.model,defaultMode:'plan',setupCompletedAt:new Date().toISOString()});c.select({model:selected.model,mode:'plan'});
    }
   }
   add=await yes(ui,'Add another provider?');
  }
  const permissions=await ui.dialog({title:'3 / 3 · Permissions',description:'Shells are not sandboxed. Change later with Ctrl+P.',items:[item('read-only','Plan · read-only','No model execution or edits'),item('ask','Build · ask','Approve model actions'),item('auto','Build · auto','Routine edits; other actions ask'),item('bypass','Build · bypass permissions','No approval prompts, including model shell commands')]});
  if(permissions===null)return {cancelled:true};await c.setPermissions(permissions);
  if(!await executionMenu(c))return {cancelled:true};
  if((await c.store.readSettings()).maxTurnUSD===undefined)await c.store.writeSettings({maxTurnUSD:0});
  while(true){const current=(await c.store.readSettings()).maxTurnUSD;const action=await ui.dialog({title:'Ready to go',description:'Per-turn limit: '+(current===0?'No limit (0)':'$'+current),items:[item('finish','Finish setup'),item('budget','Change optional spending limit')]});if(action===null)return {cancelled:true};if(action==='finish')break;await spendingMenu(c);}
  await c.store.writeSettings({onboardingVersion:3,onboardingCompletedAt:new Date().toISOString()});
  return {completed:true};
 });
}

export async function effortMenu(c,value){
 const selected=value?({med:'medium'}[value.toLowerCase()]||value.toLowerCase()):await c.ui.dialog({title:'Reasoning effort',description:'Native control where supported; otherwise prompt guidance. Same spending cap.',items:EFFORTS.map(e=>item(e,e,e==='auto'?'Provider default':''))});
 if(selected===null)return;if(!EFFORTS.includes(selected))throw Error('Choose '+EFFORTS.join(', '));
 await c.store.writeSettings({defaultEffort:selected});c.print('Effort: '+selected);
}

export async function mcpMenu(c,id){
 return c.ui.withOverlay(async()=>{
  let rows=(await c.runtime.listMcp()).filter(r=>!r.projectId||r.projectId===c.project().id);
  if(!id)id=await c.ui.dialog({title:'MCP servers',description:'Active = connected. Inactive servers do not start here.',items:[...rows.map(r=>item(r.id,r.name,r.connected?'active':r.enabled===false?'disabled':'inactive')),item('browse','Add from marketplace'),item('roblox','Roblox Studio','Built-in local connection; no extra plugin download'),item('paste','Paste MCP configuration','Use the JSON provided by the tool publisher'),item('custom','Set up custom MCP','Advanced: executable or HTTP address')]});
  if(id==='roblox'){
   if(c.mode()==='plan')throw Error('Switch to Build before setting up MCP');
   const existing=rows.find(r=>r.name==='Roblox_Studio');if(existing)return mcpMenu(c,existing.id);
   const recipe=process.platform==='win32'?{command:'cmd.exe',args:['/d','/c','cd /d "%LOCALAPPDATA%\\Roblox" && mcp.bat'],envNames:['LOCALAPPDATA','USERPROFILE','APPDATA']}:{command:'/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP',args:[]};
   if(!['win32','darwin'].includes(process.platform))throw Error('Roblox Studio requires Windows or macOS');
   if(await yes(c.ui,'Connect Roblox Studio setup?','Open Studio and your game. In Assistant > Manage MCP Servers, enable Studio as MCP server. This saves the connection; approve Connect next.')){
    const saved=await c.runtime.addMcp({name:'Roblox_Studio',type:'stdio',projectId:c.project().id,...recipe});return mcpMenu(c,saved.id);
   }return;
  }
  if(id==='paste'){
   if(c.mode()==='plan')throw Error('Switch to Build before setting up MCP');
   const text=await field(c.ui,'Paste MCP configuration','Publisher JSON, not API keys');if(!text)return;
   let value;try{value=JSON.parse(text);}catch{throw Error('Paste valid JSON from the server setup instructions');}
   let recipe=value;
   if(value?.mcpServers){const entries=Object.entries(value.mcpServers);if(!entries.length)throw Error('No servers in this configuration');const name=entries.length===1?entries[0][0]:await c.ui.dialog({title:'Choose server to add',items:entries.map(([name])=>item(name,name))});if(!name)return;recipe={name,...value.mcpServers[name]};}
   if(!recipe||typeof recipe!=='object'||Array.isArray(recipe))throw Error('Paste a single server object or mcpServers configuration');
   if(await yes(c.ui,'Save pasted MCP setup?','Review the publisher. Do not include literal secrets; use Configure credentials afterward. No server starts until you approve Connect.')){const saved=await c.runtime.addMcp({...recipe,type:recipe.type||(recipe.url?'http':'stdio'),projectId:c.project().id});return mcpMenu(c,saved.id);}return;
  }
  if(id==='custom'){
   if(c.mode()==='plan')throw Error('Switch to Build before installing MCP');
   const name=await field(c.ui,'Server name');if(!name)return;
   const type=await c.ui.dialog({title:'MCP connection',items:[item('http','HTTP endpoint'),item('stdio','Local executable')]});if(!type)return;
   const recipe={name,type,projectId:c.project().id};
   if(type==='http'){recipe.url=await field(c.ui,'MCP URL');recipe.authEnv=await field(c.ui,'Bearer token environment name · optional');}
   else{recipe.command=await field(c.ui,'Executable');recipe.args=[];while(await yes(c.ui,'Add an argument?'))recipe.args.push(await field(c.ui,'Argument · one value'));const names=await field(c.ui,'Environment variable names · comma separated, optional');recipe.envNames=names.split(',').map(v=>v.trim()).filter(Boolean);}
   if(await yes(c.ui,'Save MCP configuration?',name+' · connection still requires approval'))await c.runtime.addMcp(recipe);return;
  }
  if(!id)return;if(id==='browse'){
   const market=mcpMarketplace(c.store.home),entries=market.list(''),selected=await c.ui.dialog({title:'MCP marketplace',description:'Configuration only. Connections require separate approval.',items:entries.map(e=>item(e.id,e.name,e.description))});
   if(!selected)return;if(c.mode()==='plan')throw Error('Switch to Build before installing MCP');
   const entry=market.inspect(selected),recipe=catalogRecipe(entry,{home:c.store.home,project:c.project()});
   if(await yes(c.ui,'Add MCP configuration?',entry.name+' · third-party code starts only after approval'))await c.runtime.addMcp(recipe);
   return;
  }
  const row=rows.find(r=>r.id===id);if(!row)return;
  const action=await c.ui.dialog({title:row.name,description:row.type+' · '+(row.connected?'active':row.enabled===false?'disabled':'inactive'),items:[item('inspect','View configuration'),item(row.enabled===false?'enable':'disable',row.enabled===false?'Enable':'Disable / disconnect'),item('connect','Connect','Approval required'),item('auth','Configure credentials','Hidden input'),item('remove','Remove configuration')]});
  if(!action)return;
  if(action==='inspect'){await c.ui.dialog({title:row.name,description:row.type==='http'?row.url:row.command+' '+(row.args||[]).join(' '),items:[item(true,'Back')]});return;}
  if(action==='remove'&&!await yes(c.ui,'Remove this MCP configuration?',row.name))return;
  if(c.mode()==='plan')throw Error('Switch to Build before changing or connecting MCP');
  if(action==='auth'){
   const values={};for(const key of [...new Set([...(row.envNames||[]),...(row.authEnv?[row.authEnv]:[])])]){const value=await field(c.ui,key+' · hidden credential','',true);if(value)values[key]=value;}
   await c.runtime.setMcpAuth(id,values);
  }else if(action==='enable'||action==='disable')await c.runtime.setMcpEnabled(id,action==='enable');
  else if(action==='connect')await c.runtime.connectMcp({id,sessionId:c.session().id});
  else if(action==='remove')await c.runtime.removeMcp(id);
 });
}
