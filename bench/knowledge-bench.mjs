#!/usr/bin/env node
// Knowledge questions, answered by the same model through two harnesses.
//
// This exists to make one point measurable: on a knowledge benchmark the agent
// loop contributes nothing. If both harnesses score the same, the harness is not
// the variable under test - which is why HLE cannot tell you anything about a
// coding harness, and why Terminal-Bench can.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const exec=promisify(execFile);
const MODEL=process.env.BENCH_MODEL||'gpt-oss:20b';
const BASE=process.env.BENCH_BASE||'http://127.0.0.1:11434/v1';
const APEX_ROOT=process.env.BENCH_APEX||process.cwd();

// Each answer is checked as a whole token so a stray digit cannot pass by accident.
export const QUESTIONS=[
 {q:'What is the chemical symbol for tungsten?',accept:['\\bW\\b'],label:'W'},
 {q:'In which year was the Treaty of Waitangi signed?',accept:['\\b1840\\b'],label:'1840'},
 {q:'What is the capital city of Burkina Faso?',accept:['ouagadougou'],label:'Ouagadougou'},
 {q:'Who wrote the novel The Master and Margarita?',accept:['bulgakov'],label:'Bulgakov'},
 {q:'With F(1)=1 and F(2)=1, what is F(20)? Give just the number.',accept:['\\b6765\\b'],label:'6765'},
 {q:'Which planet in the solar system has the shortest rotation period (shortest day)?',accept:['jupiter'],label:'Jupiter'},
 {q:'How many edges does a complete graph K7 have? Give just the number.',accept:['\\b21\\b'],label:'21'},
 {q:'What is the chromatic number of the cycle graph C5? Give just the number.',accept:['\\b3\\b'],label:'3'},
 {q:'What is the IUPAC systematic name for CH3COOH?',accept:['ethanoic acid','acetic acid'],label:'ethanoic acid'},
 {q:'Which element has atomic number 47?',accept:['silver'],label:'Silver'}
];

async function oneshot(question){
 const response=await fetch(BASE+'/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:MODEL,messages:[{role:'system',content:'Answer the question as briefly as possible. Give only the answer.'},{role:'user',content:question}],stream:false})});
 const body=await response.json();
 return String(body.choices?.[0]?.message?.content||'');
}

async function apex(question){
 const dir=await mkdtemp(path.join(os.tmpdir(),'know-')),home=await mkdtemp(path.join(os.tmpdir(),'know-home-'));
 try{
  const {stdout,stderr}=await exec(process.execPath,[path.join(APEX_ROOT,'bin','apex.js'),dir,'--home',home,'-p',question+' Answer with the bare value only; do not use any tools.','--model','ollama:'+MODEL,'--bypass-permissions'],{cwd:dir,timeout:600000,maxBuffer:10*1024*1024,env:{...process.env,APEX_ALLOW_UNPRICED:'1'}});
  return String(stdout)+String(stderr);
 }catch(error){return String(error.stdout||'')+String(error.stderr||'')+error.message;}
 finally{await rm(dir,{recursive:true,force:true});await rm(home,{recursive:true,force:true});}
}

const hit=(text,accept)=>accept.some(pattern=>new RegExp(pattern,'i').test(text));

export async function run({harnesses=['oneshot','apex']}={}){
 const rows=[];
 for(const item of QUESTIONS){
  for(const harness of harnesses){
   const answer=harness==='apex'?await apex(item.q):await oneshot(item.q);
   const pass=hit(answer,item.accept);
   rows.push({question:item.q,expect:item.label,harness,pass,answer:answer.replace(/\s+/g,' ').slice(-160)});
   process.stderr.write((pass?'PASS':'FAIL')+'  '+harness.padEnd(8)+item.label.padEnd(16)+'\n');
  }
 }
 return rows;
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'))){
 const args=process.argv.slice(2);
 const get=flag=>{const i=args.indexOf(flag);return i>=0?args[i+1]:null;};
 const harnesses=(get('--harness')||'oneshot,apex').split(',');
 run({harnesses}).then(async rows=>{
  const summary={model:MODEL,harnesses,rows};
  const json=JSON.stringify(summary,null,1);
  const out=get('--out');
  if(out){const {writeFile}=await import('node:fs/promises');await writeFile(out,json);}
  const totals={};
  for(const row of rows)totals[row.harness]=(totals[row.harness]||0)+(row.pass?1:0);
  for(const [name,score] of Object.entries(totals))process.stdout.write(name+': '+score+'/'+QUESTIONS.length+'\n');
 });
}
