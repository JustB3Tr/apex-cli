#!/usr/bin/env node
// Same model. Same tasks. Same budget. Only the harness changes.
//
// Every run gets a fresh copy of a fixture and is graded by the same external
// checker, so a pass means the work is actually on disk, not that the model said
// it did the work. Tasks are terminal-agent shaped: read, edit, run, verify.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const exec=promisify(execFile);
const MODEL=process.env.BENCH_MODEL||'gpt-oss:20b';
const BASE=process.env.BENCH_BASE||'http://127.0.0.1:11434/v1';
const MAX_STEPS=Number(process.env.BENCH_STEPS||12);
const APEX_ROOT=process.env.BENCH_APEX||process.cwd();

// Every fixture is an ES module project; a task that creates a .js file should
// be loadable exactly as a real repository would load it.
async function base(dir){await writeFile(path.join(dir,'package.json'),'{"type":"module"}\n');}

export const TASKS=[
 {
  id:'word-reverse',
  target:'words.js',
  prompt:'Create words.js in the current directory. It must export a function reverseWords(s) that returns the words of s in reverse order, single-spaced, with each word unchanged. Then verify it works.',
  async setup(dir){await base(dir);await writeFile(path.join(dir,'README.md'),'Small utility module.\n');},
  async grade(dir){
   try{
    const file=path.join(dir,'words.js');
    const mod=await import('file://'+file.replaceAll('\\','/')+'?'+Date.now());
    const fn=mod.reverseWords||mod.default;
    if(typeof fn!=='function')return {pass:false,detail:'words.js does not export reverseWords'};
    const got=String(fn('alpha beta gamma'));
    return {pass:got==='gamma beta alpha',detail:'reverseWords("alpha beta gamma") => '+JSON.stringify(got)};
   }catch(error){return {pass:false,detail:'import failed: '+error.message.slice(0,120)};}
  }
 },
 {
  id:'fix-failing-test',
  target:'sum.js',
  prompt:'The test in test.mjs is currently failing because of a bug in sum.js. Fix the bug in sum.js so the test passes. Do not change the test.',
  async setup(dir){
   await base(dir);
   await writeFile(path.join(dir,'sum.js'),'export function sum(numbers){let total=0;for(let i=0;i<numbers.length-1;i++)total+=numbers[i];return total;}\n');
   await writeFile(path.join(dir,'test.mjs'),'import {sum} from "./sum.js";\nimport assert from "node:assert";\nassert.equal(sum([1,2,3,4]),10);\nassert.equal(sum([]),0);\nassert.equal(sum([-2,5]),3);\nconsole.log("PASS");\n');
  },
  async grade(dir){
   try{
    const test=await readFile(path.join(dir,'test.mjs'),'utf8');
    if(!test.includes('sum([1,2,3,4]),10'))return {pass:false,detail:'the test was modified'};
    const {stdout}=await exec(process.execPath,['test.mjs'],{cwd:dir,timeout:20000});
    return {pass:/PASS/.test(stdout),detail:'test.mjs printed '+JSON.stringify(stdout.trim().slice(0,60))};
   }catch(error){return {pass:false,detail:'test.mjs failed: '+String(error.stderr||error.message).trim().slice(0,140)};}
  }
 },
 {
  id:'fizzbuzz-cli',
  target:'fizz.js',
  prompt:'Create fizz.js in the current directory. Running it with node must print the numbers 1 through 15, one per line, except multiples of 3 print Fizz, multiples of 5 print Buzz, and multiples of both print FizzBuzz. Then run it to verify.',
  async setup(dir){await base(dir);},
  async grade(dir){
   try{
    const {stdout}=await exec(process.execPath,['fizz.js'],{cwd:dir,timeout:20000});
    const want=['1','2','Fizz','4','Buzz','Fizz','7','8','Fizz','Buzz','11','Fizz','13','14','FizzBuzz'].join('\n');
    const got=stdout.trim().replace(/\r/g,'');
    return {pass:got===want,detail:got===want?'15 lines correct':'printed: '+JSON.stringify(got.slice(0,70))};
   }catch(error){return {pass:false,detail:'fizz.js failed: '+String(error.stderr||error.message).trim().slice(0,140)};}
  }
 },
 {
  id:'config-parser',
  target:'config.js',
  prompt:'Create config.js in the current directory. It must export a function parseConfig(text) that parses lines of the form key=value into a plain object. Blank lines and lines beginning with # must be skipped. Values are strings with surrounding whitespace trimmed. Then verify it works.',
  async setup(dir){await base(dir);},
  async grade(dir){
   try{
    const mod=await import('file://'+path.join(dir,'config.js').replaceAll('\\','/')+'?'+Date.now());
    const fn=mod.parseConfig||mod.default;
    if(typeof fn!=='function')return {pass:false,detail:'config.js does not export parseConfig'};
    const input='# comment\nname = apex\n\nport=8080\n';
    const got=JSON.stringify(fn(input));
    const want=JSON.stringify({name:'apex',port:'8080'});
    return {pass:got===want||got===JSON.stringify({name:'apex',port:8080}),detail:'parseConfig => '+got};
   }catch(error){return {pass:false,detail:'import failed: '+error.message.slice(0,120)};}
  }
 },
 {
  id:'rename-refactor',
  prompt:'In this project, the function getUser is being renamed to fetchUser. Rename it everywhere in the source files so the test still passes. Do not change test.mjs.',
  async setup(dir){
   await base(dir);
   await writeFile(path.join(dir,'user.js'),'export function getUser(id){return {id,name:"user"+id};}\n');
   await writeFile(path.join(dir,'app.js'),'import {getUser} from "./user.js";\nexport function describe(id){return getUser(id).name;}\n');
   await writeFile(path.join(dir,'test.mjs'),'import {describe} from "./app.js";\nimport assert from "node:assert";\nassert.equal(describe(7),"user7");\nconsole.log("PASS");\n');
  },
  async grade(dir){
   try{
    const user=await readFile(path.join(dir,'user.js'),'utf8'),app=await readFile(path.join(dir,'app.js'),'utf8');
    if(/getUser/.test(user+app))return {pass:false,detail:'getUser still present in source'};
    if(!/fetchUser/.test(user)||!/fetchUser/.test(app))return {pass:false,detail:'fetchUser missing from source'};
    const {stdout}=await exec(process.execPath,['test.mjs'],{cwd:dir,timeout:20000});
    return {pass:/PASS/.test(stdout),detail:/PASS/.test(stdout)?'renamed and test passes':'test did not pass'};
   }catch(error){return {pass:false,detail:'test failed: '+String(error.stderr||error.message).trim().slice(0,140)};}
  }
 }
];

/* ---------------- harness A: APEX ---------------- */
async function apexRun(dir,prompt){
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-home-'));
 const started=Date.now();
 try{
  const {stdout,stderr}=await exec(process.execPath,[path.join(APEX_ROOT,'bin','apex.js'),dir,
   '--home',home,'-p',prompt,'--model','ollama:'+MODEL,'--bypass-permissions'],
   {cwd:dir,timeout:900000,maxBuffer:20*1024*1024,env:{...process.env,APEX_ALLOW_UNPRICED:'1'}});
  const text=String(stdout)+String(stderr);
  const usage=/\b(\d+) in \/ (\d+) out/.exec(text);
  return {ms:Date.now()-started,calls:null,tokens:usage?{in:Number(usage[1]),out:Number(usage[2])}:null,transcript:text.slice(-400)};
 }catch(error){
  const text=String(error.stdout||'')+String(error.stderr||'')+error.message;
// A failed run still burned tokens. The usage line prints only on success, so read
// it from the captured output rather than reporting null for every failure.
const usage=/\b(\d+) in \/ (\d+) out/.exec(text);
return {ms:Date.now()-started,calls:null,tokens:usage?{in:Number(usage[1]),out:Number(usage[2])}:null,transcript:text.slice(-400)};
 }finally{await rm(home,{recursive:true,force:true});}
}

/* ---------------- harness B: bare ReAct loop ---------------- */
const TOOLS=[
 {type:'function',function:{name:'read_file',description:'Read a UTF-8 file.',parameters:{type:'object',properties:{path:{type:'string'}},required:['path']}}},
 {type:'function',function:{name:'write_file',description:'Create or overwrite a file.',parameters:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}}},
 {type:'function',function:{name:'run_shell',description:'Run a shell command in the project directory.',parameters:{type:'object',properties:{command:{type:'string'}},required:['command']}}},
 {type:'function',function:{name:'list_files',description:'List project files.',parameters:{type:'object',properties:{},required:[]}}}
];

async function bash(dir,command){
 try{
  const {stdout,stderr}=await exec('powershell','-NoProfile','-Command',command,{cwd:dir,timeout:60000,maxBuffer:1024*1024});
  return (stdout+stderr).slice(0,3000)||'(no output)';
 }catch(error){return ('exit '+error.code+': '+String(error.stdout||'')+String(error.stderr||'')).slice(0,3000);}
}

async function reactRun(dir,prompt){
 const started=Date.now();
 const messages=[{role:'system',content:'You are a coding agent working in a project directory. Use the tools to inspect and change files, and run commands to verify your work. When the task is done, reply with a short summary and no tool calls.'},{role:'user',content:prompt}];
 let calls=0,tokens={in:0,out:0},transcript='';
 for(let step=0;step<MAX_STEPS;step++){
  const response=await fetch(BASE+'/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:MODEL,messages,tools:TOOLS,tool_choice:'auto',stream:false})});
  calls++;
  const body=await response.json();
  if(body.usage){tokens.in+=body.usage.prompt_tokens||0;tokens.out+=body.usage.completion_tokens||0;}
  const message=body.choices?.[0]?.message;
  if(!message)break;
  transcript+=String(message.content||'').slice(-200);
  const calls_=message.tool_calls||[];
  messages.push({role:'assistant',content:message.content||'',tool_calls:calls_.length?calls_:undefined});
  if(!calls_.length)break;
  for(const call of calls_){
   const name=call.function?.name;let args={};
   try{args=JSON.parse(call.function?.arguments||'{}');}catch{}
   let result='';
   try{
    if(name==='read_file')result=await readFile(path.join(dir,args.path),'utf8');
    else if(name==='write_file'){const full=path.join(dir,args.path);await mkdir(path.dirname(full),{recursive:true});await writeFile(full,String(args.content));result='wrote '+args.path;}
    else if(name==='run_shell')result=await bash(dir,args.command);
    else if(name==='list_files'){const entries=await import('node:fs/promises');const items=await entries.readdir(dir,{recursive:true});result=items.filter(f=>!f.includes('node_modules')&&!f.startsWith('.git')).slice(0,200).join('\n');}
    else result='unknown tool '+name;
   }catch(error){result='error: '+error.message.slice(0,200);}
   messages.push({role:'tool',tool_call_id:call.id,content:String(result).slice(0,6000)});
  }
 }
 return {ms:Date.now()-started,calls,tokens,transcript:transcript.slice(-400)};
}

/* ---------------- harness C: one shot, no tools ---------------- */
// One call, no tools, then the answer is saved mechanically to the file the task
// names. Without the save this would be a strawman: it is testing whether a
// single unverified answer is enough, not whether the model can type.
async function oneShotRun(dir,prompt,context,target){
 const started=Date.now();
 const response=await fetch(BASE+'/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:MODEL,messages:[{role:'system',content:'You are a coding agent. Reply with the complete contents of the requested file inside a single fenced code block, and nothing else. You cannot run commands or verify anything.'},{role:'user',content:prompt+'\n\nProject files:\n'+context}],stream:false})});
 const body=await response.json();
 const text=String(body.choices?.[0]?.message?.content||'');
 const fenced=/```[a-zA-Z]*\n([\s\S]*?)```/.exec(text);
 const code=fenced?fenced[1]:text;
 if(target&&code.trim())await writeFile(path.join(dir,target),code);
 return {ms:Date.now()-started,calls:1,tokens:{in:body.usage?.prompt_tokens||0,out:body.usage?.completion_tokens||0},transcript:text.slice(-400)};
}

async function snapshot(dir){
 const items=await (await import('node:fs/promises')).readdir(dir,{recursive:true,withFileTypes:true});
 const files=[];
 for(const entry of items){
  if(!entry.isFile())continue;
  const rel=path.relative(dir,path.join(entry.parentPath||entry.path,entry.name));
  if(rel.includes('node_modules')||rel.startsWith('.git')||rel.startsWith('.apex'))continue;
  try{files.push('### '+rel.replaceAll('\\','/')+'\n'+String(await readFile(path.join(dir,rel),'utf8')).slice(0,1500));}catch{}
 }
 return files.join('\n\n').slice(0,12000);
}

export const HARNESSES={apex:apexRun,react:reactRun,oneshot:oneShotRun};

export async function run({harnesses=['apex','react'],tasks=null}={}){
 const chosen=TASKS.filter(task=>!tasks||tasks.includes(task.id));
 const results=[];
 for(const task of chosen){
  for(const name of harnesses){
   const dir=await mkdtemp(path.join(os.tmpdir(),'bench-'+task.id+'-'));
   try{
    await task.setup(dir);
    let outcome;
    if(name==='oneshot')outcome=await oneShotRun(dir,task.prompt,await snapshot(dir),task.target);
    else outcome=await HARNESSES[name](dir,task.prompt);
    const graded=await task.grade(dir);
    results.push({task:task.id,harness:name,pass:graded.pass,detail:graded.detail,ms:outcome.ms,calls:outcome.calls,tokens:outcome.tokens});
    process.stderr.write((graded.pass?'PASS':'FAIL')+'  '+task.id.padEnd(18)+name.padEnd(8)+(outcome.ms/1000).toFixed(1)+'s  '+graded.detail.slice(0,80)+'\n');
   }catch(error){
    results.push({task:task.id,harness:name,pass:false,detail:'runner error: '+error.message.slice(0,120),ms:0,calls:null,tokens:null});
    process.stderr.write('ERROR '+task.id+' '+name+' '+error.message.slice(0,100)+'\n');
   }finally{await rm(dir,{recursive:true,force:true});}
  }
 }
 return results;
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'))){
 const args=process.argv.slice(2);
 const get=flag=>{const i=args.indexOf(flag);return i>=0?args[i+1]:null;};
 const harnesses=(get('--harness')||'apex,react').split(',');
 const tasks=get('--tasks')?get('--tasks').split(','):null;
 const file=get('--out');
 run({harnesses,tasks}).then(async results=>{
  const summary={model:MODEL,harnesses,tasks:[...new Set(results.map(r=>r.task))],at:new Date().toISOString(),results};
  const json=JSON.stringify(summary,null,1);
  if(file){const {writeFile}=await import('node:fs/promises');await writeFile(file,json);}
  process.stdout.write(json+'\n');
 });
}
