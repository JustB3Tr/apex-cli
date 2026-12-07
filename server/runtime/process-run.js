import {spawn,execFile} from 'node:child_process';
import {trustedExecutable} from '../trusted-executable.js';

// Own the deadline: killing the shell first loses its Windows descendant tree.
export async function processRun(command,args,{cwd,env,timeout=30000,signal,maxBuffer=200000,encoding='utf8'}={}){
 const started=Date.now(),windows=process.platform==='win32';let killer;
 try{
  if(['docker','git','powershell.exe'].includes(command))command=await trustedExecutable(command,{cwd,projectRoot:cwd,environment:env});
  if(windows)killer=await trustedExecutable('taskkill.exe',{cwd,projectRoot:cwd,environment:env});
 }catch(error){return {exitCode:null,stdout:'',stderr:error.message,spawnError:'UNTRUSTED_LAUNCHER',timedOut:false,cancelled:Boolean(signal?.aborted),elapsedMs:Date.now()-started};}
 if(signal?.aborted)return {exitCode:null,stdout:'',stderr:'Cancelled before process launch',cancelled:true,timedOut:false,elapsedMs:Date.now()-started,cleanup:'not_started'};
 return new Promise(resolve=>{
  let child,settled=false,stopping=false,exited=false,exitCode=null,spawnError=null,timedOut=false,cancelled=false,cleanup='not_required',cleanupError;
  let cleanupPromise=Promise.resolve(),timer;const stdout=[],stderr=[];let size=0;
  const output=chunks=>{const bytes=Buffer.concat(chunks);return encoding==='buffer'||encoding===null?bytes:bytes.toString(encoding);};
  const finish=async()=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);await cleanupPromise;resolve({exitCode:stopping||spawnError?null:exitCode,processExitCode:exitCode,stdout:output(stdout),stderr:output(stderr),spawnError,timedOut,cancelled,elapsedMs:Date.now()-started,ownedPid:child?.pid,cleanup,...(cleanupError?{cleanupError}: {})});};
  const stop=reason=>{
   if(stopping||settled)return;stopping=true;timedOut=reason==='timeout';cancelled=reason==='cancelled';if(reason==='output_limit')spawnError='ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
   cleanupPromise=(async()=>{
    try{
     if(windows){
      // Snapshot before taskkill: our own kill flips `exited` mid-call, so reading
      // it afterwards mislabels a already-killed tree as having exited first.
      const alreadyExited=exited;
      // A dead parent does not free its descendants: they keep the stdio pipes, so
      // hand taskkill the pid anyway and don't call the run failed when it is gone.
      try{await new Promise((done,reject)=>execFile(killer,['/PID',String(child.pid),'/T','/F'],{env,windowsHide:true,timeout:5000,maxBuffer:64000},error=>error?reject(error):done()));cleanup=alreadyExited?'parent_exited_before_cleanup':'owned_tree_terminated';}catch(error){if(!(alreadyExited&&/not found|no running instance|ERROR: The process/i.test(String(error.message))))throw error;cleanup='parent_exited_before_cleanup';}
     }else{try{process.kill(-child.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}cleanup='owned_group_terminated';}
    }catch(error){cleanup='failed';cleanupError=String(error.message).slice(0,400);try{child.kill('SIGKILL');}catch{}}
   })();
   // Bound even failed cleanup instead of waiting forever on inherited pipes.
   void cleanupPromise.finally(()=>{child.stdout?.destroy();child.stderr?.destroy();void finish();});
  };
  const abort=()=>stop('cancelled');
  try{
   child=spawn(command,args,{cwd,env,windowsHide:true,detached:!windows,stdio:['ignore','pipe','pipe']});
   const receive=(chunks,b)=>{const remaining=Math.max(0,maxBuffer-size);if(remaining)chunks.push(b.subarray(0,remaining));size+=b.length;if(size>maxBuffer)stop('output_limit');};
   child.stdout.on('data',b=>receive(stdout,b));child.stderr.on('data',b=>receive(stderr,b));
   child.on('error',error=>{spawnError=error.code||'SPAWN_ERROR';stderr.push(Buffer.from(error.message));});
   child.on('exit',code=>{exited=true;exitCode=code;});child.on('close',()=>{void finish();});
   timer=setTimeout(()=>stop('timeout'),timeout);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  }catch(error){spawnError=error.code||'SPAWN_ERROR';stderr.push(Buffer.from(error.message));void finish();}
 });
}
