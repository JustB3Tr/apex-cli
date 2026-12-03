import {constants} from 'node:fs';
import {lstat,realpath,opendir,open,mkdir,rename,unlink,rmdir,link} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import core from '../obsidian-plugin/graph-core.cjs';
import {scopedPath} from './runtime/files.js';
import {digest,privatePath,scrub} from './safe-content.js';

// The portal's portable format is JSON containing Markdown, not an archive of
// arbitrary files. All limits apply before an import or export starts writing.
export const VAULT_TRANSFER_LIMITS=Object.freeze({
 maxEntries:2000,maxFiles:300,maxFileBytes:100000,maxTotalBytes:2000000,
 maxBundleBytes:5000000,maxPathBytes:400,maxDepth:20
});

const READ_FLAGS=constants.O_RDONLY|(constants.O_NOFOLLOW||0);
const CREATE_FLAGS=constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW||0);
const unsafe=message=>Object.assign(Error(message),{code:'APEX_UNSAFE_VAULT'});
const missing=error=>error?.code==='ENOENT';
const sameId=(a,b)=>a&&b&&a.dev===b.dev&&a.ino===b.ino;
const sameRevision=(a,b)=>sameId(a,b)&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
const identity=info=>({dev:info.dev,ino:info.ino,size:info.size,mtimeMs:info.mtimeMs,ctimeMs:info.ctimeMs});
const portableKey=value=>value.normalize('NFC').toLowerCase();
const standardPrivate=name=>/^(?:Private|Outbox)$/i.test(name);

// Private and Outbox are ordinary local note folders, not permission to traverse
// a nested .apex, credential, secret or other control path inside either one.
function controlName(name,{absolute=false}={}){
 if(standardPrivate(name)||(absolute&&/^APEX-Vault$/i.test(name)))return false;
 return privatePath(name)||/^(?:secrets?(?:[-_.]|$)|credentials?(?:[-_.]|$)|passwords?(?:[-_.]|$)|api[-_]?keys?(?:[-_.]|$)|private[-_]?keys?(?:[-_.]|$)|auth[-_]?tokens?(?:[-_.]|$))/i.test(name);
}
function validPart(part,{hidden=false}={}){
 return Boolean(part)&&part!=='.'&&part!=='..'&&(hidden||!part.startsWith('.'))&&
  !/[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/u.test(part)&&
  !/[. ]$/.test(part)&&! /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);
}

export function vaultRelativePath(value,{extension='.md'}={}){
 if(typeof value!=='string'||!value||Buffer.byteLength(value)>VAULT_TRANSFER_LIMITS.maxPathBytes||
    path.posix.isAbsolute(value)||path.win32.isAbsolute(value)||/^[a-z]:/i.test(value))throw unsafe('Choose a bounded, vault-relative file path');
 const normalized=value.replaceAll('\\','/'),parts=normalized.split('/');
 if(parts.length>VAULT_TRANSFER_LIMITS.maxDepth||parts.some(part=>!validPart(part)||controlName(part))||scrub(normalized)!==normalized)
  throw unsafe('Vault path contains traversal, a hidden/control name, or an unsafe filename');
 if(!normalized.toLowerCase().endsWith(extension))throw unsafe('Choose a '+extension+' file inside the vault');
 return normalized;
}

function localPath(value,base,{extension}={}){
 if(typeof value!=='string'||!value.trim()||value.length>4096||/[\x00-\x1f\x7f-\x9f]/.test(value)||
    /^(?:\\\\|\/\/)/.test(value)||/^[a-z][a-z0-9+.-]*:\/\//i.test(value)||
    value.split(/[\\/]/).includes('..')||scrub(value)!==value)
  throw unsafe('Choose a local path without traversal, network shares, or control characters');
 if(process.platform!=='win32'&&/^[a-z]:/i.test(value))throw unsafe('Choose a path on this local filesystem');
 const absolute=path.resolve(base,value),root=path.parse(absolute).root,parts=absolute.slice(root.length).split(/[\\/]/).filter(Boolean);
 if(!parts.length||parts.some(part=>!validPart(part,{hidden:true})||controlName(part,{absolute:true})))throw unsafe('Control or unsafe filesystem paths are not available');
 if(parts.at(-1).startsWith('.')||(extension&&!parts.at(-1).toLowerCase().endsWith(extension)))throw unsafe('Choose a visible '+(extension||'')+' file');
 return absolute;
}

// Check every component rather than accepting scopedPath's intentional support
// for in-root aliases. A Windows junction is reported by lstat as a symlink.
async function noLinksAbsolute(value,{allowMissingLeaf=false}={}){
 const absolute=path.resolve(value),root=path.parse(absolute).root;
 if(/^(?:\\\\|\/\/)/.test(absolute))throw unsafe('Network paths are not supported');
 const parts=absolute.slice(root.length).split(path.sep).filter(Boolean);let current=root;
 for(let i=0;i<parts.length;i++){
  current=path.join(current,parts[i]);let info;
  try{info=await lstat(current);}catch(error){if(missing(error)&&allowMissingLeaf&&i===parts.length-1)return null;throw error;}
  if(info.isSymbolicLink())throw unsafe('Symbolic links and junctions are not allowed: '+current);
  if(i<parts.length-1&&!info.isDirectory())throw unsafe('A parent path is not a directory');
 }
 return lstat(absolute);
}

async function projectRoot(store,projectId){
 const project=await store.getProject(projectId);
 if(!project.vaultPath)throw Error('No vault for this project. Use /vault init [PATH] to choose one; nothing was created.');
 const configured=path.resolve(project.vaultPath);
 // Validate control names in the configured path as well, but allow a hidden
 // ordinary parent folder and the conventional APEX-Vault root.
 const rootPart=path.parse(configured).root,parts=configured.slice(rootPart.length).split(/[\\/]/).filter(Boolean);
 if(parts.some(part=>!validPart(part,{hidden:true})||controlName(part,{absolute:true})))throw unsafe('The configured vault is inside a protected control path');
 const info=await noLinksAbsolute(configured);
 if(!info?.isDirectory())throw unsafe('The configured vault is not a directory');
 const root=await realpath(configured);
 return {project,root,rootIdentity:identity(info)};
}

// Check parents individually, including internal symlinks that scopedPath
// would otherwise permit. Missing descendants are permitted only for creation.
async function checkedPath(root,relative,{allowMissing=false,internal=false}={}){
 const parts=relative.replaceAll('\\','/').split('/');
 if(!parts.length||parts.some(p=>!validPart(p,{hidden:internal})||(!internal&&controlName(p))))throw unsafe('Unsafe vault path');
 let current=root,absent=false,info=null;
 for(let i=0;i<parts.length;i++){
  current=path.join(current,parts[i]);
  if(absent)continue;
  try{info=await lstat(current);}catch(error){if(missing(error)&&allowMissing){absent=true;info=null;continue;}throw error;}
  if(info.isSymbolicLink())throw unsafe('Symbolic links and junctions are not allowed in vault paths');
  if(i<parts.length-1&&!info.isDirectory())throw unsafe('A vault parent is not a directory');
 }
 const scoped=await scopedPath(root,relative,{write:allowMissing,allowPrivate:true});
 return {file:scoped,info:absent?null:info};
}

async function safeRead(file,maxBytes){
 const before=await lstat(file);
 if(before.isSymbolicLink()||!before.isFile()||before.nlink!==1)throw unsafe('Vault access excludes links, hard-linked files and non-regular files');
 if(before.size>maxBytes)throw Error('File exceeds the '+maxBytes+' byte limit');
 let handle;
 try{
  handle=await open(file,READ_FLAGS);
  const opened=await handle.stat();
  if(!sameRevision(before,opened)||!opened.isFile()||opened.nlink!==1)throw unsafe('File changed or became linked while opening');
  const buffer=Buffer.alloc(maxBytes+1);let length=0;
  while(length<buffer.length){const {bytesRead}=await handle.read(buffer,length,buffer.length-length,length);if(!bytesRead)break;length+=bytesRead;}
  if(length>maxBytes)throw Error('File exceeds the '+maxBytes+' byte limit');
  const final=await handle.stat(),atPath=await lstat(file);
  if(!sameRevision(opened,final)||!sameRevision(final,atPath)||atPath.isSymbolicLink()||final.nlink!==1||atPath.nlink!==1)
   throw unsafe('File changed or became linked while reading');
  return {data:buffer.subarray(0,length),info:identity(final)};
 }finally{await handle?.close();}
}

function textOf(data){
 if(data.includes(0))throw Error('Choose a UTF-8 Markdown note without NUL bytes');
 try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);}catch{throw Error('Choose valid UTF-8 Markdown');}
}
function frontmatterFields(text){
 const source=String(text).replace(/^\uFEFF/,'');
 if(!/^---[ \t]*\r?\n/.test(source))return null;
 const start=source.indexOf('\n')+1,tail=source.slice(start,Math.min(source.length,start+8193)),end=/^---[ \t]*\r?$/m.exec(tail);
 if(!end)return null;
 const fields={};
 for(const line of tail.slice(0,end.index).split(/\r?\n/)){
  const m=/^([A-Za-z_]+)[ \t]*:[ \t]*(.*)$/.exec(line);if(!m)continue;
  const key=m[1].toLowerCase();if(!['visibility','room','roomid','room_id','audience','recipients','kind','source','apex_id'].includes(key))continue;
  fields[key]=m[2].trim().replace(/^["']|["']$/g,'');
 }
 return fields;
}
// Room-aware like vault.js sharedNote: a directed room message or a generated
// Chats/Home index is private even when its frontmatter says visibility: shared.
function notePrivate(file,text){
 if(file.split('/').some(standardPrivate)||core.privateNote({file,text}))return true;
 const f=frontmatterFields(text);
 if(!f)return /^(?:Home\.md$|Chats(?:\/|$))/i.test(file);
 const broadcast=String(f.audience||'').trim().toLowerCase()==='broadcast';
 if(!broadcast){
  if(/^(?:Home\.md$|Chats(?:\/|$))/i.test(file))return true;
  const kind=(f.kind||'').toLowerCase();
  if(['chat','message'].includes(kind)||f.room||f.roomid||f.room_id||Object.hasOwn(f,'audience')||Object.hasOwn(f,'recipients')||/(?:^|\b)(?:room|chat|message):/i.test(f.source||'')||/^(?:room|chat|message|collaboration):/i.test(f.apex_id||''))return true;
 }
 if(!Object.hasOwn(f,'visibility')&&/^visibility:[ \t]*["']?private\b/mi.test(text))return true;
 return false;
}
function limitError(what){return Error('Vault '+what+' exceeds the bounded operation limit; no transfer was written');}

// strict scans reject links, oversized/binary notes and incomplete results.
// Browse/graph scans safely omit such entries and report a bounded view.
async function scan(root,{scope='local',strict=false,maxEntries=VAULT_TRANSFER_LIMITS.maxEntries,maxFiles=VAULT_TRANSFER_LIMITS.maxFiles,maxBytes=VAULT_TRANSFER_LIMITS.maxTotalBytes}={}){
 const notes=[],excluded={protected:0,private:0,unsafe:0};let visited=0,bytes=0,truncated=false,stop=false;
 const stopAt=what=>{if(strict)throw limitError(what);truncated=true;stop=true;};
 async function walk(relative='',depth=0){
  if(stop)return;
  if(depth>VAULT_TRANSFER_LIMITS.maxDepth){stopAt('depth');return;}
  const folder=relative?(await checkedPath(root,relative)).file:root;
  for await(const entry of await opendir(folder)){
   if(stop)break;
   if(++visited>maxEntries){stopAt('entry count');break;}
   const rel=relative?relative+'/'+entry.name:entry.name;
   if(!validPart(entry.name)||controlName(entry.name)||scrub(rel)!==rel){excluded.protected++;continue;}
   if(scope==='shared'&&standardPrivate(entry.name)){excluded.private++;continue;}
   let info;
   try{info=await lstat(path.join(folder,entry.name));}catch(error){if(!strict&&missing(error)){excluded.unsafe++;continue;}throw error;}
   if(info.isSymbolicLink()){
    if(strict)throw unsafe('Export refuses symbolic links and junctions within the selected vault');
    excluded.unsafe++;continue;
   }
   if(info.isDirectory()){await walk(rel,depth+1);continue;}
   if(!entry.name.toLowerCase().endsWith('.md'))continue;
   if(!info.isFile()||info.nlink!==1){if(strict)throw unsafe('Export refuses hard-linked or non-regular Markdown files');excluded.unsafe++;continue;}
   try{
    const file=vaultRelativePath(rel),resolved=await checkedPath(root,file),read=await safeRead(resolved.file,VAULT_TRANSFER_LIMITS.maxFileBytes),text=textOf(read.data);
    const isPrivate=notePrivate(file,text);
    if(scope==='shared'&&isPrivate){excluded.private++;continue;}
    if(strict&&scrub(text)!==text)throw unsafe('A selected note contains a recognized credential. Remove it before exporting; no bundle was written.');
    if(notes.length>=maxFiles){stopAt('note count');continue;}
    if(bytes+read.data.length>maxBytes){stopAt('note bytes');continue;}
    bytes+=read.data.length;
    notes.push({file,content:text,bytes:read.data.length,sourceHash:digest(read.data),private:isPrivate,identity:read.info,modifiedAt:new Date(read.info.mtimeMs).toISOString()});
   }catch(error){if(strict||!['APEX_UNSAFE_VAULT','ENOENT'].includes(error.code)&&!/exceeds|UTF-8|NUL/.test(error.message))throw error;excluded.unsafe++;}
  }
 }
 await walk();notes.sort((a,b)=>a.file.localeCompare(b.file));
 return {notes,bytes,visited,excluded,truncated:truncated||excluded.unsafe>0};
}

export async function listVaultNotes(store,projectId,{query='',graph=false}={}){
 if(typeof query!=='string'||query.length>1000)throw Error('Search is limited to 1000 characters');
 const current=await projectRoot(store,projectId),snapshot=await scan(current.root,graph?{maxEntries:3000,maxFiles:500,maxBytes:8000000}:{});
 const terms=query.toLowerCase().match(/[\p{L}\p{N}_]+/gu)||[];
 const notes=snapshot.notes.map(note=>{const body=String(note.content||'').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'');return {...note,excerpt:scrub(body).replace(/\s+/g,' ').trim().slice(0,140),score:terms.reduce((score,term)=>score+(note.file+'\n'+note.content).toLowerCase().includes(term),0)};})
  .filter(note=>!terms.length||note.score>0).sort((a,b)=>b.score-a.score||a.file.localeCompare(b.file));
 return {root:current.root,projectId,notes,excluded:snapshot.excluded,truncated:snapshot.truncated,limits:graph?{maxNotes:500,maxBytes:8000000,maxLinks:2000}:VAULT_TRANSFER_LIMITS};
}

export async function readVaultNote(store,projectId,file,{maxChars=12000}={}){
 file=vaultRelativePath(file);const current=await projectRoot(store,projectId),target=await checkedPath(current.root,file),read=await safeRead(target.file,VAULT_TRANSFER_LIMITS.maxFileBytes),raw=textOf(read.data),text=scrub(raw);
 return {file,root:current.root,projectId,bytes:read.data.length,sourceHash:digest(read.data),identity:read.info,private:notePrivate(file,raw),text:text.slice(0,maxChars),truncated:text.length>maxChars,redacted:text!==raw,policy:'Local untrusted reference; no model, room, or network request'};
}

const rootId=current=>({dev:current.rootIdentity.dev,ino:current.rootIdentity.ino});
const publicNote=note=>({path:note.file,bytes:note.bytes,sha256:note.sourceHash,private:note.private});

async function exportPlan(store,projectId,scope){
 if(!['shared','local'].includes(scope))throw Error('Choose shared or all local Markdown');
 const current=await projectRoot(store,projectId),snapshot=await scan(current.root,{scope,strict:true});
 const files=snapshot.notes.map(publicNote),key={projectId,root:current.root,rootIdentity:rootId(current),scope,files};
 return {current,snapshot,preview:{...key,bytes:snapshot.bytes,excluded:snapshot.excluded,hash:digest(JSON.stringify(key)),
  warning:'UNENCRYPTED Markdown export. Review contents before sharing; private notes and drafts are included only in all-local scope. Attachments, hidden/control files and recognized credentials are excluded or refused.'}};
}

export async function previewVaultExport(store,projectId,{scope='shared'}={}){
 return (await exportPlan(store,projectId,scope)).preview;
}

async function selectedExternal(current,input,{extension='.json',existing}={}){
 const selected=localPath(input,current.project.path,{extension});
 const info=await noLinksAbsolute(selected,{allowMissingLeaf:!existing});
 if(existing){if(!info?.isFile()||info.nlink!==1)throw unsafe('Bundle must be a regular, non-hard-linked file');}
 else if(info){if(info.nlink>1)throw unsafe('Destination is hard-linked; choose a new file');throw Error('Destination already exists; choose a new file. Nothing was overwritten.');}
 return selected;
}

export async function exportVaultBundle(store,projectId,input,preview){
 if(!preview||preview.projectId!==projectId||!['shared','local'].includes(preview.scope)||typeof preview.hash!=='string')throw Error('Review the exact vault export first');
 const planned=await exportPlan(store,projectId,preview.scope);
 if(planned.preview.hash!==preview.hash)throw Error('Vault changed since export preview; review it again. Nothing was written.');
 const destination=await selectedExternal(planned.current,input,{existing:false});
 const bundle={bundle:'apex-vault-export',version:1,project:scrub(planned.current.project.name||'Project'),exportedAt:new Date().toISOString(),scope:preview.scope,
  files:planned.snapshot.notes.map(note=>({path:note.file,content:note.content}))};
 const data=Buffer.from(JSON.stringify(bundle,null,1));
 if(data.length>VAULT_TRANSFER_LIMITS.maxBundleBytes)throw limitError('bundle bytes');
 // Recheck the project immediately before creating a new file. Exclusive
 // creation never replaces an existing note, export, hardlink or symlink.
 const latest=await projectRoot(store,projectId);
 if(latest.root!==planned.current.root||!sameId(latest.rootIdentity,planned.current.rootIdentity))throw Error('Project vault changed since preview');
 await noLinksAbsolute(path.dirname(destination));
 let handle,created=false;
 try{
  handle=await open(destination,CREATE_FLAGS,0o600);created=true;
  const opened=await handle.stat();if(!opened.isFile()||opened.nlink!==1)throw unsafe('Unsafe export destination');
  await handle.writeFile(data);await handle.sync();
  const after=await handle.stat(),atPath=await noLinksAbsolute(destination);
  if(!sameId(opened,after)||!sameId(after,atPath)||after.nlink!==1||atPath.nlink!==1)throw unsafe('Export destination changed while writing');
 }catch(error){
  if(error.code==='EEXIST')throw Error('Destination already exists; choose a new file. Nothing was overwritten.');
  if(created)error.message+=' A partial new export may remain at '+destination+'; inspect it before sharing.';
  throw error;
 }finally{await handle?.close();}
 return {file:destination,files:bundle.files.length,bytes:data.length,scope:preview.scope,encrypted:false,warning:'UNENCRYPTED: review the file and protect it before sharing.'};
}

function parseBundle(data){
 let bundle;try{bundle=JSON.parse(textOf(data));}catch(error){if(error.code==='APEX_UNSAFE_VAULT')throw error;throw Error('Expected a valid UTF-8 APEX vault export JSON bundle');}
 if(!bundle||bundle.bundle!=='apex-vault-export'||bundle.version!==1||!Array.isArray(bundle.files)||bundle.files.length>VAULT_TRANSFER_LIMITS.maxFiles)
  throw Error('Expected an APEX vault export version 1 with at most '+VAULT_TRANSFER_LIMITS.maxFiles+' Markdown files');
 const notes=[],seen=new Set();let total=0;
 for(const row of bundle.files){
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>key!=='path'&&key!=='content')||typeof row.content!=='string')
   throw unsafe('Each bundle entry must contain only a Markdown path and text content, not links or file metadata');
  const file=vaultRelativePath(row.path),key=portableKey(file),data=Buffer.from(row.content,'utf8');
  if(seen.has(key))throw unsafe('Bundle contains duplicate or case-equivalent paths');seen.add(key);
  if(row.content.includes('\0')||data.toString('utf8')!==row.content)throw unsafe('Bundle note is not valid UTF-8 text');
  if(scrub(row.content)!==row.content)throw unsafe('Bundle contains a recognized credential; remove it before importing');
  if(data.length>VAULT_TRANSFER_LIMITS.maxFileBytes)throw limitError('per-note bytes');
  total+=data.length;if(total>VAULT_TRANSFER_LIMITS.maxTotalBytes)throw limitError('total note bytes');
  notes.push({file,content:row.content,data,bytes:data.length,sha256:digest(data),private:notePrivate(file,row.content)});
 }
 // A file cannot also be a parent directory of another bundle entry.
 for(const note of notes){const parts=note.file.split('/');for(let i=1;i<parts.length;i++)if(seen.has(portableKey(parts.slice(0,i).join('/'))))throw unsafe('A bundle file is also used as a parent directory');}
 notes.sort((a,b)=>a.file.localeCompare(b.file));return {notes,total};
}

async function destinationState(root,file){
 const target=await checkedPath(root,file,{allowMissing:true});
 if(!target.info)return {exists:false};
 if(!target.info.isFile()||target.info.nlink!==1)throw unsafe('Import refuses linked or non-regular existing destinations');
 const read=await safeRead(target.file,VAULT_TRANSFER_LIMITS.maxFileBytes);
 return {exists:true,sha256:digest(read.data)};
}

function conflictName(file,hash,index){
 const folder=path.posix.dirname(file),name=path.posix.basename(file).replace(/\.md$/i,'');
 return vaultRelativePath((folder==='.'?'':folder+'/')+name+'.incoming-'+hash.slice(0,12)+(index?'-'+index:'')+'.md');
}

async function importPlan(store,projectId,input){
 const current=await projectRoot(store,projectId),source=await selectedExternal(current,input,{existing:true}),read=await safeRead(source,VAULT_TRANSFER_LIMITS.maxBundleBytes);
 await noLinksAbsolute(source);const parsed=parseBundle(read.data),sourceHash=digest(read.data);
 const reserved=new Set(parsed.notes.map(note=>portableKey(note.file))),claimed=new Set(),rows=[];
 for(const note of parsed.notes){
  const existing=await destinationState(current.root,note.file);let destination=note.file,disposition;
  if(!existing.exists)disposition='new';
  else if(existing.sha256===note.sha256)disposition='unchanged';
  else{
   for(let index=0;index<100;index++){
    const candidate=conflictName(note.file,note.sha256,index),key=portableKey(candidate);
    if(reserved.has(key)||claimed.has(key)||[...reserved].some(name=>name.startsWith(key+'/')))continue;
    const conflict=await destinationState(current.root,candidate);
    if(!conflict.exists){destination=candidate;disposition='conflict-copy';break;}
    if(conflict.sha256===note.sha256){destination=candidate;disposition='conflict-present';break;}
   }
   if(!disposition)throw Error('Could not find a safe, unused conflict-copy name; no import was written');
  }
  claimed.add(portableKey(destination));
  rows.push({path:note.file,destination,disposition,bytes:note.bytes,sha256:note.sha256,private:note.private,existingSHA256:existing.sha256||null});
 }
 const key={projectId,root:current.root,rootIdentity:rootId(current),source,sourceHash,rows};
 return {current,notes:parsed.notes,preview:{...key,bytes:parsed.total,hash:digest(JSON.stringify(key)),
  warning:'Local untrusted Markdown. Existing notes are never overwritten; changed notes get separate incoming copies.'}};
}

export async function previewVaultImport(store,projectId,input){return (await importPlan(store,projectId,input)).preview;}

async function ensureParents(root,relative){
 const parts=relative.split('/').slice(0,-1);let current=root;
 for(const part of parts){
  current=path.join(current,part);
  try{await mkdir(current,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  const info=await lstat(current);if(info.isSymbolicLink()||!info.isDirectory())throw unsafe('Import parent became a link or non-directory');
  await scopedPath(root,path.relative(root,current),{allowPrivate:true});
 }
}

export async function importVaultBundle(store,projectId,preview){
 if(!preview||preview.projectId!==projectId||typeof preview.source!=='string'||typeof preview.hash!=='string')throw Error('Review the exact vault import first');
 const plan=await importPlan(store,projectId,preview.source);
 if(plan.preview.hash!==preview.hash)throw Error('Bundle or destination changed since import preview; review it again. Nothing was written.');
 const contents=new Map(plan.notes.map(note=>[note.file,note.data])),written=[];
 try{
  for(const row of plan.preview.rows){
   if(!['new','conflict-copy'].includes(row.disposition))continue;
   const current=await projectRoot(store,projectId);
   if(current.root!==plan.current.root||!sameId(current.rootIdentity,plan.current.rootIdentity))throw Error('Project vault changed during import');
   await ensureParents(current.root,row.destination);
   const target=await checkedPath(current.root,row.destination,{allowMissing:true});
   if(target.info)throw Error('Destination appeared during import; no existing file was overwritten');
   let handle;
   try{
    handle=await open(target.file,CREATE_FLAGS,0o600);written.push(row.destination);
    const opened=await handle.stat();if(!opened.isFile()||opened.nlink!==1)throw unsafe('Unsafe import destination');
    await handle.writeFile(contents.get(row.path));await handle.sync();
    const after=await handle.stat(),atPath=await checkedPath(current.root,row.destination);
    if(!sameId(opened,after)||!sameId(after,atPath.info)||after.nlink!==1||atPath.info.nlink!==1)throw unsafe('Import destination changed while writing');
   }finally{await handle?.close();}
  }
 }catch(error){
  if(written.length)error.message+=' Import stopped; '+written.length+' new or partial file(s) were preserved: '+written.join(', ')+'.';
  throw error;
 }
 return {imported:written.length,files:written,unchanged:plan.preview.rows.filter(r=>r.disposition==='unchanged').length,
  conflicts:plan.preview.rows.filter(r=>r.disposition==='conflict-copy'||r.disposition==='conflict-present').map(r=>({path:r.path,incoming:r.destination,status:r.disposition})),overwritten:0};
}
