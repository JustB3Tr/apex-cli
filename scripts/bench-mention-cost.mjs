#!/usr/bin/env node
// Cost and latency profile for the @ mention pipeline.
//
// Attachments are not free: they ride along on every turn. This measures what
// the budget actually spends on realistic files, and how fast the index answers
// the composer while someone is typing.
import {mkdir,writeFile,rm,mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {mentionContext,listMentionFiles,mentionIndex,resetMentionIndex} from '../cli/mention-context.js';
import {rankMentions} from '../cli/file-mentions.js';

const KB=n=>Math.max(1,Math.round(n/1024))+' KB';
const limits={maxFiles:8,totalBytes:24000,perFileBytes:12000};

async function project(files){
 const root=await mkdtemp(path.join(os.tmpdir(),'apex-cost-'));
 for(const [name,body] of Object.entries(files)){
  const full=path.join(root,name);
  await mkdir(path.dirname(full),{recursive:true});
  await writeFile(full,body);
 }
 return root;
}

function codeFile(exportCount){
 const lines=[];
 for(let i=0;i<exportCount;i++){
  lines.push('export function handler'+i+'(input){');
  lines.push(' const value=Number(input)||0;');
  lines.push(' return value * '+(i+1)+';');
  lines.push('}');
  lines.push('');
 }
 return lines.join('\n');
}

const rows=[];
const root=await project({
 'src/small.js':codeFile(3),
 'src/medium.js':codeFile(40),
 'src/large.js':codeFile(160),
 'src/huge.js':codeFile(600)
});

try{
 for(const name of ['src/small.js','src/medium.js','src/large.js','src/huge.js']){
  const built=await mentionContext('@'+name,root,{limits});
  const file=built.included[0];
  const talk=Buffer.byteLength('@'+name,'utf8');
  rows.push({
   file:name,
   onDisk:KB(file.fullBytes),
   sent:KB(file.bytes),
   overhead:KB(built.spent-file.bytes),
   truncated:file.truncated
  });
 }

 // A typical multi-file question: how much of the budget does it use?
 const multi=await mentionContext('Compare @src/small.js and @src/medium.js and explain the difference.',root,{limits});
 rows.push({file:'(2-file question)',onDisk:'-',sent:KB(multi.bytes),overhead:KB(multi.spent-multi.bytes),truncated:multi.truncated.length>0});

 // Composer responsiveness: the walk and the cache.
 const many=[];
 for(let i=0;i<3000;i++)many.push('src/dir'+(i%40)+'/module'+i+'.js');
 let started=Date.now();
 for(let i=0;i<50;i++)rankMentions(many,'module'+(i%99));
 const rankMs=Date.now()-started;

 const wide=await project(Object.fromEntries(Array.from({length:2500},(_,i)=>['src/d'+String(i).padStart(3,'0')+'/f'+i+'.js','x'])));
 resetMentionIndex();
 started=Date.now();
 const cold=await listMentionFiles(wide);
 const coldMs=Date.now()-started;
 started=Date.now();
 await mentionIndex(wide);
 const indexMs=Date.now()-started;
 // A second call within the TTL is the one a person actually pays while
 // typing, so measure the hit rather than the walk behind it.
 started=Date.now();
 const hit=await mentionIndex(wide);
 const cachedMs=Date.now()-started;
 await rm(wide,{recursive:true,force:true});

 process.stdout.write('Attachments\n');
 process.stdout.write('  file                 on disk    sent   overhead  truncated\n');
 for(const row of rows){
  process.stdout.write('  '+row.file.padEnd(20)+String(row.onDisk).padStart(7)+String(row.sent).padStart(8)+String(row.overhead).padStart(10)+'   '+(row.truncated?'yes':'no')+'\n');
 }
 process.stdout.write('\nComposer\n');
 process.stdout.write('  rank 3,000 files x 50 keystrokes   '+rankMs+' ms\n');
 process.stdout.write('  walk 2,500 files (cold)            '+coldMs+' ms\n');
 process.stdout.write('  index first build                 '+indexMs+' ms\n');
 process.stdout.write('  index cache hit                   '+cachedMs+' ms ('+hit.files.length+' files)\n');
}finally{
 await rm(root,{recursive:true,force:true});
}
