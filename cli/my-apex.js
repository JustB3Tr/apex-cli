// My APEX: personal pins and aliases. Everything here is explicit, local and
// reversible: a pin puts a command on Home, an alias gives a command your own
// name. Nothing is inferred, nothing is uploaded, and no alias may shadow a
// built-in command.
import {commandDescription,commandSearch} from './command-discovery.js';

export const PIN_LIMIT=12;
export const ALIAS_LIMIT=24;
const ALIAS_NAME=/^\/[a-z][a-z0-9_-]*$/;

export const item=(value,label,description='',search='')=>({value,label,description,search});

/** The stored preferences, normalized and bounded. */
export function preferences(settings={}){
 const pins=[],seen=new Set();
 for(const value of Array.isArray(settings.pins)?settings.pins:[]){
  if(typeof value!=='string')continue;
  const name=value.trim().toLowerCase();
  if(!name.startsWith('/')||seen.has(name)||pins.length>=PIN_LIMIT)continue;
  seen.add(name);pins.push(name);
 }
 const aliases={};
 let count=0;
 for(const [raw,target] of Object.entries(settings.aliases&&typeof settings.aliases==='object'?settings.aliases:{})){
  if(count>=ALIAS_LIMIT)break;
  const name=String(raw||'').trim().toLowerCase(),command=String(target||'').trim();
  if(!ALIAS_NAME.test(name)||!command.startsWith('/')||aliases[name])continue;
  aliases[name]=command;count++;
 }
 return {pins,aliases};
}

/** Why an alias name cannot be used, or an empty string when it is fine. */
export function aliasProblem(name,commands=[]){
 const value=String(name||'').trim().toLowerCase();
 if(!value)return 'Type a name such as /notes.';
 if(!value.startsWith('/'))return 'An alias starts with a slash.';
 if(!ALIAS_NAME.test(value))return 'Use letters, digits, - and _ after the slash.';
 const reserved=new Set((commands||[]).map(row=>String(row.command||row).toLowerCase()));
 if(reserved.has(value))return value+' is a built-in command. Choose another name.';
 return '';
}

/** The command list a person can choose from, with search text. */
export function commandChoices(commands=[]){
 return commands.filter(row=>row&&row.command).map(row=>item(row.command,row.command,commandDescription(row.command,row.description||''),commandSearch(row.command)));
}

/** Alias target for a typed name, or null when the name is not an alias. */
export function resolveAlias(name,aliases={},commands=[]){
 const value=String(name||'').trim().toLowerCase();
 if(!value.startsWith('/')||!aliases[value])return null;
 const reserved=new Set((commands||[]).map(row=>String(row.command||row).toLowerCase()));
 if(reserved.has(value))return null;
 return aliases[value];
}

/** The Home screen for managing pins and aliases. */
export async function myApexMenu(c){
 const {ui,store}=c;
 if(!ui||!store)return;
 const commands=ui.commands||[];
 let rounds=0;
 while(rounds++<50){
  const {pins,aliases}=preferences(await store.readSettings());
  const aliasNames=Object.keys(aliases);
  const items=[
   item('pin:add','Pin a command to Home','Keep the commands you use one keypress away','pin favourite'),
   ...(pins.length?[item('pin:remove','Unpin a command','Pinned now: '+pins.join(' '),'unpin remove')]:[]),
   item('alias:add','Create an alias','Give a command your own name, for example /notes','alias rename personal'),
   ...(aliasNames.length?[item('alias:remove','Remove an alias','Aliases now: '+aliasNames.join(' '),'alias delete')]:[]),
   item('back','Back to Home','Return to the Home menu','home return'),
  ];
  const choice=await ui.dialog({title:'My APEX',description:'Your own pins and aliases, stored on this computer. Nothing is uploaded and nothing is learned about you.',path:['Home','My APEX'],items});
  if(!choice||choice==='back')return;
  if(choice==='pin:add'){
   const target=await ui.dialog({title:'Pin a command',description:'Type to search every command, then Enter to pin it.',path:['Home','My APEX','Pin'],items:commandChoices(commands)});
   if(target===null)continue;
   const {pins}=preferences(await store.readSettings());
   if(pins.includes(target)){await ui.dialog({title:'Already pinned',description:target+' is already on Home.',items:[item('ok','Back','Continue')]});continue;}
   await store.writeSettings({pins:[...pins,target]});
   continue;
  }
  if(choice==='pin:remove'){
   const {pins}=preferences(await store.readSettings());
   const target=await ui.dialog({title:'Unpin a command',description:'Choose a pinned command to remove from Home.',path:['Home','My APEX','Unpin'],items:pins.map(name=>item(name,name,'Remove this pin from Home'))});
   if(target===null)continue;
   await store.writeSettings({pins:pins.filter(name=>name!==target)});
   continue;
  }
  if(choice==='alias:add'){
   const name=await ui.dialog({title:'Name your alias',description:'Type a name that starts with a slash, for example /notes. It must not shadow a built-in command.',path:['Home','My APEX','Alias'],input:true});
   if(name===null)continue;
   const problem=aliasProblem(name,commands);
   if(problem){await ui.dialog({title:'That name cannot be used',description:problem,items:[item('ok','Back','Choose another name')]});continue;}
   const target=await ui.dialog({title:'What does it run?',description:'Choose the command your alias runs. It behaves exactly like this command.',path:['Home','My APEX','Alias'],items:commandChoices(commands)});
   if(target===null)continue;
   const {aliases}=preferences(await store.readSettings());
   await store.writeSettings({aliases:{...aliases,[name.trim().toLowerCase()]:target}});
   continue;
  }
  if(choice==='alias:remove'){
   const {aliases}=preferences(await store.readSettings());
   const target=await ui.dialog({title:'Remove an alias',description:'Choose an alias to remove. The command it ran stays available.',path:['Home','My APEX','Aliases'],items:Object.entries(aliases).map(([name,command])=>item(name,name,'Runs '+command))});
   if(target===null)continue;
   await store.writeSettings({aliases:Object.fromEntries(Object.entries(aliases).filter(([name])=>name!==target))});
  }
 }
}
