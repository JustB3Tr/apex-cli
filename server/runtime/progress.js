export const isVerification=command=>/\b(?:test|tests|pytest|jest|vitest|mocha|tsc|lint|check|build)\b/i.test(command||'');
const commandKey=command=>/^npm(?:\.cmd)?\s+(?:run\s+)?test\s*$/i.test(command.trim())?'project-tests':command.trim().replaceAll('\r\n','\n');
export function checkProgress(){
 const failures=new Map();
 const key=(command,source)=>source?.complete&&source.hash?commandKey(command)+'|'+source.hash:null;
 return {
  get active(){return failures.size>0;},
  before(command,source){const k=key(command,source);if(isVerification(command)&&k&&(failures.get(k)||0)>=2)throw Object.assign(Error('Repeated verification failed against unchanged source; inspect a smaller reproducer or change the implementation before rerunning this check'),{code:'REPEATED_CHECK_FAILURE',recovery:'The command was not executed again. Read the failing diagnostic, inspect the relevant source, and use a bounded narrower check. Changing the reason text does not change the command or source.'});},
  after(command,result){if(!isVerification(command))return result;const k=key(command,result.sourceAfter);if(result.timedOut||result.exitCode!==undefined&&result.exitCode!==0){if(k)failures.set(k,(failures.get(k)||0)+1);return {...result,recovery:result.timedOut?'Verification timed out. Do not extend a keep-alive or repeat the unchanged full suite. Isolate one case with a bounded timeout. For async code, check that non-empty successful work resolves, each completion refills a free slot, and failure/abort waits only for already-started work. Fix implementation rather than weakening assertions.':'Verification failed. Inspect the actual failing assertion and smallest reproducer before editing. Re-running unchanged source is not a new fix.'};}if(k)failures.delete(k);return result;}
 };
}
export function progressHandoff(evidence,reason,modelSummary=''){
 const checks=evidence?.checks||[],recent=checks.slice(-5),lines=['APEX saved progress and stopped: '+reason];
 if(modelSummary.trim())lines.push('Model handoff (claims require the execution evidence below):\n'+modelSummary.trim());
 lines.push('Recorded edits: '+(evidence?.edits?.length||0)+'. Recorded commands: '+checks.length+'.');
 for(const c of recent)lines.push('- '+String(c.command||'Command').slice(0,240)+': '+(c.passed?'exit 0':c.exitCode==null?'not completed':'exit '+c.exitCode)+'; source '+(c.sourceCurrent===true?'current':c.sourceCurrent===false?'changed since execution':'freshness unknown'));
 lines.push(evidence?.statement||'No verification evidence available.');
 lines.push('Task completion is not certified. Saved files and history remain available; inspect outstanding failures before continuing.');
 return lines.join('\n\n');
}
