import {execFile} from 'node:child_process';

// Fixed commands only. Clipboard text travels through stdin, never shell interpolation.
export function systemClipboard({platform=process.platform,run=execFile}={}){
 const invoke=(command,args,input)=>new Promise((resolve,reject)=>{
  const child=run(command,args,{encoding:'utf8',windowsHide:true,timeout:4000,maxBuffer:1024*1024},(error,stdout)=>error?reject(Error('Clipboard unavailable. Use your terminal copy/paste shortcut.')):resolve(stdout));
  child.stdin?.on('error',()=>{});child.stdin?.end(input);
 });
 const powershell=script=>['-NoProfile','-NonInteractive','-Command',script];
 const utf8="[Console]::InputEncoding=[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding; ";
 const attempt=async(commands,input)=>{let error;for(const [command,args] of commands)try{return await invoke(command,args,input);}catch(e){error=e;}throw error;};
 return {
  async read(){return platform==='win32'?invoke('powershell.exe',powershell(utf8+'[Console]::Write((Get-Clipboard -Raw))')):platform==='darwin'?invoke('pbpaste',[]):attempt([['wl-paste',['--no-newline']],['xclip',['-selection','clipboard','-o']]]);},
  async write(text){if(Buffer.byteLength(text)>1024*1024)throw Error('Clipboard text exceeds 1 MB');if(platform==='win32')await invoke('powershell.exe',powershell(utf8+'Set-Clipboard -Value ([Console]::In.ReadToEnd())'),text);else if(platform==='darwin')await invoke('pbcopy',[],text);else await attempt([['wl-copy',[]],['xclip',['-selection','clipboard']]],text);}
 };
}
