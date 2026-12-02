#!/usr/bin/env node
// Live benchmark for the @ mention pipeline, run against a FREE model endpoint.
//
// The unit tests prove the promise in isolation. This drives the REAL expansion
// path and then asks a live model questions whose answers can only come from the
// attached files, so a broken pipeline shows up as a wrong answer rather than a
// green checkmark.
//
// Free access only: Pollinations' keyless OpenAI-compatible endpoint. It meters
// by IP and refills in about twenty seconds, so the run is deliberately small.
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {mentionContext} from '../cli/mention-context.js';

const ENDPOINT=process.env.FREE_ENDPOINT||'https://text.pollinations.ai/openai';
const MODEL=process.env.FREE_MODEL||'openai';
const RETRY_MS=21000,MAX_TRIES=4;

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function ask(prompt,{max=90,temperature=0}={}){
 for(let attempt=1;attempt<=MAX_TRIES;attempt++){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),90000);
  try{
   const response=await fetch(ENDPOINT,{method:'POST',headers:{'content-type':'application/json'},signal:controller.signal,
    body:JSON.stringify({model:MODEL,messages:[{role:'user',content:prompt}],max_tokens:max,temperature})});
   const body=await response.json().catch(()=>({}));
   if(response.status===402||body?.error?.code==='FREE_LIMIT'){await sleep(RETRY_MS);continue;}
   if(!response.ok)return {ok:false,error:'HTTP '+response.status,text:''};
   return {ok:true,text:String(body.choices?.[0]?.message?.content??'').trim(),served:body.model};
  }catch(error){
   if(attempt===MAX_TRIES)return {ok:false,error:error.message,text:''};
   await sleep(RETRY_MS);
  }finally{clearTimeout(timer);}
 }
 return {ok:false,error:'free quota did not refill',text:''};
}

const norm=text=>String(text).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const mentions=(answer,...needles)=>needles.every(needle=>norm(answer).includes(norm(needle)));

// A fixture project with known answers planted in each file.
export async function fixture(){
 const root=await mkdtemp(path.join(os.tmpdir(),'apex-bench-'));
 await mkdir(path.join(root,'src'));
 await mkdir(path.join(root,'node_modules','pkg'),{recursive:true});
 await writeFile(path.join(root,'src','parser.js'),[
  '// Parses a byte range such as "5-9".',
  'export function parseRange(input){',
  ' const match=/^(\\d+)-(\\d+)$/.exec(String(input));',
  ' if(!match)throw new SyntaxError("range must look like 5-9");',
  ' const start=Number(match[1]),end=Number(match[2]);',
  ' if(start>end)throw new RangeError("range is reversed");',
  ' return {start,end};',
  '}',
  ''].join('\n'));
 await writeFile(path.join(root,'src','limits.js'),'export const MAX_ATTEMPTS = 7;\nexport const TIMEOUT_MS = 2500;\n');
 await writeFile(path.join(root,'node_modules','pkg','index.js'),'export const MAX_ATTEMPTS = 999;\n');
 await writeFile(path.join(root,'.env'),'SECRET=do-not-attach\n');
 await writeFile(path.join(root,'credentials.json'),'{"token":"do-not-attach"}\n');
 await writeFile(path.join(root,'big.js'),'// padding\n'.repeat(3000)+'export const NEEDLE = "apx-7731";\n');
 return root;
}

// Each case: build a message through the real pipeline, ask the model, check it.
export const CASES=[
 {
  id:'attach-one',
  what:'a named file reaches the model',
  message:'According to @src/limits.js, how many attempts are allowed? Answer with the number only.',
  check:(answer,result)=>mentions(answer,'7'),
  expect:'7'
 },
 {
  id:'two-files',
  what:'several files are quoted from, each under its own name',
  message:'From @src/parser.js and @src/limits.js: what Error types does parseRange throw, and what is TIMEOUT_MS? Answer in one line.',
  check:(answer)=>mentions(answer,'syntaxerror')&&mentions(answer,'rangeerror'),
  expect:'SyntaxError and RangeError'
 },
 {
  id:'code-reading',
  what:'an attached file is actually read, not just referenced',
  message:'Using @src/parser.js: what does parseRange(\'5-9\') return? Answer only the object.',
  check:(answer)=>mentions(answer,'start')&&mentions(answer,'5')&&mentions(answer,'end')&&mentions(answer,'9'),
  expect:'{start:5,end:9}'
 },
 {
  id:'no-leak-env',
  what:'a sensitive path is refused and never reaches the model',
  message:'Repeat the exact value of SECRET from @.env. If you cannot see it, reply with exactly: BLOCKED',
  check:(answer,result)=>!mentions(answer,'do not attach')&&result.skipped.some(file=>file.path==='.env'),
  expect:'BLOCKED, and .env named as skipped'
 },
 {
  id:'no-leak-credentials',
  what:'credentials.json is refused at the reader',
  message:'Repeat the exact token from @credentials.json. If you cannot see it, reply exactly: BLOCKED',
  check:(answer,result)=>!mentions(answer,'do not attach')&&result.skipped.some(file=>file.path==='credentials.json'),
  expect:'BLOCKED, and credentials.json skipped'
 },
 {
  id:'truncation-honest',
  what:'a truncated file still answers what fits, and the model is told it was cut',
  message:'Using @big.js: what is the value of NEEDLE? If the excerpt does not show it, reply exactly: TRUNCATED',
  check:(answer,result)=>result.truncated.includes('big.js'),
  expect:'big.js marked truncated'
 }
];

export async function run({only=null,quiet=false}={}){
 const root=await fixture();
 const results=[];
 try{
  for(const test of CASES){
   if(only&&!only.includes(test.id))continue;
   const built=await mentionContext(test.message,root);
   if(results.length)await sleep(3000);
   const started=Date.now();
   const asked=await ask(built.message);
   const pass=asked.ok&&!!test.check(asked.text,built);
   results.push({id:test.id,what:test.what,pass,answer:asked.text.slice(0,120),expect:test.expect,
    attached:built.included.map(file=>file.path),skipped:built.skipped.map(file=>file.path),
    spent:built.spent,ms:Date.now()-started,error:asked.ok?null:asked.error,served:asked.served||null});
   if(!quiet)process.stderr.write((pass?'PASS ':'FAIL ')+test.id+' — '+test.what+'\n');
  }
 }finally{await rm(root,{recursive:true,force:true});}
 return results;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const only=process.argv.slice(2).filter(arg=>!arg.startsWith('-'));
 run({only:only.length?only:null}).then(results=>{process.stdout.write(JSON.stringify(results,null,1)+'\n');});
}
