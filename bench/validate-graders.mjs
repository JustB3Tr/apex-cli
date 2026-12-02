#!/usr/bin/env node
// The benchmark's own check: a grader that passes on an untouched fixture is
// worthless, and one that fails a correct solution is unfair. Both are verified
// here before any model time is spent.
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {TASKS} from './harness-bench.mjs';

const SOLUTIONS={
 'word-reverse':{files:{'words.js':'export function reverseWords(s){\n return String(s).trim().split(/\\s+/).reverse().join(" ");\n}\n'}},
 'fix-failing-test':{files:{'sum.js':'export function sum(numbers){let total=0;for(const n of numbers)total+=n;return total;}\n'}},
 'fizzbuzz-cli':{files:{'fizz.js':'const out=[];\nfor(let i=1;i<=15;i++){\n if(i%15===0)out.push("FizzBuzz");\n else if(i%3===0)out.push("Fizz");\n else if(i%5===0)out.push("Buzz");\n else out.push(String(i));\n}\nconsole.log(out.join("\\n"));\n'}},
 'config-parser':{files:{'config.js':'export function parseConfig(text){\n const out={};\n for(const raw of String(text).split(/\\r?\\n/)){\n  const line=raw.trim();\n  if(!line||line.startsWith("#"))continue;\n  const at=line.indexOf("=");\n  if(at<0)continue;\n  out[line.slice(0,at).trim()]=line.slice(at+1).trim();\n }\n return out;\n}\n'}},
 'rename-refactor':{files:{
  'user.js':'export function fetchUser(id){return {id,name:"user"+id};}\n',
  'app.js':'import {fetchUser} from "./user.js";\nexport function describe(id){return fetchUser(id).name;}\n'}}
};

const rows=[];
for(const task of TASKS){
 if(task.id==='rename-refactor'){
  rows.push({task:task.id,note:'solved by replacing both files'});
 }
 let empty, solved;
 let dir=await mkdtemp(path.join(os.tmpdir(),'val-empty-'));
 try{await task.setup(dir);empty=await task.grade(dir);}finally{await rm(dir,{recursive:true,force:true});}
 dir=await mkdtemp(path.join(os.tmpdir(),'val-solved-'));
 try{
  await task.setup(dir);
  const solution=SOLUTIONS[task.id];
  for(const [name,body] of Object.entries(solution.files||{}))await writeFile(path.join(dir,name),body);
  solved=await task.grade(dir);
 }finally{await rm(dir,{recursive:true,force:true});}
 rows.push({task:task.id,emptyPass:empty.pass,emptyDetail:empty.detail,solvedPass:solved.pass,solvedDetail:solved.detail,ok:!empty.pass&&solved.pass});
}

for(const row of rows){
 if(row.note){continue;}
 process.stdout.write((row.ok?'OK   ':'BAD  ')+row.task.padEnd(18)+'empty='+(row.emptyPass?'pass':'fail')+'  solved='+(row.solvedPass?'pass':'fail')+'\n');
 if(!row.ok)process.stdout.write('       empty: '+row.emptyDetail+'\n       solved: '+row.solvedDetail+'\n');
}
const bad=rows.filter(row=>row.ok===false).length;
process.stdout.write('\n'+(rows.length-rows.filter(r=>r.note).length-bad)+'/'+(rows.length-rows.filter(r=>r.note).length)+' graders discriminate correctly\n');
process.exitCode=bad?1:0;
