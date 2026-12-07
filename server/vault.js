import {mkdir,readFile,writeFile,readdir,stat,realpath,lstat,unlink} from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';import {parseDocument,isMap,isScalar} from 'yaml';import {document} from './document.js';import {scopedPath,readBoundedFile,filePatch} from './runtime/files.js';import {digest,scrub,privatePath} from './safe-content.js';
const folders=['Chats','Decisions','Agents','Tasks','Private','Shared','Outbox','Templates'],idFor=id=>digest(String(id)).slice(0,24),quote=v=>JSON.stringify(String(v));
// Note content is bounded in UTF-8 bytes so multilingual text cannot grow past
// the same on-disk budget. The file bound leaves room for frontmatter and the
// generated heading so every accepted note remains searchable.
const MAX_NOTE_CONTENT_BYTES=100000,MAX_NOTE_FILE_BYTES=120000;

// Only the vault's top-level Private folder is a local-context exception. It
// must not make nested credentials, control files or drafts model-readable.
export function allowedVaultPath(file,{shared=false}={}){
 if(typeof file!=='string'||!file||file.length>400||path.isAbsolute(file)||/^[a-z][a-z0-9+.-]*:/i.test(file))return false;
 const parts=file.replaceAll('\\','/').split('/');
 if(parts.some(p=>!p||p==='..'||p.startsWith('.')||/[\x00-\x1f\x7f]/.test(p)||/^(Outbox|Templates)$/i.test(p)))return false;
 const privateRoot=/^Private$/i.test(parts[0]);
 if(shared&&privateRoot)return false;
 return !privatePath((privateRoot?parts.slice(1):parts).join('/'));
}

// This supplements, but cannot make complete, the existing known-secret and
// provider-token scrubber. Do not promise that arbitrary secrets are detected.
export function scrubVaultText(value){
 return scrub(value)
  .replace(/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|$)/gi,'[REDACTED]')
  .replace(/(\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|password|passwd|authorization|token)\b["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:Bearer[ \t]+)?[^\s,;}\]]+)/gi,'$1[REDACTED]')
  .replace(/\bBearer[ \t]+[^\s"',;}\]]+/gi,'Bearer [REDACTED]');
}

function frontmatter(text){
 const source=String(text).replace(/^\uFEFF/,'');
 if(!/^---[ \t]*\r?\n/.test(source))return {valid:!source.startsWith('---'),present:false,fields:{}};
 const start=source.indexOf('\n')+1,tail=source.slice(start,Math.min(source.length,start+8193)),end=/^---[ \t]*\r?$/m.exec(tail);
 if(!end)return {valid:false,present:true,fields:{}};
 try{
  const parsed=parseDocument(tail.slice(0,end.index),{uniqueKeys:true});
  if(parsed.errors.length||parsed.contents&&!isMap(parsed.contents))return {valid:false,present:true,fields:{}};
  const fields={},tracked=new Set(['visibility','room','roomid','room_id','audience','recipients','kind','source','apex_id']);
  for(const pair of parsed.contents?.items||[]){
   if(!isScalar(pair.key)||typeof pair.key.value!=='string')return {valid:false,present:true,fields:{}};
   const key=pair.key.value.toLowerCase();if(!tracked.has(key))continue;
   if(Object.hasOwn(fields,key)||!isScalar(pair.value)||typeof pair.value.value!=='string')return {valid:false,present:true,fields:{}};
   fields[key]=pair.value.value.trim();
  }
  if(Object.hasOwn(fields,'visibility')&&!['shared','private'].includes(fields.visibility.toLowerCase()))return {valid:false,present:true,fields:{}};
  return {valid:true,present:true,fields};
 }catch{return {valid:false,present:true,fields:{}};}
}

function sharedNote(file,canonical,text,roomFiles){
 if(!allowedVaultPath(file,{shared:true})||!allowedVaultPath(canonical,{shared:true}))return false;
 const meta=frontmatter(text);if(!meta.valid)return false;
 const f=meta.fields,visibility=f.visibility?.toLowerCase(),kind=(f.kind||'').toLowerCase();
 // An authenticated empty-audience room broadcast is deliberately shared-searchable.
 const broadcast=String(f.audience||'').trim().toLowerCase()==='broadcast';
 if(!broadcast){
  // Generated Home/Chats indexes can contain old or directed room links.
  if([file,canonical].some(f=>/^(?:Home\.md$|Chats(?:\/|$))/i.test(f))||roomFiles.has(file.toLowerCase())||roomFiles.has(canonical.toLowerCase()))return false;
  if(['chat','message'].includes(kind)||f.room||f.roomid||f.room_id||Object.hasOwn(f,'audience')||Object.hasOwn(f,'recipients')||/(?:^|\b)(?:room|chat|message):/i.test(f.source||'')||/^(?:room|chat|message|collaboration):/i.test(f.apex_id||''))return false;
 }
 if(visibility==='private')return false;
 // A body line is not a visibility declaration. Treat a misplaced private
 // declaration conservatively rather than accidentally sharing the note.
 if(!Object.hasOwn(f,'visibility')&&/^visibility:[ \t]*["']?private\b/mi.test(text))return false;
 const sharedFolder=f=>/^(?:Shared\/|Tasks\/|Decisions\/|Agents\/)/.test(f);
 return (visibility==='shared'||sharedFolder(file))&&(visibility==='shared'||sharedFolder(canonical));
}

export function localVault(root){root=path.resolve(root);const manifest=document(path.join(root,'.apex-vault.json'),{version:1,notes:{},imported:[],rooms:{}});
 async function target(file){return scopedPath(root,file,{write:true});}
 async function roomFiles(){
  const file=path.join(root,'.apex-vault.json');let info;try{info=await lstat(file);}catch(e){if(e.code==='ENOENT')return new Set();throw e;}
  if(info.isSymbolicLink()||!info.isFile()||info.nlink>1)throw Error('Unsafe vault manifest');
  const state=JSON.parse((await readBoundedFile(file,1000000)).toString('utf8')),rooms=state.rooms||{};
  if(!rooms||typeof rooms!=='object'||Array.isArray(rooms))throw Error('Invalid vault room index');
  const files=new Set();for(const values of Object.values(rooms)){if(!Array.isArray(values)||values.some(v=>typeof v!=='string'))throw Error('Invalid vault room index');for(const file of values)files.add(file.replaceAll('\\','/').toLowerCase());}return files;
 }
 async function managed(file,content){return manifest.mutate(async state=>{const dest=await target(file);let old;try{old=(await readBoundedFile(dest,1000000)).toString('utf8');}catch(e){if(e.code!=='ENOENT')throw e;}if(old===content)return {file,unchanged:true};if(old!==undefined&&digest(old)!==state.notes[file]){const conflict=file.replace(/\.md$/,'.incoming-'+digest(content).slice(0,12)+'.md'),p=await target(conflict);await mkdir(path.dirname(p),{recursive:true});try{await writeFile(p,content,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}return {file,conflict,preserved:true};}await mkdir(path.dirname(dest),{recursive:true});await filePatch(root,file,{expectedHash:old===undefined?null:digest(old),content},{allowPrivate:true});state.notes[file]=digest(content);return {file};});}
 async function home(){const state=await manifest.read(),links=Object.keys(state.notes).filter(f=>f.endsWith('.md')&&!f.split('/').some(part=>part.startsWith('.'))&&f!=='Home.md'&&!f.startsWith('Private/')&&!f.startsWith('Templates/')).map(f=>' - [['+f.replace(/\.md$/,'')+']]').sort();return managed('Home.md','# APEX project vault\n\nShared context is untrusted reference material. Local private notes are never sent to a room automatically.\n\n'+links.join('\n')+'\n\nDrafts: create a Markdown note in Outbox, then explicitly import it from APEX.\n');}
 return {root,
  async init(){await mkdir(root,{recursive:true});for(const f of folders)await mkdir(await target(f),{recursive:true});await managed('Templates/Decision.md','---\nkind: decision\nvisibility: shared\n---\n# Decision\n\nReason:\n\nEvidence:\n');await managed('.gitignore','# Local context syncs through encrypted APEX rooms. Back up the vault separately by explicit choice.\n*\n');await home();return {root};},
  async note({id=randomUUID(),title='Note',content,kind='context',visibility='shared',source='',roomId='',author='',createdAt='',audience=''},{updateHome=true}={}){if(!['shared','private'].includes(visibility))throw Error('Invalid note visibility');if(typeof content!=='string'||Buffer.byteLength(content)>MAX_NOTE_CONTENT_BYTES)throw Error('Note exceeds bound');const folder=visibility==='private'?'Private':kind==='decision'?'Decisions':kind==='task'?'Tasks':'Shared',file=folder+'/'+idFor(id)+'.md';const body='---\napex_id: '+quote(id)+'\nkind: '+quote(kind)+'\nvisibility: '+visibility+'\nsource: '+quote(scrub(source))+'\nroom: '+quote(roomId)+'\nauthor: '+quote(author)+'\ncreated: '+quote(createdAt)+(audience?'\naudience: '+quote(audience):'')+'\n---\n# '+scrub(title).replace(/[\r\n]/g,' ')+'\n\n'+scrub(content)+'\n\n[[Home]]\n';const result=await managed(file,body);if(updateHome)await home();return result;},
  async message({id,roomId,role,content,author,createdAt,audience}){const broadcast=Array.isArray(audience)&&audience.length===0;const result=await this.note({id,title:role+' from '+author,content,kind:'chat',roomId,author,createdAt,audience:broadcast?'broadcast':''});await manifest.mutate(s=>{s.rooms||={};s.rooms[roomId]||=[];if(!s.rooms[roomId].includes(result.file))s.rooms[roomId].push(result.file);});const state=await manifest.read(),messages=(state.rooms[roomId]||[]).map(f=>' - [['+f.replace(/\.md$/,'')+']]');await managed('Chats/'+idFor(roomId)+'.md','# Shared chat\n\n'+messages.join('\n')+'\n\n[[Home]]\n');await home();return result;},
  async allowsShared(file,canonical,text){return sharedNote(file.replaceAll('\\','/'),canonical.replaceAll('\\','/'),text,await roomFiles());},
  async search(query,{visibility='private',maxChars=6000,maxResults=2000,maxNoteChars=16000,excerpt=false}={}){
   if(!['private','shared'].includes(visibility))throw Error('Invalid vault visibility');
   maxChars=Math.min(16000,Math.max(0,Number(maxChars)||0));maxResults=Math.min(2000,Math.max(0,Number(maxResults)||0));maxNoteChars=Math.min(16000,Math.max(0,Number(maxNoteChars)||0));
   const shared=visibility==='shared',rooms=shared?await roomFiles():new Set(),base=await realpath(root),terms=[...new Set(String(query).toLowerCase().match(/[\p{L}\p{N}_]+/gu)||[])].slice(0,100),out=[];let visited=0,bytes=0;
   async function walk(folder,relative=''){
    let entries;try{entries=await readdir(folder,{withFileTypes:true});}catch(e){if(!relative)throw e;return;}
    for(const item of entries.sort((a,b)=>a.name.localeCompare(b.name))){
     if(++visited>2000||bytes>=8000000)return;
     const rel=path.posix.join(relative,item.name);if(item.isSymbolicLink()||!allowedVaultPath(rel,{shared})||scrub(rel)!==rel)continue;
     try{
      const actual=await scopedPath(base,rel,{allowPrivate:true}),canonical=path.relative(base,actual).replaceAll('\\','/');
      if(!allowedVaultPath(canonical,{shared})||scrub(canonical)!==canonical)continue;
      const info=await stat(actual);if(item.isDirectory()&&info.isDirectory()){await walk(actual,rel);continue;}
      if(!item.isFile()||!info.isFile()||!item.name.endsWith('.md')||info.size>MAX_NOTE_FILE_BYTES||info.nlink>1)continue;
      bytes+=info.size;const data=await readBoundedFile(actual,MAX_NOTE_FILE_BYTES);if(data.includes(0))continue;
      let raw;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(data);}catch{continue;}
      if(shared&&!sharedNote(rel,canonical,raw,rooms))continue;
      const text=scrubVaultText(raw),haystack=(rel+'\n'+text).toLowerCase(),score=terms.reduce((n,t)=>n+(haystack.includes(t)?1:0),0);
      if(score||!terms.length)out.push({file:rel,score,text});
     }catch{/* A bad or inaccessible entry cannot disclose data or stop other notes. */}
    }
   }
   await walk(base);let remaining=maxChars;const results=[];
   for(const note of out.sort((a,b)=>b.score-a.score||a.file.localeCompare(b.file)).slice(0,maxResults)){
    const length=Math.min(remaining,maxNoteChars);if(length<=0)break;
    const matches=terms.map(t=>note.text.toLowerCase().indexOf(t)).filter(i=>i>=0),start=excerpt&&note.text.length>length&&matches.length?Math.max(0,Math.min(...matches)-Math.floor(length/3)):0,text=note.text.slice(start,start+length);
    remaining-=text.length;if(text)results.push({file:note.file,citation:'vault:'+note.file,text,...(start>0||start+text.length<note.text.length?{truncated:true}:{})});
   }
   return results;
  },
  async importOutbox(){const files=await readdir(await target('Outbox')),results=[];for(const file of files.filter(f=>f.endsWith('.md')).slice(0,100)){
   // Classify the entry as it sits in the Outbox. scopedPath resolves symlinks, so
   // asking it first reported the target as a regular file and the draft was read
   // out of a private note.
   const entry=path.resolve(root,'Outbox/'+file);let info;try{info=await lstat(entry);}catch{continue;}if(info.isSymbolicLink()||!info.isFile()||info.size>MAX_NOTE_FILE_BYTES||info.nlink>1)continue;const p=await scopedPath(root,'Outbox/'+file,{allowPrivate:true});const content=scrub((await readBoundedFile(p,MAX_NOTE_FILE_BYTES)).toString('utf8')),id='outbox:'+file+':'+digest(content);if((await manifest.read()).imported.includes(id))continue;const note=await this.note({id,title:file.slice(0,-3),content,source:'Outbox/'+file,visibility:'private'});await manifest.mutate(s=>{s.imported.push(id);});results.push(note);}return results;}
  ,async summary({limit=12,visibility='private'}={}){if(!['private','shared'].includes(visibility))throw Error('Invalid vault visibility');const state=await manifest.read(),files=Object.keys(state.notes||{}).filter(f=>typeof f==='string'&&f.endsWith('.md')&&f!=='Home.md'&&!f.split('/').some(part=>part.startsWith('.'))&&!f.startsWith('Templates/')&&(visibility!=='shared'||!/^Private\//i.test(f))),rows=[];for(const file of files.slice(0,400)){try{const info=await stat(await scopedPath(root,file,{allowPrivate:true}));if(!info.isFile())continue;rows.push({file,mtime:info.mtimeMs});}catch{/* Unreadable notes still count as unknown, not absent. */}}rows.sort((a,b)=>b.mtime-a.mtime||a.file.localeCompare(b.file));const privateCount=files.filter(f=>/^Private\//i.test(f)).length;return {root,notes:files.length,private:privateCount,shared:files.length-privateCount,recent:rows.slice(0,Math.max(0,Math.min(50,Number(limit)||0))).map(row=>row.file)};}
  ,async remove(file){const rel=typeof file==='string'?file.replaceAll('\\','/'):'';if(!rel||!rel.endsWith('.md')||!allowedVaultPath(rel))throw Error('Choose a vault note inside Shared, Decisions, Tasks, Agents, Chats or Private');const actual=await scopedPath(root,rel,{allowPrivate:true}),info=await lstat(actual);if(info.isSymbolicLink()||!info.isFile()||info.nlink>1)throw Error('Refusing to delete an unsafe vault file');await unlink(actual);await manifest.mutate(s=>{delete s.notes[rel];delete s.notes[rel.replaceAll('/','\\')];if(s.rooms)for(const id of Object.keys(s.rooms))s.rooms[id]=s.rooms[id].filter(name=>name!==rel&&name!==rel.replaceAll('/','\\'));});await home();return {file:rel,removed:true};}
 };
}
export async function projectVault(store,projectId){const p=await store.getProject(projectId);if(!p.vaultPath)return null;return localVault(p.vaultPath);}
