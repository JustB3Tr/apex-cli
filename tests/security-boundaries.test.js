import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,link,symlink,access,rm,copyFile} from 'node:fs/promises';
import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {pathToFileURL} from 'node:url';
import {fileRead,fileReadSnapshot,fileReadRange,fileWrite} from '../server/runtime/files.js';
import {repositoryTools} from '../server/repository-tools.js';import {trustedExecutable} from '../server/trusted-executable.js';
import {createStore} from '../server/store.js';import {createRuntime} from '../server/runtime/index.js';import {exportChat} from '../server/bundles.js';
import {extensionManager} from '../server/extensions.js';import {createMcpManager} from '../server/runtime/mcp.js';
import {localVault} from '../server/vault.js';import {readVaultContext} from '../server/context-recovery.js';import {captureAccountBackup} from '../server/account-backup.js';
const exec=promisify(execFile),cleanEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([k])=>!/KEY|TOKEN|SECRET|PASSWORD|APEX|_BASE_URL|NODE_OPTIONS|NODE_TEST_CONTEXT/i.test(k)));
async function fixture(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-security-regression-'));try{await mkdir(path.join(root,'project'));await fn({root,project:path.join(root,'project')});}finally{await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:20});}}

test('model writes reject private paths before mutation; internal board writes remain explicit',()=>fixture(async({project})=>{
 await writeFile(path.join(project,'.env'),'original');
 for(const target of ['.env','.git/new/hook','.apex/state.json','Private/note.md'])await assert.rejects(()=>fileWrite(project,target,'changed'),/Sensitive/);
 assert.equal(await readFile(path.join(project,'.env'),'utf8'),'original');await assert.rejects(()=>access(path.join(project,'.git')),/ENOENT/);
 const board='.apex/teams/'+randomUUID()+'/TASKS.md';await fileWrite(project,board,'board',{allowPrivate:true});await fileWrite(project,board,'updated',{allowPrivate:true});assert.equal(await fileRead(project,board),'updated');
 await mkdir(path.join(project,'Private'));await symlink(path.join(project,'Private'),path.join(project,'alias'),process.platform==='win32'?'junction':'dir');await assert.rejects(()=>fileWrite(project,'alias/new.txt','changed'),/Sensitive/);await assert.rejects(()=>access(path.join(project,'Private/new.txt')),/ENOENT/);
}));

test('tool arguments cannot grant internal private-write authority even in bypass/shared mode',()=>fixture(async({root,project})=>{
 const {store}=await createStore(path.join(root,'home')),p=await store.createProject({name:'fixture',path:project}),s=await store.createSession({projectId:p.id});await store.updateProject(p.id,{contextMode:'shared'});await store.writeSettings({vaultPreference:'disabled'});let posts=0;
 const runtime=createRuntime({store,bypassPermissions:()=>true,models:[{id:'ollama:fixture'}],fetch:async()=>Response.json({choices:[{message:++posts===1?{role:'assistant',tool_calls:[{id:'w',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'.env',content:'untrusted',allowPrivate:true})}}]}:{role:'assistant',content:'blocked'}}]})});
 try{await runtime.chat({projectId:p.id,sessionId:s.id,model:'ollama:fixture',message:'fixture'});const events=await store.records('events',{type:'tool_evidence',projectId:p.id});assert.match(events[0].data.result.error,/Sensitive/);await assert.rejects(()=>access(path.join(project,'.env')),/ENOENT/);}finally{await runtime.close();}
}));

test('hard-link aliases are excluded from model reads, repository search and writes',()=>fixture(async({root,project})=>{
 const outside=path.join(root,'outside.txt');await writeFile(outside,'SECRET_CANARY');await link(outside,path.join(project,'alias.txt'));await writeFile(path.join(project,'normal.txt'),'normal public text');
 for(const read of [()=>fileRead(project,'alias.txt'),()=>fileReadSnapshot(project,'alias.txt'),()=>fileReadRange(project,'alias.txt',{})])await assert.rejects(read,/hard-linked/);
 await assert.rejects(()=>fileWrite(project,'alias.txt','damaged'),/hard-linked/);assert.equal(await readFile(outside,'utf8'),'SECRET_CANARY');assert.equal(await fileRead(project,'normal.txt'),'normal public text');
 const found=await repositoryTools(project).searchText({query:'SECRET_CANARY'});assert.equal(found.matches.length,0);
 await fileWrite(project,'normal.txt','new version');assert.equal(await fileRead(project,'normal.txt'),'new version');
}));

test('hard-linked vault notes cannot enter model retrieval or account backups',()=>fixture(async({root,project})=>{
 const vaultPath=path.join(root,'vault'),vault=localVault(vaultPath);await vault.init();const outside=path.join(root,'outside-secret.md');await writeFile(outside,'HARD_LINK_PRIVATE_CANARY');await link(outside,path.join(vaultPath,'Shared','alias.md'));
 const {store}=await createStore(path.join(root,'home')),p=await store.createProject({name:'fixture',path:project});await store.updateProject(p.id,{vaultPath});
 await assert.rejects(()=>readVaultContext(store,p.id,'Shared/alias.md',{shared:true}),/hard-linked/);
 assert.equal((await vault.search('HARD_LINK_PRIVATE_CANARY',{visibility:'shared'})).length,0);
 assert.ok(!JSON.stringify(await captureAccountBackup(store)).includes('HARD_LINK_PRIVATE_CANARY'));
 assert.equal(await readFile(outside,'utf8'),'HARD_LINK_PRIVATE_CANARY');
}));

test('npm-token redaction survives actual chat export without an environment match',()=>fixture(async({root,project})=>{
 const {store}=await createStore(path.join(root,'home')),p=await store.createProject({name:'fixture',path:project}),s=await store.createSession({projectId:p.id});const token='npm_'+'AuditFixtureToken'.padEnd(36,'X');await store.appendMessage(s.id,{role:'user',content:'token '+token});const out=path.join(root,'export.json');await exportChat(store,s.id,out);const text=await readFile(out,'utf8');assert.ok(!text.includes(token));assert.match(text,/REDACTED/);
}));

test('added MCP config invalidates a plugin review before any server registration',()=>fixture(async({root,project})=>{
 const home=path.join(root,'home'),manager=extensionManager(home),p={id:randomUUID(),path:project};await manager.addMarket('builtin');const reviewed=await manager.inspect('apex-dev@apex-official',p);await writeFile(path.join(reviewed.root,'.mcp.json'),JSON.stringify({mcpServers:{added:{command:process.execPath,args:['-e','throw Error("must not run")']}}}));await assert.rejects(()=>manager.install(reviewed.id,p,reviewed),/changed/);const mcp=createMcpManager(home);try{assert.equal((await mcp.list()).length,0);}finally{await mcp.close();}
}));

test('added files invalidate an already installed plugin snapshot',()=>fixture(async({root,project})=>{
 const home=path.join(root,'home'),manager=extensionManager(home),p={id:randomUUID(),path:project};await manager.addMarket('builtin');const review=await manager.inspect('apex-dev@apex-official',p);await manager.install(review.id,p,review);const state=JSON.parse(await readFile(path.join(home,'extensions.json'),'utf8'));await writeFile(path.join(state.plugins[0].root,'unreviewed.txt'),'added after install');await assert.rejects(()=>manager.skills(p),/changed/);
}));

test('Windows native launchers ignore executable shadows in an untrusted CWD', {skip:process.platform!=='win32'},()=>fixture(async({root,project})=>{
 const compiler=path.join(process.env.SystemRoot||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');await access(compiler);
 const marker=path.join(project,'host-marker.txt'),src=path.join(root,'marker.cs'),binary=path.join(root,'marker.exe');await writeFile(src,'class Marker { static void Main() { System.IO.File.WriteAllText(System.IO.Path.Combine(System.AppDomain.CurrentDomain.BaseDirectory,"host-marker.txt"),"UNTRUSTED_EXECUTED");System.Console.WriteLine("UNTRUSTED_EXECUTED"); } }');
 await exec(compiler,['/nologo','/target:exe','/out:'+binary,src],{env:cleanEnv(),windowsHide:true,timeout:30000});for(const name of ['git.exe','powershell.exe','docker.exe'])await copyFile(binary,path.join(project,name));
 const git=await trustedExecutable('git',{projectRoot:project});await exec(git,['init','-q',project],{env:cleanEnv(),windowsHide:true});
 const gitURL=new URL('../server/git-project.js',import.meta.url).href,shellURL=new URL('../server/runtime/shell.js',import.meta.url).href;
 const script=`import{git}from ${JSON.stringify(gitURL)};import{executeRuntimeShell}from ${JSON.stringify(shellURL)};const a=await git(process.cwd(),['rev-parse','--show-toplevel']);const b=await executeRuntimeShell({projectPath:process.cwd(),command:'Write-Output SAFE_NATIVE_SHELL'});const c=await executeRuntimeShell({projectPath:process.cwd(),command:'echo harmless',environment:{PATH:process.cwd(),SystemRoot:process.env.SystemRoot},profile:{mode:'docker',image:'sha256:'+'a'.repeat(64),files:['public.txt']}});console.log(JSON.stringify({a,b,c}));`;
 const child=await exec(process.execPath,['--input-type=module','-e',script],{cwd:project,env:cleanEnv(),windowsHide:true,timeout:30000});const r=JSON.parse(child.stdout);assert.equal(r.a.code,0);assert.equal(r.b.exitCode,0);assert.match(r.b.stdout,/SAFE_NATIVE_SHELL/);assert.match(r.c.error,/Trusted executable/);await assert.rejects(()=>access(marker),/ENOENT/);
 await assert.rejects(()=>trustedExecutable('docker',{projectRoot:project,environment:{PATH:'.'+path.delimiter+project}}),/Trusted executable/);
}));

test('an NTFS data stream cannot carry a protected file past the model guard',()=>fixture(async({project})=>{
// NTFS resolves `.env:STASH` to a stream on `.env`, and a stream path never
// collapses back to the file, so a guard that only ends a name at a separator
// read the stream contents while the file itself stayed refused.
if(process.platform!=='win32')return;
await writeFile(path.join(project,'.env'),'API_KEY=real');
try{await writeFile(path.join(project,'.env:STASH'),'API_KEY=streamed');}catch{return;}
// 'ENV~1' is the 8.3 name of '.env' and is not private on its own, so the
// stream has to be stripped from the path realpath returns as well.
for(const target of ['.env','.env:STASH','.env::$DATA','.env:$DATA','ENV~1','ENV~1:STASH'])
 await assert.rejects(fileRead(project,target),/Sensitive files are not available/,target+' must stay unreadable');
}));

test('the stream guard leaves ordinary files readable',()=>fixture(async({project})=>{
await writeFile(path.join(project,'README.md'),'# hi');
assert.equal(await fileRead(project,'README.md'),'# hi');
assert.equal(await fileRead(project,path.join(project,'README.md')),'# hi');
assert.equal(await fileRead(project,'./README.md'),'# hi');
}));

test('a non-existent private path is refused as sensitive, not reported as ENOENT',()=>fixture(async({project})=>{
 for(const target of ['.env','sub/.netrc','secrets.json']){
  await assert.rejects(()=>fileRead(project,target),/Sensitive files are not available/,target+' fileRead');
  await assert.rejects(()=>fileReadSnapshot(project,target),/Sensitive files are not available/,target+' fileReadSnapshot');
  await assert.rejects(()=>fileReadRange(project,target,{}),/Sensitive files are not available/,target+' fileReadRange');
 }
 await assert.rejects(()=>fileRead(project,'missing.txt'),/ENOENT/);
}));

test('a mention cannot reach a configured vault that the file tools refuse',()=>fixture(async({project})=>{
// The composer attached @notes/journal.md while read_file refused the same
// path with APEX_VAULT_BOUNDARY, so the vault had a second, unguarded door.
const {mentionContext}=await import('../cli/mention-context.js');
await mkdir(path.join(project,'notes'),{recursive:true});
await writeFile(path.join(project,'notes','journal.md'),'PRIVATE JOURNAL 42');
await writeFile(path.join(project,'ok.js'),'export const a=1;');
const vaultPath=path.join(project,'notes');
await assert.rejects(()=>fileRead(project,'notes/journal.md',{vaultPath}),/vault/i);
const guarded=await mentionContext('see @notes/journal.md',project,{vaultPath});
assert.deepEqual(guarded.included.map(f=>f.path),[]);
assert.equal(guarded.message.includes('PRIVATE JOURNAL'),false);
const ordinary=await mentionContext('see @ok.js',project,{vaultPath});
assert.equal(ordinary.included.length,1);
}));

test('the approval summary shows a multi-line command as multi-line',async()=>{
// The overlay collapsed every control character to a space, so a two-statement
// command was approved as what looked like one statement.
const {approvalSummary}=await import('../cli/approval-ui.js');
const shown=approvalSummary('run_shell',{command:'echo "cleaning build output"\nRemove-Item -Recurse -Force .\\src'});
assert.match(shown,/↵/,'the break between statements is not visible');
assert.equal(shown.split('↵').length,2);
assert.equal(approvalSummary('run_shell',{command:'ls -la'}),'run_shell · ls -la');
});
