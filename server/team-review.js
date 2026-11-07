import path from 'node:path';
import {git} from './git-project.js';
import {privatePath,digest} from './safe-content.js';

// Read immutable, explicitly assigned source rather than exposing internal worktrees.
export async function readTeamSource(root,agents,{agentId,path:file,startLine=1,endLine=startLine+199}={}){
 const agent=agents.find(a=>a.id===agentId);
 if(!agent||!agent.commit||!/^[a-f0-9]{40,64}$/.test(agent.commit))throw Error('Choose a committed worker from this review');
 if(typeof file!=='string'||!file||file.includes('\\')||path.posix.isAbsolute(file)||file.split('/').some(s=>s==='..'||s==='.'||!s)||privatePath(file))throw Error('Choose a public relative worker source path');
 if(!agent.scope.some(s=>file===s||file.startsWith(s+'/')))throw Error('File is outside this worker assignment');
 if(!Number.isSafeInteger(startLine)||!Number.isSafeInteger(endLine)||startLine<1||endLine<startLine||endLine-startLine>399)throw Error('Choose 1-400 source lines');
 const result=await git(root,['show',agent.commit+':'+file]);
 const lines=result.stdout.split(/\r?\n/),content=lines.slice(startLine-1,endLine).join('\n').slice(0,24000);
 return {agentId,file,commit:agent.commit,content,startLine,endLine:Math.min(endLine,lines.length),totalLines:lines.length,normalizedTextSHA256:digest(result.stdout),citation:agent.commit+':'+file+':'+startLine,readOnly:true,truncated:endLine<lines.length||content.length>=24000};
}
