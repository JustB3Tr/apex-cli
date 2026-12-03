import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,link,mkdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {autoPermission,PERMISSIONS} from '../cli/permissions.js';

const scratch=fn=>mkdtemp(path.join(os.tmpdir(),'apex-perm-')).then(async root=>{try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}});
const decide=(root,over={})=>autoPermission({tool:'write_file',args:{path:'readme.md',content:'# hi\n'},root,mode:'build',permissions:'auto',...over});

test('auto mode allows a bounded new source/text write',()=>scratch(async root=>{
 const decision=await decide(root);
 assert.equal(decision.decision,'allow');
}));

test('auto mode allows overwriting an ordinary single-link file',()=>scratch(async root=>{
 await writeFile(path.join(root,'readme.md'),'old');
 assert.equal((await decide(root)).decision,'allow');
}));

test('auto mode asks instead of promising a write the runtime refuses for a hard-linked target',()=>scratch(async root=>{
 await writeFile(path.join(root,'.npmrc'),'registry=https://registry.npmjs.org/\n');
 await link(path.join(root,'.npmrc'),path.join(root,'notes.md'));
 const decision=await decide(root,{args:{path:'notes.md',content:'# hijacked\n'}});
 assert.equal(decision.decision,'ask');
 assert.match(decision.reason,/Hard-linked or non-regular/i);
}));

test('auto mode asks for a hard link even when it points at an ordinary file',()=>scratch(async root=>{
 await writeFile(path.join(root,'a.md'),'shared');
 await link(path.join(root,'a.md'),path.join(root,'b.md'));
 assert.equal((await decide(root,{args:{path:'b.md',content:'x'}})).decision,'ask');
}));

test('auto mode asks for a directory target',()=>scratch(async root=>{
 await mkdir(path.join(root,'folder.md'));
 assert.equal((await decide(root,{args:{path:'folder.md',content:'x'}})).decision,'ask');
}));

test('auto mode asks for protected names, dotfiles, lockfiles and unknown extensions',()=>scratch(async root=>{
 for(const file of ['package.json','package-lock.json','npm-shrinkwrap.json','AGENTS.md','CLAUDE.md','.env','.npmrc','sub/.git/config','script.sh','binary.bin']){
  assert.equal((await decide(root,{args:{path:file,content:'x'}})).decision,'ask',file+' should require approval');
 }
}));

test('auto mode asks when the path cannot be verified inside the project',()=>scratch(async root=>{
 for(const file of ['../escape.md','C:/Windows/win.ini','/etc/passwd']){
  assert.equal((await decide(root,{args:{path:file,content:'x'}})).decision,'ask',file+' should require approval');
 }
}));

test('read-only and plan modes deny every write',()=>scratch(async root=>{
 assert.equal((await decide(root,{permissions:'read-only'})).decision,'deny');
 assert.equal((await decide(root,{mode:'plan'})).decision,'deny');
}));

test('non-write tools and shell commands always ask under auto',()=>scratch(async root=>{
 assert.equal((await autoPermission({tool:'run_shell',args:{command:'rm -rf /'},root,mode:'build',permissions:'auto'})).decision,'ask');
 assert.equal((await autoPermission({tool:'write_file',args:{path:'readme.md',content:'x'.repeat(200001)},root,mode:'build',permissions:'auto'})).decision,'ask');
}));

test('the permission list the CLI exposes is exactly the supported set',()=>{
 assert.deepEqual(PERMISSIONS,['ask','auto','read-only','bypass']);
});
