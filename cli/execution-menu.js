import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readdir} from 'node:fs/promises';
import {privatePath} from '../server/safe-content.js';
const exec=promisify(execFile),item=(value,label,description='')=>({value,label,description});
export async function executionMenu(c,{images=async()=>{
 const {stdout}=await exec('docker',['image','ls','--no-trunc','--format','{{.ID}} {{.Repository}}:{{.Tag}}'],{timeout:10000,windowsHide:true,maxBuffer:200000});
 return [...new Map(stdout.trim().split('\n').map(line=>{const [id,...name]=line.trim().split(/\s+/);return [id,{id,name:name.join(' ')}];})).values()].filter(i=>/^sha256:[a-f0-9]{64}$/.test(i.id));
}}={}){
 const settings=await c.store.readSettings(),current=settings.executionProfiles?.[c.project().id]||{mode:'host'};
 const mode=await c.ui.dialog({title:'Command execution',description:'Current: '+current.mode+'. Permissions still apply.',items:[item('host','No sandbox · host terminal','Commands run as your user'),item('docker','Docker · selected-file copy','Requires an installed image; no network or host source writes')]});
 if(!mode)return false;
 let profile={mode};
 if(mode==='docker'){
  let installed;try{installed=await images();}catch{throw Error('Docker image discovery failed. Install/start Docker yourself or choose host execution. No fallback was applied.');}
  if(!installed.length)throw Error('No installed Docker images. Nothing downloaded or changed.');
  const image=await c.ui.dialog({title:'Installed Docker image',items:installed.map(i=>item(i.id,i.name,i.id))});if(!image)return false;
  const entries=(await readdir(c.project().path,{withFileTypes:true})).filter(e=>!e.isSymbolicLink()&&!privatePath(e.name)&&!/[\\:*?\x00-\x1f]/.test(e.name));
  const files=[];
  while(files.length<40){const choice=await c.ui.dialog({title:'Public files to copy · '+files.length+' selected',description:'Source stays on host. Outputs are retained for review.',items:[...(files.length?[item('::done','Done selecting')]:[]),...entries.filter(e=>!files.includes(e.name)).map(e=>item(e.name,e.name+(e.isDirectory()?'/':'')))]});if(choice===null)return false;if(choice==='::done')break;files.push(choice);}
  if(!files.length)return false;
  profile={mode,image,files,timeoutMs:30000};
 }
 if(await c.ui.dialog({title:'Save execution profile?',description:mode==='host'?'No OS confinement. Approvals still apply.':'Only model shell calls use this copy. MCP, native tools and ! commands remain outside it.',items:[item(false,'Cancel'),item(true,'Save')]})!==true)return false;
 await c.store.transaction(state=>{state.settings.executionProfiles||={};state.settings.executionProfiles[c.project().id]=profile;});
 return true;
}
