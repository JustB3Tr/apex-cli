import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,link} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {registerSecret,scrub,cleanText,privatePath} from '../server/safe-content.js';
import {scrubVaultText} from '../server/vault.js';
import {exportChat} from '../server/bundles.js';
import {createStore} from '../server/store.js';
import {saveRepo} from '../server/git-project.js';

const scratch=fn=>mkdtemp(path.join(os.tmpdir(),'apex-sec-')).then(async root=>{try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}});

test('a registered opaque secret is redacted by scrub without an env or name match',()=>{
 const secret='opaque'+randomUUID().replaceAll('-','')+'xyz';
 assert.ok(!/KEY|TOKEN|SECRET|PASSWORD/i.test('opaque'));
 registerSecret(secret);
 assert.equal(scrub('leak '+secret+' end'),'leak [REDACTED] end');
 assert.ok(scrubVaultText('note\n'+secret+'\n').includes('[REDACTED]'));
});

test('registerSecret ignores short and oversized values',()=>{
 registerSecret('short');registerSecret('x'.repeat(9000));
 assert.equal(scrub('short stays readable'),'short stays readable');
});

test('cleanText strips ANSI CSI/OSC and control bytes but keeps newlines',()=>{
 const dirty='a\x1b[31mb\x1b]0;title\x07c\x1bd\ne\x00f';
 const clean=cleanText(dirty);
 assert.equal(clean,'abcd\nef');
});

test('exportChat redacts a registered secret from the written bundle',()=>scratch(async root=>{
 const secret='registered-'+randomUUID().replaceAll('-','');
 registerSecret(secret);
 const {store}=await createStore(path.join(root,'state')),project=await store.createProject({name:'P',path:path.join(root,'project')}),session=await store.createSession({projectId:project.id,title:'chat '+secret});
 await store.appendMessage(session.id,{id:randomUUID(),role:'user',content:'please keep '+secret+' safe'});
 const file=path.join(root,'bundle.json');await exportChat(store,session.id,file);
 const text=await readFile(file,'utf8');assert.ok(!text.includes(secret));assert.ok(text.includes('[REDACTED]'));
}));

test('scrub redacts AWS access keys and JWTs but leaves lookalikes readable',()=>{
 const aws='AKIAIOSFODNN7EXAMPLE',jwt='eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij';
 assert.equal(scrub('key '+aws+' end'),'key [REDACTED] end');
 assert.equal(scrub('token '+jwt+' end'),'token [REDACTED] end');
 assert.equal(scrub('ordinary AKIASHORT text stays'),'ordinary AKIASHORT text stays');
});

test('privatePath still rejects credentials hidden under a plugin folder',()=>{
 assert.equal(privatePath('credentials.txt'),true);
 assert.equal(privatePath('.claude-plugin/credentials.txt'),true);
 assert.equal(privatePath('src/index.js'),false);
});

test('saveRepo refuses to auto-stage a hard-linked repository file',()=>scratch(async root=>{
 const {execFileSync}=await import('node:child_process');
 execFileSync('git',['init','-q'],{cwd:root});
 const a=path.join(root,'a.txt');await writeFile(a,'linked content');await link(a,path.join(root,'b.txt'));
 await assert.rejects(()=>saveRepo(root,'save'),/hard.link|excluded|outside|secret/i);
}));