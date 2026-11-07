import {realpath,stat,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';

// PATH is user configuration, but CWD and project files are not launcher trust.
export async function trustedExecutable(name,{cwd=process.cwd(),projectRoot,environment=process.env}={}){
 if(!['git','docker','powershell.exe','taskkill.exe'].includes(name))throw Error('Unsupported trusted launcher');
 const normalize=p=>process.platform==='win32'?p.toLowerCase():p;
 const roots=await Promise.all([...new Set([cwd,projectRoot].filter(Boolean))].map(async p=>normalize(await realpath(p))));
 const outside=p=>!roots.some(root=>p===root||p.startsWith(root+path.sep));
 const envValue=key=>Object.entries(environment).find(([k])=>k.toLowerCase()===key.toLowerCase())?.[1];
 let candidates;
 if(name==='powershell.exe'||name==='taskkill.exe'){
  const systemRoot=envValue('SystemRoot')||'C:\\Windows';
  candidates=path.isAbsolute(systemRoot)?[name==='taskkill.exe'?path.join(systemRoot,'System32','taskkill.exe'):path.join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')]:[];
 }else candidates=String(envValue('PATH')||'').split(path.delimiter).filter(folder=>folder&&path.isAbsolute(folder)).map(folder=>path.join(folder,name+(process.platform==='win32'?'.exe':'')));
 for(const candidate of candidates){
  try{const actual=await realpath(candidate);if(!outside(normalize(path.resolve(candidate)))||!outside(normalize(actual))||!(await stat(actual)).isFile())continue;await access(candidate,constants.X_OK);return candidate;}catch(error){if(!['ENOENT','ENOTDIR','EACCES','EPERM'].includes(error.code))throw error;}
 }
 throw Error('Trusted executable unavailable outside the project: '+name);
}
