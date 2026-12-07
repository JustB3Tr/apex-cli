import { realpath, stat, readFile, readdir, writeFile, mkdir, open, rename, link, unlink, copyFile } from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {privatePath,digest,scrub} from '../safe-content.js';

// This generated task board is the only model-readable file in private APEX state.
const modelPrivate=relative=>privatePath(relative)&&!/^\.apex\/teams\/[a-f0-9-]{36}\/TASKS\.md$/i.test(relative.replaceAll('\\','/'));

// A configured vault is local journaling context, not model-readable project
// source. Generic file tools refuse anything that resolves inside it, directly
// or through an alias, and future vault locations are already off limits.
export async function vaultGuard(root,options){
  const vaultPath=options?.vaultPath;
  if(typeof vaultPath!=='string'||!vaultPath)return null;
  const base=await realpath(root);let current=path.resolve(base,vaultPath),extra='';
  for(;;){
   let actual;
   try{actual=await realpath(current);}catch(e){if(e.code!=='ENOENT')throw e;const parent=path.dirname(current);if(parent===current)throw Error('Configured vault root cannot be resolved');extra=path.sep+path.basename(current)+extra;current=parent;continue;}
   // Windows and macOS resolve differently cased spellings to the same directory, so
   // 'notes/projectvault' reached a vault configured as 'Notes/ProjectVault'.
   const boundary=path.join(actual,extra),folded=process.platform==='win32'||process.platform==='darwin'?s=>s.toLowerCase():s=>s,text=folded(boundary);
   return {root:boundary,inside:p=>{const target=folded(path.resolve(p));return target===text||target.startsWith(text+path.sep);}};
  }
}
export function refuseVaultPath(guard,p){if(guard&&guard.inside(p))throw Object.assign(Error('Configured vault paths are not available to generic file tools'),{code:'APEX_VAULT_BOUNDARY'});}

export async function readBoundedFile(file,maxBytes){
 const handle=await open(file,'r');try{const info=await handle.stat();if(!info.isFile()||info.nlink>1)throw Object.assign(Error('Model file access excludes hard-linked or non-regular files'),{code:'APEX_UNSAFE_FILE'});if(info.size>maxBytes)throw Error(`File exceeds ${maxBytes} byte read limit`);const buffer=Buffer.alloc(maxBytes+1);let size=0;while(size<buffer.length){const {bytesRead}=await handle.read(buffer,size,buffer.length-size,size);if(!bytesRead)break;size+=bytesRead;}if(size>maxBytes)throw Error(`File exceeds ${maxBytes} byte read limit`);return buffer.subarray(0,size);}finally{await handle.close();}
}

export async function scopedPath(root, target='.', { write=false,allowPrivate=false }={}) {
  // NTFS resolves 'name:stream' to an alternate data stream on 'name', and that
  // path never collapses back to the file, so a guard that only ends a segment at
  // a separator let '.env:STASH' through while refusing '.env'. Judge the name
  // with the stream suffix removed, so every alias is judged as the file it names.
  const base=await realpath(root), resolved=path.resolve(base,target);
  const streamOwner=(p)=>{const s=String(p),start=/^[A-Za-z]:/.test(s)?2:0,i=s.indexOf(':',start);return i<0?s:s.slice(0,i);};
  const streamBase=streamOwner(resolved), streamed=streamBase!==resolved;
  // A stream form Windows will not resolve still names the file it wanted, so
  // refuse it before realpath can turn that refusal into a bare ENOENT.
  if (streamed && !allowPrivate && (modelPrivate(path.relative(base,streamBase))||modelPrivate(streamBase))) throw Error('Sensitive files are not available to model tools');
  const inside=p=>p===base||p.startsWith(base+path.sep);
  // A caller may hold an absolute path in a form the filesystem does not spell
  // back identically (a short name, a differently cased drive). Judge what the
  // path actually resolves to before calling a path inside the root an escape.
  if (!inside(resolved)) {
    let actual=null; try { actual=await realpath(resolved); } catch {}
    if (actual===null||!inside(actual)) throw Error('Path escapes the project root. Use project-relative paths; inspect list_files with path "." before choosing a file.');
  }
  // A private path that does not exist yet would otherwise surface as a bare
  // ENOENT from the realpath loop below. Refuse it by name first so existing and
  // missing private paths converge on the same sensitive-file refusal.
  if (!write && !allowPrivate && (modelPrivate(path.relative(base,resolved))||modelPrivate(path.relative(base,streamBase)))) throw Error('Sensitive files are not available to model tools');
  let current=resolved,canonical;
  while (true) {
    try { const actual=await realpath(current); if(!inside(actual))throw Error('Symlink escapes the project root');canonical=path.join(actual,path.relative(current,resolved));if(!inside(canonical))throw Error('Path escapes the project root. Use project-relative paths; inspect list_files with path "." before choosing a file.');break; }
    catch(e) { if(e.code!=='ENOENT'||!write)throw e;const parent=path.dirname(current);if(parent===current)throw e;current=parent; }
  }
  // Judge the name realpath produced as well: an 8.3 short name such as
 // 'ENV~1:stash' is not private itself, but it resolves to '.env:stash', and the
 // stream suffix has to come off that resolved name too or the colon defeats the check.
 if (!write && !allowPrivate && (modelPrivate(path.relative(base,resolved))||modelPrivate(path.relative(base,streamOwner(resolved)))||modelPrivate(path.relative(base,canonical))||modelPrivate(path.relative(base,streamOwner(canonical))))) throw Error('Sensitive files are not available to model tools');
  return canonical;
}
// Three readers share these bounds. They used to disagree: read_file attached a
// NUL-containing CSV that read_file_snapshot and read_range both refused, and the
// composer's @mention path used the loosest of the three.
export async function readUtf8Text(file,maxBytes=200000){const data=await readBoundedFile(file,maxBytes);if(data.includes(0))throw Error('Choose UTF-8 text');try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);}catch{throw Error('Choose UTF-8 text');}}
export async function fileRead(root,target,options={}){const guard=await vaultGuard(root,options),p=await scopedPath(root,target);refuseVaultPath(guard,p);if((await stat(p)).size>200000)throw Error('File exceeds 200KB tool limit');return scrub(await readUtf8Text(p,200000));}
export async function fileReadSnapshot(root,target,options={}){
 const guard=await vaultGuard(root,options),p=await scopedPath(root,target);refuseVaultPath(guard,p);const data=await readBoundedFile(p,200000),content=scrub(await readUtf8Text(p,200000));
 const result={path:target,content,sourceSHA256:digest(data),bytes:data.length,truncated:false};
 // Keep the complete structured result inside the runtime's 60k tool envelope,
 // including JSON escaping. The hash always describes the full original bytes.
 while(JSON.stringify(result).length>50000){result.content=result.content.slice(0,Math.floor(result.content.length*.75));result.truncated=true;result.readMore='Use read_range for omitted source; sourceSHA256 is the full-file hash.';}
 return result;
}
export async function fileList(root,target='.',options,vaultOptions) {
 const guard=await vaultGuard(root,vaultOptions),p=await scopedPath(root,target);refuseVaultPath(guard,p);
 let entries=(await readdir(p,{withFileTypes:true})).filter(x=>!x.isSymbolicLink()&&!modelPrivate(path.relative(root,path.join(p,x.name))));
 if(guard){const kept=[];for(const x of entries){const logical=path.join(p,x.name);if(guard.inside(logical))continue;try{if((await stat(logical)).nlink>1)continue;}catch{continue;}kept.push(x);}entries=kept;}
 const rows=entries.sort((a,b)=>a.name.localeCompare(b.name)).map(x=>({name:x.name,directory:x.isDirectory()}));
 if(options===undefined)return rows.slice(0,200);
 const {offset=0,limit=100}=options;if(!Number.isSafeInteger(offset)||offset<0||offset>100000||!Number.isSafeInteger(limit)||limit<1||limit>200)throw Error('Use offset 0-100000 and limit 1-200');
 return {path:target,entries:rows.slice(offset,offset+limit),offset,total:rows.length,nextOffset:offset+limit<rows.length?offset+limit:null,truncated:offset+limit<rows.length};
}
export async function fileReadRange(root,target,{startLine=1,endLine=startLine+119,maxChars=40000,vaultPath}={}){
 if(!Number.isSafeInteger(startLine)||startLine<1||!Number.isSafeInteger(endLine)||endLine<startLine||endLine-startLine>=500||!Number.isSafeInteger(maxChars)||maxChars<1||maxChars>60000)throw Error('Read 1-500 lines and at most 60000 characters');
 const guard=await vaultGuard(root,{vaultPath}),p=await scopedPath(root,target);refuseVaultPath(guard,p);if((await stat(p)).size>2000000)throw Error('File exceeds 2MB ranged-read limit');const data=await readBoundedFile(p,2000000),text=await readUtf8Text(p,2000000);
 const lines=text.split(/\r\n|\n|\r/),chosen=lines.slice(startLine-1,endLine),content=chosen.join('\n').slice(0,maxChars),actualEnd=chosen.length?startLine+content.split('\n').length-1:startLine-1;
 return {path:target,startLine,endLine:actualEnd,totalLines:lines.length,content:scrub(content),sourceSHA256:digest(data),citation:target+':'+startLine,bytes:data.length,truncated:chosen.join('\n').length>maxChars||endLine<lines.length,lineEndingsNormalized:true};
}
export async function fileWrite(root,target,content,{preserveExistingTests=false,allowPrivate=false,vaultPath}={}){
 if(typeof content!=='string'||Buffer.byteLength(content)>200000)throw Error('Write exceeds 200KB limit');
 if(!allowPrivate&&privatePath(target))throw Error('Sensitive file cannot be written');
 const p=await scopedPath(root,target,{write:true});refuseVaultPath(await vaultGuard(root,{vaultPath}),p);const relative=path.relative(await realpath(root),p);
 if(!allowPrivate&&privatePath(relative))throw Error('Sensitive canonical file cannot be written');
 let before=null;try{before=await readBoundedFile(p,2000000);}catch(error){if(error.code!=='ENOENT')throw error;}
 const testFile=/(^|[\\/])(?:tests?|__tests__)[\\/]|\.(?:test|spec)\.[^\\/]+$/i.test(relative);
 if(before!==null&&preserveExistingTests&&testFile)throw Object.assign(Error('Existing test file preserved. Use read_file and patch_file with its sourceSHA256 to update it, retaining imports and existing cases.'),{code:'TEST_OVERWRITE_BLOCKED'});
 await filePatch(root,target,{expectedHash:before===null?null:digest(before),content},{allowPrivate,vaultPath});
 return {written:target,bytes:Buffer.byteLength(content)};
}
export function withinOwnership(target,scopes){if(!scopes?.length)return true;const normal=v=>{const n=path.posix.normalize(v.replaceAll('\\','/')).replace(/^\.\//,'');return process.platform==='win32'?n.toLowerCase():n;};const t=normal(target);if(t.startsWith('../')||path.isAbsolute(t))return false;return scopes.some(s=>t===normal(s)||t.startsWith(normal(s).replace(/\/$/,'')+'/'));}

export async function assertOwnership(root,target,scopes){
 if(!scopes?.length)return;
 if(!withinOwnership(target,scopes))throw Error('Write outside assigned ownership');
 const base=await realpath(root),canonical=await scopedPath(root,target,{write:true});
 if(!withinOwnership(path.relative(base,canonical),scopes))throw Error('Canonical write path escapes assigned ownership');
}

// Capture the old inode before replacement. An intervening editor version is
// retained, and exclusive link creation never overwrites a newly created path.
// The retained backup also preserves writes from editors holding the old inode.
export async function filePatch(root,target,{expectedHash,replacements,content}={}, {scopes,allowPrivate=false,vaultPath}={}){
 if(expectedHash!==null&&!/^[a-f0-9]{64}$/.test(expectedHash||''))throw Object.assign(Error('Supply the exact source SHA256, or null to create a new file'),{code:'SOURCE_HASH_REQUIRED',recovery:'Read this file with read_file or read_range and copy its sourceSHA256 into expectedHash. No edit was made. Do not guess the hash or overwrite to bypass this check.'});
 const base=await realpath(root);if(!allowPrivate&&privatePath(target))throw Error('Sensitive file cannot be patched');await assertOwnership(root,target,scopes);const p=await scopedPath(root,target,{write:true});refuseVaultPath(await vaultGuard(root,{vaultPath}),p);if(!allowPrivate&&privatePath(path.relative(base,p)))throw Error('Sensitive canonical file cannot be patched');
 const lockFolder=await scopedPath(base,'.apex/file-locks',{write:true});await mkdir(lockFolder,{recursive:true});const lockPath=path.join(lockFolder,digest(p)+'.lock');let lock;
 try{lock=await open(lockPath,'wx',0o600);await lock.writeFile(JSON.stringify({pid:process.pid,path:target,createdAt:new Date().toISOString()}));}catch(e){if(lock){await lock.close().catch(()=>{});await unlink(lockPath).catch(()=>{});}if(e.code==='EEXIST')throw Error('Another or interrupted patch owns this file; inspect its saved lock before recovery');throw e;}
 let temp,backup,captured=false;
 try{
  let before=null;try{if((await stat(p)).size>2000000)throw Error('File exceeds 2MB patch limit');before=await readBoundedFile(p,2000000);}catch(e){if(e.code!=='ENOENT')throw e;}
  if((before===null?null:digest(before))!==expectedHash)throw Object.assign(Error('Source changed or the expected hash is incorrect; no patch applied. Re-read this file and copy its sourceSHA256 before reconsidering the edit.'),{code:'SOURCE_HASH_MISMATCH',recovery:'Read the current file with read_file or read_range, inspect the current content, and use its exact sourceSHA256. Do not overwrite or reuse a guessed hash.'});
  const bom=before!==null&&before.length>=3&&before[0]===0xEF&&before[1]===0xBB&&before[2]===0xBF;if(before?.includes(0))throw Error('Patch only UTF-8 text');let oldText='';try{if(before)oldText=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(before);}catch{throw Error('Patch only UTF-8 text');}
  let after;
  if(content!==undefined){if(typeof content!=='string'||Buffer.byteLength(content)>200000)throw Error('New content exceeds 200KB');if(replacements!==undefined)throw Error('Choose content or replacements');after=content;if(bom&&!after.startsWith('\uFEFF'))after='\uFEFF'+after;}
  else{
   if(before===null)throw Error('Creating a file requires content and expectedHash:null');if(!Array.isArray(replacements)||replacements.length<1||replacements.length>20)throw Error('Choose 1-20 exact replacements');after=oldText;
for(const r of replacements){
if(!r||typeof r!=='object'||Array.isArray(r))throw Error('Each replacement must be an object with the two string fields oldText and newText');
// Name the fields. A model that guesses {search,replace} used to get only 'Invalid bounded
// replacement', had nothing to correct against, and spent its whole turn retrying.
if(typeof r.oldText!=='string'||!r.oldText||typeof r.newText!=='string')throw Error('Each replacement needs string fields oldText (the exact text to find) and newText (what to put there). Received keys: '+(Object.keys(r).join(', ')||'none')+'.');
if(Buffer.byteLength(r.oldText)+Buffer.byteLength(r.newText)>200000)throw Error('A single replacement may not exceed 200 KB');
// Each replacement is resolved against the text as it stands after the earlier
// ones, so a batch edits exactly the file the caller read. Say which of the three
// ways a literal can miss instead of one generic refusal: a model that is told
// only "must match exactly once" cannot tell an absent string from a repeated one,
// and tends to retry the same guess. Nothing is written unless the whole batch lands.
let count=0,at=0;while((at=after.indexOf(r.oldText,at))>=0){count++;at+=r.oldText.length;}
if(count===0)throw Object.assign(Error('No part of this file matches that oldText, so nothing was applied. Re-read the file and copy the exact text, including indentation.'),{code:'PATCH_TEXT_NOT_FOUND'});
if(r.expectedOccurrences!==undefined){
if(!Number.isSafeInteger(r.expectedOccurrences)||r.expectedOccurrences<1||r.expectedOccurrences>10000)throw Error('Expected occurrences must be an integer from 1 to 10000');
if(count!==r.expectedOccurrences)throw Object.assign(Error('Literal occurrence count changed; no patch applied. Found '+count+' matches, expected '+r.expectedOccurrences+'. Re-read and count exact non-overlapping matches.'),{code:'PATCH_TEXT_COUNT'});
if(Buffer.byteLength(after)+count*(Buffer.byteLength(r.newText)-Buffer.byteLength(r.oldText))>2000000)throw Error('Patched file exceeds 2MB');
after=after.split(r.oldText).join(r.newText);
}else{
if(count>1)throw Object.assign(Error('That oldText matches '+count+' places here, so it is ambiguous and nothing was applied. Include more surrounding text so it matches once, or pass expectedOccurrences:'+count+' to replace all '+count+'.'),{code:'PATCH_TEXT_AMBIGUOUS'});
const first=after.indexOf(r.oldText);after=after.slice(0,first)+r.newText+after.slice(first+r.oldText.length);
}
}
 }
  const next=Buffer.from(after);if(next.length>2000000)throw Error('Patched file exceeds 2MB');if(before?.equals(next))return {path:target,changed:false,sourceSHA256:expectedHash};
  await mkdir(path.dirname(p),{recursive:true});
  // A colon in the basename turns this staging name into an alternate data stream
  // on a *new* file, so a refused 'notes.txt:stream' patch left a stray '.notes.txt'.
  // Refuse that shape up front and stage under a colon-free name.
  if(/[\x00-\x1f\\/:*?"<>|]/.test(path.basename(p)))throw Error('Choose a file name without control characters or reserved path characters');
  temp=path.join(path.dirname(p),'.apex-patch-'+digest(p).slice(0,16)+'-'+randomUUID()+'.tmp');await writeFile(temp,next,{flag:'wx',mode:before?(await stat(p)).mode:0o600});
  if(before!==null){const folder=await scopedPath(base,'.apex/patch-backups/'+randomUUID(),{write:true});await mkdir(folder,{recursive:true});backup=path.join(folder,path.basename(p));await rename(p,backup);captured=true;let capturedHash;try{capturedHash=digest(await readBoundedFile(backup,2000000));}catch{try{await copyFile(backup,p);}catch{}throw Error('Source changed during patch; latest version retained at '+backup);}if(capturedHash!==expectedHash){try{await copyFile(backup,p);}catch{}throw Error('Source changed during patch; latest version retained at '+backup);}}
  try{await link(temp,p);}catch(e){if(captured){try{await copyFile(backup,p);}catch{}}throw Error('Destination changed or exclusive patch installation unavailable; preserved backup: '+(backup||'new file not installed'));}
  return {path:target,changed:true,beforeSHA256:expectedHash,sourceSHA256:digest(next),bytes:next.length,backup:backup||null,policy:'Exact hash + exclusive installation; old version retained. External editors are not OS-locked.'};
 }finally{if(temp)await unlink(temp).catch(()=>{});await lock.close();await unlink(lockPath).catch(()=>{});}
}
