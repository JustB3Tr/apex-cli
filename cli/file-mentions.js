// @ file mentions for the composer.
//
// Every other agent CLI lets you point at a file while you type; APEX did not.
// This module is deliberately free of filesystem access so the terminal can rank
// and complete mentions synchronously on every keystroke. Discovery and reading
// live in mention-context.js.

const TRAILING=/[.,;:!?)\]}'"`]+$/;
// A mention ends at whitespace or a closing bracket, so completing inside
// "(see @cli/ma)" keeps the bracket where the writer put it.
const STOP=/[\s)\]}>,;]/;
// A path the composer can actually hand back: no whitespace and none of the
// punctuation that ends a token, or the message would name a different file
// than the one the menu offered.
const SAFE_PATH=/^[^\s@]+$/;
export function mentionable(file){
 const name=String(file);
 // Brackets and commas are fine anywhere but the end, where the tokenizer reads
 // them as sentence punctuation rather than as part of the name.
 return SAFE_PATH.test(name)&&!TRAILING.test(name);
}

export function depthOf(file){let depth=0;for(const ch of String(file))if(ch==='/')depth++;return depth;}

export function directoryOf(file){const slash=String(file).lastIndexOf('/');return slash<1?'project root':String(file).slice(0,slash);}

function subsequence(hay,needle){if(!needle)return true;let i=0;for(const ch of hay){if(ch===needle[i]&&++i===needle.length)return true;}return false;}

// The mention under the caret, if any. `@` only starts a mention at the start of
// the line or after a separator, so an email address never turns into one.
export function activeMention(text,cursor){
 const value=String(text??'');
 const at=Math.max(0,Math.min(Number(cursor)||0,value.length));
 const match=/(^|[^A-Za-z0-9_@/.:-])@([^\s@]*)$/.exec(value.slice(0,at));
 if(!match)return null;
 const start=at-(match[2].length+1);
 let end=at;while(end<value.length&&!STOP.test(value[end]))end++;
 return {start,end,query:match[2]};
}

// Replace the active mention with a chosen path. A space follows only when the
// mention ends the line, so typing can continue without a stray gap mid-sentence.
export function completeMention(text,cursor,value){
 const source=String(text??''),active=activeMention(source,cursor);
 if(!active)return {text:source,cursor:Number(cursor)||0};
 // Windows separators are how half the world types a path; the message uses
 // forward slashes so the same mention resolves everywhere.
 const path=String(value).replaceAll('\\','/');
 // Keep the surrounding punctuation that the sent-message parser treats as
 // separate from the filename.
 const suffix=TRAILING.exec(source.slice(active.start+1,active.end))?.[0]||'';
 const end=active.end-suffix.length;
 const rest=source.slice(end),pad=rest===''?' ':'';
 const next=source.slice(0,active.start)+path+pad+rest;
 return {text:next,cursor:active.start+path.length+pad.length};
}

// Rank every file against what has been typed after the @. A basename match
// outranks a path match because that is how people think about files, and a
// shallow path outranks a deep one so `main.js` does not surface a vendored copy.
export function rankMentions(files,query,{limit=6}={}){
 const q=String(query??'').replace(/^@/,'').replaceAll('\\','/').replace(/^\.\//,'').trim().toLowerCase();
 if(!Array.isArray(files)||!files.length)return [];
 const scored=[];
 for(const file of files){
  if(!mentionable(file))continue;
  const lower=String(file).replaceAll('\\','/').toLowerCase();
  if(!q){scored.push({file,score:0});continue;}
  const slash=lower.lastIndexOf('/'),base=slash<0?lower:lower.slice(slash+1);
  let score;
  if(lower===q)score=0;
  else if(base===q)score=1;
  else if(base.startsWith(q))score=2;
  else if(lower.startsWith(q))score=3;
  else if(lower.includes('/'+q))score=4;
  else if(base.includes(q))score=5;
  else if(lower.includes(q))score=6;
  else if(subsequence(base,q))score=7;
  else continue;
  scored.push({file,score});
 }
 scored.sort((a,b)=>a.score-b.score||depthOf(a.file)-depthOf(b.file)||a.file.length-b.file.length||a.file.localeCompare(b.file));
 return scored.slice(0,Math.max(0,limit)).map(({file})=>({value:'@'+file,command:'@'+file,path:file,mention:true,description:directoryOf(file)}));
}

// Mention tokens in a message, in order and without repeats. Trailing
// punctuation is stripped so `see @cli/main.js.` still names the file.
export function mentionTokens(text){
 const out=[],seen=new Set();
 // The same leading separator rule the caret uses, so a mention offered after
 // '[' or '"' is also the one the sent message attaches.
 for(const match of String(text??'').matchAll(/(^|[^A-Za-z0-9_@/.:-])@([^\s@]+)/g)){
  const name=match[2].replace(TRAILING,'').replaceAll('\\','/');
  if(!name||seen.has(name))continue;
  seen.add(name);out.push(name);
 }
 return out;
}

export const MENTION_LIMITS={maxFiles:8,totalBytes:24000,perFileBytes:12000};
