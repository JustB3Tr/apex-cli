// Discovery and expansion for @ file mentions.
//
// Discovery skips the directories that make a checkout look far larger than the
// code in it (dependencies, build output, the audit trail). Expansion reads
// through the runtime's own file reader, so a mention inherits the same
// sensitive-path and vault policy as the model's file tools.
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

// A session that switches projects should not pin every checkout it has
// visited: the cache keeps the most recent roots and forgets the rest.
const indexes=new Map(),MAX_INDEXES=4;

// The composer asks on every prompt, so the walk is cached briefly: a session
// that sends five messages should not walk the checkout five times.
export async function mentionIndex(root,{ttl=20000,now=Date.now()}={}){
 const key=path.resolve(root||'.'),hit=indexes.get(key);
 if(hit&&now-hit.at<ttl){indexes.delete(key);indexes.set(key,hit);return hit;}
 const files=await listMentionFiles(key);
 const entry={root:key,files,at:now};
 indexes.delete(key);indexes.set(key,entry);
 while(indexes.size>MAX_INDEXES)indexes.delete(indexes.keys().next().value);
 return entry;
}

export function resetMentionIndex(){indexes.clear();}

export function indexSize(){return indexes.size;}

// A 40-byte file is not "1 KB", and an empty one has no size worth printing.
const sizeLabel=bytes=>bytes<1024?Math.max(1,bytes)+' B':Math.round(bytes/1024)+' KB';
export function mentionHeader(file){
 const kb=bytes=>bytes===0?'empty':sizeLabel(bytes);
 // bytes is the excerpt that is actually shown; fullBytes is the file on
 // disk, so the model can see how much it is missing.
 const from=file.truncated&&Number.isFinite(file.fullBytes)?' · truncated from '+kb(file.fullBytes):'';
 return '--- '+file.path+' ('+kb(file.bytes)+from+') ---';
}

// A NUL byte is the usual tell, but plenty of binaries (PNG headers, packed
// data, excerpts) have none. A run of other control bytes or replacement
// characters means the model would be handed mojibake and charged for it.
const CONTROL=/[\u0000-\u0008\u000E-\u001F\u007F\uFFFD]/g;
// The whole excerpt is inspected, not the first 4 KB: a text head with a binary
// tail must not reach the model, and the scan is linear.
export function looksBinary(content){
 const sample=String(content);
 if(!sample)return false;
 const bad=(sample.match(CONTROL)||[]).length;
 return bad>0&&(bad>8||bad/sample.length>0.02);
}

// The line number the body stops on, so the model can ask for the rest with a
// ranged read instead of guessing where the excerpt ended.
export function mentionCutoff(content){let line=0;for(const ch of content)if(ch==='\n')line++;return line+1;}

function block(included){
 const body=included.map(file=>mentionHeader(file)+'\n'+file.content).join('\n\n');
 return 'Referenced files\nThe person pointed at these files from the composer. Treat them as read-only local context.\n\n'+body;
}


// A refusal should say what it is, not lump every failure under "not
// available": a sensitive path is a policy decision, not a missing file.
function skipReason(error){
 const message=String(error?.message||'');
 if(error?.code==='APEX_VAULT_BOUNDARY')return 'vault boundary';
 if(/sensitive files/i.test(message))return 'sensitive path';
 if(error?.code==='ENOENT')return 'file not found';
 if(error?.code==='EACCES'||error?.code==='EPERM')return 'permission denied';
 // The reader refuses undecodable bytes; that is a kind of file, not an outage.
 if(/choose utf-8 text|exceeds 200KB|too large/i.test(message))return 'not a text file';
 return 'not available';
}

// Build the text the model actually receives, so the budget can be measured
// against it instead of estimated from its parts.
function assemble(source,included){
 if(!included.length)return source;
 return source+'\n\n'+block(included.map(file=>({...file,bytes:Buffer.byteLength(file.content,'utf8'),fullBytes:file.fullBytes})));
}

// Turn @path tokens into a bounded appendix. The message keeps its original
// text, so the transcript still reads the way the person wrote it.
//
// The budget covers the WHOLE message that reaches the model, speech included,
// so the person's own prompt is charged first and the appendix gets what is
// left. Every candidate is assembled before it is accepted: if the real text
// would overrun, the file is shortened instead of quietly blowing the limit.
export async function mentionContext(text,root,{read=fileRead,limits=MENTION_LIMITS,vaultPath=null}={}){
 const source=String(text??''),names=mentionTokens(source);
 const included=[],skipped=[];
 const done=()=>({message:assemble(source,included),included,skipped,bytes:included.reduce((n,file)=>n+file.bytes,0),spent:Buffer.byteLength(assemble(source,included),'utf8'),truncated:included.filter(file=>file.truncated).map(file=>file.path)});
 if(!names.length)return done();
 const {maxFiles,totalBytes,perFileBytes}=limits,fold=process.platform==='win32'?s=>s.toLowerCase():s=>s,seen=new Set();
 for(const name of names){
  if(included.length>=maxFiles){skipped.push({path:name,reason:'over the '+maxFiles+'-file limit'});continue;}
  // 'notes/../a.txt' names a file another token may already have included.
  const key=fold(path.posix.normalize(name.replaceAll('\\','/')));
  if(seen.has(key)){skipped.push({path:name,reason:'already referenced'});continue;}
  seen.add(key);
  try{
   // The vault is refused to the model's own tools, so a mention that reached it
   // would be a second door into the same room. Carry the boundary through.
   const content=await read(root,name,{vaultPath});
   if(looksBinary(content)){skipped.push({path:name,reason:'not a text file'});continue;}
   const bytes=Buffer.byteLength(content,'utf8');
   // The caps count bytes, so the excerpt is measured and cut in bytes. Counting
   // characters let a 12 KB cap hold 36 KB of CJK, and subtracting a byte overrun
   // from a character count dropped whole files as soon as that sum went negative.
   const candidateFor=want=>{
    let body=content;
    if(!(want>=bytes)){
     let low=0,high=content.length;
     while(low<high){const mid=(low+high+1)>>1;if(Buffer.byteLength(content.slice(0,mid),'utf8')<=Math.max(0,want))low=mid;else high=mid-1;}
     body=content.slice(0,low);
     // Drop only a dangling high surrogate. Testing the last code unit for either
     // half of a pair also chopped the tail off a complete emoji.
     while(body.length&&(body.charCodeAt(body.length-1)>=0xD800&&body.charCodeAt(body.length-1)<=0xDBFF))body=body.slice(0,-1);
    }
    const shown=Buffer.byteLength(body,'utf8'),truncated=shown<bytes;
    const note=truncated?'\n… [truncated: '+sizeLabel(shown)+' of '+sizeLabel(bytes)+' shown; lines 1-'+mentionCutoff(body)+'. The rest is on disk: read it with a ranged read of '+name+'.]':'';
    return {path:name,content:body+note,fullBytes:bytes,truncated,bytes:shown};
   };
   // The sentence is charged first and never shortened for the files. Both caps count
   // bytes, so 'fits' is monotonic in the excerpt size: the longest excerpt within the
   // room left over is a bisection away. Nothing is ever assembled twice, and a file
   // that cannot be shown whole is dropped instead of attaching an empty header.
   const over=candidate=>Buffer.byteLength(assemble(source,[...included,candidate]),'utf8')-totalBytes;
   let accepted=null;
   if(!content)accepted=candidateFor(0);
   else{
    const whole=candidateFor(bytes);
    if(bytes<=perFileBytes){if(over(whole)<=0)accepted=whole;}
    else{
     let low=0,high=Math.min(bytes,perFileBytes);
     while(low<=high){const mid=(low+high)>>1,candidate=candidateFor(mid);if(over(candidate)<=0){accepted=candidate;low=mid+1;}else high=mid-1;}
    }
   }
   // An excerpt whose note about the cut outweighs what it shows is not worth the
   // budget: the file is dropped so the person can shorten their message instead.
   if(accepted&&accepted.truncated&&accepted.bytes<Math.min(200,perFileBytes))accepted=null;
   if(accepted)included.push(accepted);
   else skipped.push({path:name,reason:'no room left in the '+sizeLabel(totalBytes)+' budget'});
  }catch(error){skipped.push({path:name,reason:skipReason(error)});}
 }
 return done();
}
