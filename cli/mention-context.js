// Discovery and expansion for @ file mentions.
//
// Discovery skips the directories that make a checkout look far larger than the
// code in it (dependencies, build output, the audit trail). Expansion reads
// through the runtime's own file reader, so a mention inherits the same
// sensitive-path and sandbox policy as the model's file tools.
import {readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileRead} from '../server/runtime/files.js';
import {privatePath} from '../server/safe-content.js';
import {MENTION_LIMITS,mentionTokens} from './file-mentions.js';

const SKIP_DIRS=new Set(['.git','.hg','.svn','.apex','node_modules','.codex','artifacts','dist','build','out','coverage','.next','.nuxt','.turbo','.cache','.parcel-cache','.nyc_output','vendor','__pycache__','.venv','venv','target','.idea','.vs','tmp','.svelte-kit']);
const MAX_FILES=4000,MAX_DEPTH=9;

export function skippedDirectory(name){return SKIP_DIRS.has(String(name).toLowerCase());}

export async function listMentionFiles(root,{limit=MAX_FILES}={}){
 const files=[],stack=[{dir:root,rel:'',depth:0}];
 while(stack.length&&files.length<limit){
  const {dir,rel,depth}=stack.pop();
  let entries;try{entries=await readdir(dir,{withFileTypes:true});}catch{continue;}
  for(const entry of entries){
   if(files.length>=limit)break;
   const name=entry.name,next=rel?rel+'/'+name:name;
   // The list and the reader share one policy, so the menu never offers a
   // path that would be refused when the message is sent.
   if(entry.isDirectory()){if(depth>=MAX_DEPTH||skippedDirectory(name)||privatePath(next+'/'))continue;stack.push({dir:path.join(dir,name),rel:next,depth:depth+1});}
   else if(entry.isFile()&&name!=='.DS_Store'&&!privatePath(next))files.push(next);
  }
 }
 return files.sort((a,b)=>a.localeCompare(b));
}

const indexes=new Map();

// The composer asks on every prompt, so the walk is cached briefly: a session
// that sends five messages should not walk the checkout five times.
export async function mentionIndex(root,{ttl=20000,now=Date.now()}={}){
 const key=path.resolve(root||'.'),hit=indexes.get(key);
 if(hit&&now-hit.at<ttl)return hit;
 const files=await listMentionFiles(key);
 const entry={root:key,files,at:now};
 indexes.set(key,entry);
 return entry;
}

export function resetMentionIndex(){indexes.clear();}

function block(included){
 const body=included.map(file=>'--- '+file.path+' ('+Math.max(1,Math.round(file.bytes/1024))+' KB'+(file.truncated?' · truncated':'')+') ---\n'+file.content).join('\n\n');
 return 'Referenced files\nThe person pointed at these files from the composer. Treat them as read-only local context.\n\n'+body;
}

// Turn @path tokens into a bounded appendix. The message keeps its original
// text, so the transcript still reads the way the person wrote it.
export async function mentionContext(text,root,{read=fileRead,limits=MENTION_LIMITS}={}){
 const source=String(text??''),names=mentionTokens(source);
 const included=[],skipped=[];
 if(!names.length)return {message:source,included,skipped,bytes:0};
 const {maxFiles,totalBytes,perFileBytes}=limits;
 let remaining=totalBytes;
 for(const name of names){
  if(included.length>=maxFiles){skipped.push({path:name,reason:'over the '+maxFiles+'-file limit'});continue;}
  if(remaining<=0){skipped.push({path:name,reason:'over the size budget'});continue;}
  try{
   const content=await read(root,name);
   if(content.includes('\u0000')){skipped.push({path:name,reason:'not UTF-8 text'});continue;}
   const bytes=Buffer.byteLength(content,'utf8'),cap=Math.min(perFileBytes,remaining);
   const trimmed=content.slice(0,cap),truncated=bytes>cap;
   included.push({path:name,content:truncated?trimmed+'\n… [truncated: '+Math.max(1,Math.round(cap/1024))+' KB of '+Math.max(1,Math.round(bytes/1024))+' KB shown]':trimmed,bytes:Buffer.byteLength(trimmed,'utf8'),truncated});
   remaining-=Buffer.byteLength(trimmed,'utf8');
  }catch(error){skipped.push({path:name,reason:error?.code==='APEX_VAULT_BOUNDARY'?'vault boundary':'not available'});}
 }
 if(!included.length)return {message:source,included,skipped,bytes:0};
 const bytes=included.reduce((n,file)=>n+file.bytes,0);
 return {message:source+'\n\n'+block(included),included,skipped,bytes};
}
