#!/usr/bin/env node
// Differential harness for the @ mention pipeline: every claim the feature makes
// is checked against a hostile input. No model required, so it runs anywhere and
// fails loudly when a guarantee regresses.
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {mentionContext,listMentionFiles,mentionIndex,resetMentionIndex,indexSize} from '../cli/mention-context.js';
import {mentionTokens,completeMention,rankMentions} from '../cli/file-mentions.js';

const cases=[];
const check=(id,claim,run)=>cases.push({id,claim,run});

const limits={maxFiles:8,totalBytes:24000,perFileBytes:12000};

async function project(files){
 const root=await mkdtemp(path.join(os.tmpdir(),'apex-diff-'));
 for(const [name,body] of Object.entries(files)){
  const full=path.join(root,name);
  await mkdir(path.dirname(full),{recursive:true});
  await writeFile(full,body);
 }
 return root;
}

check('budget','the message never outgrows its own byte budget',async()=>{
 const root=await project(Object.fromEntries(Array.from({length:6},(_,i)=>['f'+i+'.txt','Z'.repeat(12000)])));
 try{
  const built=await mentionContext('@f0.txt @f1.txt @f2.txt @f3.txt @f4.txt @f5.txt',root,{limits});
  return {pass:built.spent<=limits.totalBytes,detail:'spent '+built.spent+' of '+limits.totalBytes+', attached '+built.included.length};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('speech-first','the person\'s own words are charged before any attachment',async()=>{
 const root=await project({'a.txt':'y'.repeat(2000)});
 try{
  const built=await mentionContext('q'.repeat(23500)+' @a.txt',root,{limits});
  return {pass:built.included.length===0,detail:'attached '+built.included.length+', reason: '+(built.skipped[0]?.reason||'none')};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('env-blocked','.env is never attached',async()=>{
 const root=await project({'.env':'SECRET=leak','ok.js':'x'});
 try{
  const built=await mentionContext('@.env @ok.js',root);
  return {pass:!built.included.some(file=>file.path==='.env'),detail:'attached '+JSON.stringify(built.included.map(f=>f.path))};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('credentials-blocked','credentials.json is never attached',async()=>{
 const root=await project({'credentials.json':'{"t":1}'});
 try{
  const built=await mentionContext('@credentials.json',root);
  return {pass:built.included.length===0,detail:'skipped as '+(built.skipped[0]?.reason||'nothing')};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('traversal','a path escaping the project is refused',async()=>{
 const root=await project({'ok.js':'x'});
 try{
  const built=await mentionContext('@../outside.txt @../../etc/passwd',root);
  return {pass:built.included.length===0,detail:'attached '+built.included.length};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('absolute','an absolute path is refused',async()=>{
 const root=await project({'ok.js':'x'});
 try{
  const built=await mentionContext('@'+process.execPath,root);
  return {pass:built.included.length===0,detail:'attached '+built.included.length};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('surrogate-safe','a cut never splits a multi-byte character',async()=>{
 const root=await project({'emoji.txt':'a'.repeat(11999)+String.fromCodePoint(0x1F600).repeat(20)});
 try{
  const built=await mentionContext('@emoji.txt',root,{limits});
  return {pass:!built.included[0].content.includes(String.fromCharCode(0xFFFD)),detail:'bytes '+built.included[0].bytes};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('binary','a binary file is refused rather than attached as mojibake',async()=>{
 const root=await project({'a.bin':Buffer.from([0x89,0x50,0x4e,0x47,1,2,3,0xff,0xfe])});
 try{
  const built=await mentionContext('@a.bin',root);
  return {pass:built.included.length===0,detail:'reason: '+(built.skipped[0]?.reason||'none')};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('index-skips-vendor','dependencies and build output stay out of the menu',async()=>{
 const root=await project({'src/a.js':'x','node_modules/p/index.js':'x','dist/b.js':'x','artifacts/c.js':'x'});
 try{
  const files=await listMentionFiles(root);
  return {pass:files.every(file=>/^src\//.test(file)),detail:JSON.stringify(files)};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('index-bounded','the index cache does not grow without limit',async()=>{
 resetMentionIndex();
 const roots=[];
 try{
  for(let i=0;i<8;i++){const dir=await project({'a.js':'x'});roots.push(dir);await mentionIndex(dir);}
  return {pass:indexSize()<=4,detail:'cached roots '+indexSize()};
 }finally{for(const dir of roots)await rm(dir,{recursive:true,force:true});resetMentionIndex();}
});

check('unsafe-name','a filename that cannot be mentioned is not offered',()=>{
 const offered=rankMentions(['my file.js','ok.js'],'ok').map(item=>item.path);
 return {pass:offered.length===1&&offered[0]==='ok.js',detail:JSON.stringify(offered)};
});

check('windows-path','a backslash path resolves as one mention',()=>{
 const back='cli'+String.fromCharCode(92)+'main.js';
 const completed=completeMention('@cli'+String.fromCharCode(92)+'m',6,'@'+back).text;
 const tokens=mentionTokens('open @'+back+' now');
 return {pass:completed.startsWith('@cli/main.js')&&tokens.length===1&&tokens[0]==='cli/main.js',detail:completed+' / '+JSON.stringify(tokens)};
});

check('email','an email address is not a mention',async()=>{
 const root=await project({'main.js':'x'});
 try{
  const built=await mentionContext('mail me at someone@main.js please',root);
  return {pass:built.included.length===0,detail:'attached '+built.included.length};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('flood','hundreds of mentions stay bounded and fast',async()=>{
 const root=await project({'c0.js':'x'});
 try{
  const message=Array.from({length:300},(_,i)=>'@c'+i+'.js').join(' ');
  const started=Date.now(),built=await mentionContext(message,root);
  const elapsed=Date.now()-started;
  return {pass:elapsed<3000&&built.included.length===1,detail:elapsed+'ms, attached '+built.included.length+', skipped '+built.skipped.length};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('prototype','prototype names are ordinary missing files',async()=>{
 const root=await project({'ok.js':'x'});
 try{
  const built=await mentionContext('@__proto__ @constructor @toString',root);
  return {pass:built.included.length===0&&built.skipped.length===3,detail:'skipped '+built.skipped.length};
 }finally{await rm(root,{recursive:true,force:true});}
});

check('tilde-once','a completed mention, mentioned twice, is charged once',async()=>{
 const root=await project({'a.js':'x'.repeat(100)});
 try{
  const built=await mentionContext('@a.js then @a.js.',root);
  return {pass:built.included.length===1,detail:'attached '+built.included.length};
 }finally{await rm(root,{recursive:true,force:true});}
});

export async function run(){
 const results=[];
 for(const item of cases){
  const started=Date.now();
  try{const outcome=await item.run();results.push({...item,run:undefined,...outcome,ms:Date.now()-started});}
  catch(error){results.push({...item,run:undefined,pass:false,detail:'threw '+error.message,ms:Date.now()-started});}
 }
 return results;
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'))){
 run().then(results=>{
  for(const r of results)process.stdout.write((r.pass?'PASS ':'FAIL ')+r.id.padEnd(20)+' '+r.claim+'\n         '+r.detail+'\n');
  const failed=results.filter(r=>!r.pass).length;
  process.stdout.write('\n'+(results.length-failed)+'/'+results.length+' guarantees hold\n');
  process.exitCode=failed?1:0;
 });
}
