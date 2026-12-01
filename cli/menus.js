import {personalTurnBudget} from '../server/turn-budget.js';
import path from 'node:path';
import {stat} from 'node:fs/promises';
import {localVault} from '../server/vault.js';
import {modelPrice} from '../server/runtime/providers.js';
import {mcpMarketplace,catalogRecipe} from '../server/mcp-catalog.js';
import {validateBaseURL} from '../server/runtime/providers.js';
import {executionMenu} from './execution-menu.js';

const item=(value,label,description='')=>({value,label,description});
export const EFFORTS=['auto','low','medium','high','xhigh','max'];
const cancelled=()=>{const error=Error('Menu cancelled');error.code='APEX_MENU_CANCELLED';throw error;};
const field=async(ui,title,placeholder='',secret=false)=>{const value=await ui.dialog({title,input:true,placeholder,secret});return value===null?cancelled():value.trim();};
const yes=async(ui,title,description='')=>await ui.dialog({title,description,items:[item(false,'No'),item(true,'Yes')]})===true;

export async function modelMenu(c,{configure=false}={}){
 const {ui}=c,providers=await c.runtime.listProviders(),presence=await c.vault.status();
 const state=(id,p)=>{const auth=presence.find(k=>k.provider===id);return p.local?'local':auth?.saved?'key saved':auth?.environment?'key from environment':'key needed';};
 const provider=await ui.dialog({title:'Choose provider',description:'Search providers. Selecting one loads its model catalog; a key already in your environment is used as is.',items:Object.entries(providers).map(([id,p])=>item(id,p.name||id,`${id} · ${state(id,p)}`))});
 if(provider===null)return null;const config=providers[provider];
 if(!config.baseURL){const url=await field(ui,'Provider endpoint · '+provider,'https://');if(!url)return null;const settings=await c.store.readSettings();await c.store.writeSettings({providerEndpoints:{...settings.providerEndpoints,[provider]:validateBaseURL(url)}});c.runtime.invalidateModels();}
 if(config.keyEnv&&!config.optionalKey&&!presence.some(k=>k.provider===provider&&(k.saved||k.environment))){
  const action=configure?'add':await ui.dialog({title:'Connect '+(config.name||provider),description:'This provider needs your own API key before you can chat.',items:[item('add','Add API key now','Hidden input; saved locally'),item('later','Choose model first','Add your key with /login before chatting')]});
  if(action===null)return null;
  if(action==='add'){const key=await field(ui,'API key · '+provider,'',true);if(!key)return null;await c.vault.set(provider,key);c.runtime.invalidateModels();}
 }
 ui.showLoading?.('Finding models','Looking up available models from '+(config.name||provider)+'...');
 const environmentKey=config.keyEnv&&!presence.some(k=>k.provider===provider&&k.saved)&&presence.some(k=>k.provider===provider&&k.environment);
 const rows=await c.runtime.listModels(provider);let choice=await ui.dialog({title:'Choose model · '+provider,description:(environmentKey?'Using '+config.keyEnv+' from your environment. ':'')+(rows.length?'Search and select a model, or choose Enter exact model ID.':'No models found. Check the connection or choose Enter exact model ID.'),items:[...rows.map(m=>item(m.id,m.id.slice(provider.length+1),m.contextLength?Math.round(m.contextLength/1000)+'k context':'')),item('__apex_manual_model__','Enter exact model ID','Use an ID from your provider')]});
 if(choice===null)return null;if(choice==='__apex_manual_model__'){choice=await field(ui,'Exact model ID','Paste the ID from your provider');if(!choice)return null;}
 const id=choice.startsWith(provider+':')?choice:provider+':'+choice;
 if(id.length>300||/\s|[\x00-\x1f]/.test(id)||id===provider+':')throw Error('Use an exact model ID');
 const row=rows.find(m=>m.id===id),previous=(await c.store.readSettings()).modelPrices?.[id];let rates;
 if(configure&&!config.local){
  if([row?.inputPrice,row?.outputPrice].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0))rates={inputPerMillion:row.inputPrice*1e6,outputPerMillion:row.outputPrice*1e6};
  else if(previous){modelPrice(previous);rates={inputPerMillion:previous.inputPerMillion,outputPerMillion:previous.outputPerMillion};}
  else{for(;;){const input=await field(ui,'Input price · USD per million tokens'),output=await field(ui,'Output price · USD per million tokens');if(!input||!output)return null;try{rates={inputPerMillion:Number(input),outputPerMillion:Number(output)};modelPrice(rates);break;}catch{const retry=await ui.dialog({title:'Check the prices',description:'Enter nonnegative numbers from your provider pricing page. Use 0 only when the model is free.',items:[item('retry','Try again'),item(null,'Cancel')]});if(retry!=='retry')return null;}}}
 }
 const settings=await c.store.readSettings(),metadata={...(row||{}),id,provider,local:config.local===true,observedAt:new Date().toISOString()};
 await c.store.writeSettings({modelMetadata:{...settings.modelMetadata,[id]:metadata},...(rates?{modelPrices:{...settings.modelPrices,[id]:{...rates,updatedAt:new Date().toISOString()}}}:{})});
 return {model:id,local:config.local===true,rates};
}

async function existingVaultFolder(c,initial){
 let folder=initial;
 for(;;){
  folder=folder??await field(c.ui,'Existing vault folder');if(!folder)return null;
  try{if((await stat(path.resolve(c.project().path,folder))).isDirectory())return folder;}catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;}
  const choice=await c.ui.dialog({title:'Folder not found',description:'Check the folder path and try again. No files were changed.',items:[item('retry','Try another folder'),item(null,'Cancel')]});
  if(choice!=='retry')return null;folder=undefined;
 }
}

export async function vaultSetupMenu(c,selected,folderOverride){
 const choice=selected??await c.ui.dialog({title:'Project vault',description:'Save project notes in an Obsidian-compatible folder, or skip for now.',items:[item('create','Create project vault',path.join(c.project().path,'APEX-Vault')),item('existing','Use existing vault'),item('custom','Create elsewhere'),item('skip','Skip vault setup')]});
 if(choice===null)return false;
 if(choice==='skip'){await c.store.writeSettings({vaultPreference:'disabled'});return true;}
 const folder=choice==='create'?path.join(c.project().path,'APEX-Vault'):choice==='existing'?await existingVaultFolder(c,folderOverride):(folderOverride??await field(c.ui,'New vault folder'));
 if(!folder)return false;const root=path.resolve(c.project().path,folder);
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
 try{return await ui.withOverlay(async()=>{
  const pathChoice=await ui.dialog({title:'Welcome to APEX',description:'Choose a model and start, or ask a question first. Esc closes this and returns to the composer. Everything can change later with /setup.',items:[item('quick','Quick setup','A few choices, with sensible defaults'),item('custom','Customize setup','Choose vault, permissions and execution now'),item('later','Explore first','Skip setup. No model needed yet.'),item('ask','Ask a question','Close this and type at the composer')]});
  if(pathChoice===null)return {cancelled:true};
  if(pathChoice==='later'||pathChoice==='ask'){await c.store.writeSettings({onboardingVersion:3,onboardingCompletedAt:new Date().toISOString()});return {completed:true,modelConfigured:false,ask:pathChoice==='ask'};}
  if(pathChoice==='quick'){
   const selected=await modelMenu(c,{configure:true});if(!selected)return {cancelled:true};
   const vault=await ui.dialog({title:'Add a notes vault?',description:'A local folder for project notes. You can add one later with /vault.',items:[item('skip','Not now'),item('create','Create a vault in this project'),item('existing','Use an existing vault')]});if(vault===null)return {cancelled:true};
   const folder=vault==='existing'?await existingVaultFolder(c):undefined;if(vault==='existing'&&!folder)return {cancelled:true};
   const old=await c.store.readSettings(),profile=old.executionProfiles?.[c.project().id],existingPermissions=old.permissions,permissions=existingPermissions||'ask',limit=old.maxTurnUSD??0,effective=personalTurnBudget({...old,maxTurnUSD:limit});
   const summary=await ui.dialog({title:effective===null?'Ready · no spending cap':'Ready · $'+effective+' per turn',description:'Model: '+selected.model+'. '+({ask:'Asks before actions',auto:'Approves routine edits automatically',bypass:'Approval prompts are bypassed','read-only':'Read-only mode'}[permissions]||permissions)+'. '+(profile?.mode==='docker'?'Commands use your Docker profile.':'Commands run on this computer.'),items:[item('start','Start using APEX'),item('custom','Change setup choices'),item(null,'Cancel')]});
   if(summary==='custom')return popupSetupAdvanced(c);
   if(summary!=='start')return {cancelled:true};
   if(!await vaultSetupMenu(c,vault,folder))return {cancelled:true};
   await c.setPermissions(permissions);await c.store.writeSettings({defaultModel:selected.model,defaultMode:permissions==='read-only'?'plan':'build',maxTurnUSD:limit,onboardingVersion:3,onboardingCompletedAt:new Date().toISOString()});c.select({model:selected.model,mode:permissions==='read-only'?'plan':'build'});return {completed:true};
  }
  return popupSetupAdvanced(c);
 });}catch(error){if(error.code==='APEX_MENU_CANCELLED')return {cancelled:true};throw error;}
}

async function popupSetupAdvanced(c){
 const {ui}=c;
 return ui.withOverlay(async()=>{
  if(!await vaultSetupMenu(c))return {cancelled:true};
  let add=await ui.dialog({title:'Add a provider?',description:'Your keys stay local. Choosing a model does not send a model request.',items:[item(false,'No'),item(true,'Yes')]});if(add===null)return {cancelled:true};
  while(add){
   const selected=await modelMenu(c,{configure:true});if(!selected)return {cancelled:true};if(selected){
    const save=await ui.dialog({title:'Save model?',description:selected.model,items:[item(false,'No'),item(true,'Yes')]});if(save===null)return {cancelled:true};if(save){
     await c.store.writeSettings({defaultModel:selected.model,defaultMode:'plan',setupCompletedAt:new Date().toISOString()});c.select({model:selected.model,mode:'plan'});
    }
   }
   add=await ui.dialog({title:'Add another provider?',items:[item(false,'No'),item(true,'Yes')]});if(add===null)return {cancelled:true};
  }
  const permissions=await ui.dialog({title:'Permissions',description:'Shells are not sandboxed. Change later with Ctrl+P.',items:[item('read-only','Plan · read-only','No model execution or edits'),item('ask','Build · ask','Approve model actions'),item('auto','Build · auto','Routine edits; other actions ask'),item('bypass','Build · bypass permissions','No approval prompts, including model shell commands')]});
  if(permissions===null)return {cancelled:true};await c.setPermissions(permissions);
  if(!await executionMenu(c))return {cancelled:true};
  if((await c.store.readSettings()).maxTurnUSD===undefined)await c.store.writeSettings({maxTurnUSD:0});
  while(true){const settings=await c.store.readSettings(),current=settings.maxTurnUSD,configured=!!(settings.defaultModel||c.model?.());const action=await ui.dialog({title:configured?'Ready to go':'Choose a model to chat',description:configured?'Per-turn limit: '+(current===0?'No limit (0)':'$'+current):'No model is connected yet. Connect one now, or run /model later.',items:[...(!configured?[item('model','Connect a model now')]:[]),item('finish',configured?'Finish setup':'Finish without a model'),item('budget','Change optional spending limit')]});if(action===null)return {cancelled:true};if(action==='finish')break;if(action==='budget')await spendingMenu(c);else if(action==='model'){const selected=await modelMenu(c,{configure:true});if(selected){await c.store.writeSettings({defaultModel:selected.model});c.select({model:selected.model,mode:'plan'});}}}

  await c.store.writeSettings({onboardingVersion:3,onboardingCompletedAt:new Date().toISOString()});
  return {completed:true};
 });
}

export async function effortMenu(c,value){
 const selected=value?({med:'medium'}[value.toLowerCase()]||value.toLowerCase()):await c.ui.dialog({title:'Reasoning effort',description:'Native control where supported; otherwise prompt guidance. Same spending cap.',items:EFFORTS.map(e=>item(e,e,e==='auto'?'Provider default':''))});
 if(selected===null)return;if(!EFFORTS.includes(selected))throw Error('Choose '+EFFORTS.join(', '));
 await c.store.writeSettings({defaultEffort:selected});c.print('Effort: '+selected);
}

async function ensureMcpBuild(c){if(c.mode()!=='plan')return true;const choice=await c.ui.dialog({title:'Allow MCP setup?',description:'MCP setup needs Build mode. Switch to Build with approval prompts, then continue?',items:[item(false,'Stay in Plan'),item(true,'Switch to Build')]});if(choice!==true)return false;if(!c.setPermissions)throw Error('Use /build to switch modes, then try again.');await c.setPermissions('ask');return true;}
export async function mcpMenu(c,id){
 try{return await c.ui.withOverlay(async()=>{
  let rows=(await c.runtime.listMcp()).filter(r=>!r.projectId||r.projectId===c.project().id);
  if(!id)id=await c.ui.dialog({title:'MCP servers',description:'Active = connected. Inactive servers do not start here.',items:[...rows.map(r=>item(r.id,r.name,r.connected?'active':r.enabled===false?'disabled':'inactive')),item('browse','Add from marketplace'),item('roblox','Roblox Studio','Built-in local connection; no extra plugin download'),item('paste','Paste MCP configuration','Use the JSON provided by the tool publisher'),item('custom','Set up custom MCP','Advanced: executable or HTTP address')]});
  if(id==='roblox'){
   if(!await ensureMcpBuild(c))return;
   const existing=rows.find(r=>r.name==='Roblox_Studio');if(existing)return mcpMenu(c,existing.id);
   const recipe=process.platform==='win32'?{command:'cmd.exe',args:['/d','/c','cd /d "%LOCALAPPDATA%\\Roblox" && mcp.bat'],envNames:['LOCALAPPDATA','USERPROFILE','APPDATA']}:{command:'/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP',args:[]};
   if(!['win32','darwin'].includes(process.platform))throw Error('Roblox Studio requires Windows or macOS');
   if(await yes(c.ui,'Connect Roblox Studio setup?','Open Studio and your game. In Assistant > Manage MCP Servers, enable Studio as MCP server. This saves the connection; approve Connect next.')){
    const saved=await c.runtime.addMcp({name:'Roblox_Studio',type:'stdio',projectId:c.project().id,...recipe});return mcpMenu(c,saved.id);
   }return;
  }
  if(id==='paste'){
   if(!await ensureMcpBuild(c))return;
   const text=await field(c.ui,'Paste MCP configuration','Publisher JSON, not API keys');if(!text)return;
   let value;try{value=JSON.parse(text);}catch{throw Error('Paste valid JSON from the server setup instructions');}
   let recipe=value;
   if(value?.mcpServers){const entries=Object.entries(value.mcpServers);if(!entries.length)throw Error('No servers in this configuration');const name=entries.length===1?entries[0][0]:await c.ui.dialog({title:'Choose server to add',items:entries.map(([name])=>item(name,name))});if(!name)return;recipe={name,...value.mcpServers[name]};}
   if(!recipe||typeof recipe!=='object'||Array.isArray(recipe))throw Error('Paste a single server object or mcpServers configuration');
   if(await yes(c.ui,'Save pasted MCP setup?','Review the publisher. Do not include literal secrets; use Configure credentials afterward. No server starts until you approve Connect.')){const saved=await c.runtime.addMcp({...recipe,type:recipe.type||(recipe.url?'http':'stdio'),projectId:c.project().id});return mcpMenu(c,saved.id);}return;
  }
  if(id==='custom'){
   if(!await ensureMcpBuild(c))return;
   const name=await field(c.ui,'Server name');if(!name)return;
   const type=await c.ui.dialog({title:'MCP connection',items:[item('http','HTTP endpoint'),item('stdio','Local executable')]});if(!type)return;
   const recipe={name,type,projectId:c.project().id};
   if(type==='http'){recipe.url=await field(c.ui,'MCP URL');recipe.authEnv=await field(c.ui,'Bearer token environment name · optional');}
   else{recipe.command=await field(c.ui,'Executable');recipe.args=[];while(await yes(c.ui,'Add an argument?'))recipe.args.push(await field(c.ui,'Argument · one value'));const names=await field(c.ui,'Environment variable names · comma separated, optional');recipe.envNames=names.split(',').map(v=>v.trim()).filter(Boolean);}
   if(await yes(c.ui,'Save MCP configuration?',name+' · connection still requires approval'))await c.runtime.addMcp(recipe);return;
  }
  if(!id)return;if(id==='browse'){
   const market=mcpMarketplace(c.store.home),entries=market.list(''),selected=await c.ui.dialog({title:'MCP marketplace',description:'Configuration only. Connections require separate approval.',items:entries.map(e=>item(e.id,e.name,e.description))});
   if(!selected)return;if(!await ensureMcpBuild(c))return;
   const entry=market.inspect(selected),recipe=catalogRecipe(entry,{home:c.store.home,project:c.project()});
   if(await yes(c.ui,'Add MCP configuration?',entry.name+' · third-party code starts only after approval'))await c.runtime.addMcp(recipe);
   return;
  }
  const row=rows.find(r=>r.id===id);if(!row)return;
  const action=await c.ui.dialog({title:row.name,description:row.type+' · '+(row.connected?'active':row.enabled===false?'disabled':'inactive'),items:[item('inspect','View configuration'),item(row.enabled===false?'enable':'disable',row.enabled===false?'Enable':'Disable / disconnect'),item('connect','Connect','Approval required'),item('auth','Configure credentials','Hidden input'),item('remove','Remove configuration')]});
  if(!action)return;
  if(action==='inspect'){await c.ui.dialog({title:row.name,description:row.type==='http'?row.url:row.command+' '+(row.args||[]).join(' '),items:[item(true,'Back')]});return;}
  if(action==='remove'&&!await yes(c.ui,'Remove this MCP configuration?',row.name))return;
  if(!await ensureMcpBuild(c))return;
  if(action==='auth'){
   const values={};for(const key of [...new Set([...(row.envNames||[]),...(row.authEnv?[row.authEnv]:[])])]){const value=await field(c.ui,key+' · hidden credential','',true);if(value)values[key]=value;}
   await c.runtime.setMcpAuth(id,values);
  }else if(action==='enable'||action==='disable')await c.runtime.setMcpEnabled(id,action==='enable');
  else if(action==='connect')await c.runtime.connectMcp({id,sessionId:c.session().id});
  else if(action==='remove')await c.runtime.removeMcp(id);
 });}catch(error){if(error.code==='APEX_MENU_CANCELLED')return;throw error;}
}
