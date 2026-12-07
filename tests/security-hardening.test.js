import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,link} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {registerSecret,scrub,cleanText,privatePath,detectSecrets} from '../server/safe-content.js';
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
test('vendor tokens from pasted logs are scrubbed, not echoed into transcripts',()=>{
// Each of these is a real shape used by a vendor whose key names give nothing
// away: the old pattern matched sk-/gh_/npm_/hf_/AIza/AKIA and JWT only, so a
// pasted Slack, Stripe, GitLab, Heroku or SendGrid key survived into the
// transcript, the exported bundle and the vault excerpt unchanged.
// Built by concatenation rather than written out: GitHub push protection
// matches any literal of the right prefix and length, and refuses the push
// whether or not the body is fake. Assembling the sample keeps the test while
// keeping a pushable repository.
const fake=s=>'EXAMPLE'+s;
const shapes={
 ['xoxb-'+fake('0EXAMPLE012345EXAMPLE0123')]:'Slack bot',
 ['xoxp-'+fake('0EXAMPLE012345-EXAMPLE0123')]:'Slack user',
 ['xapp-1-A'+fake('00-EXAMPLE012345-EXAMPLE0123456789EXAMPLE012345')]:'Slack app',
 ['sk_live_'+fake('0abcdefghijklmnop')]:'Stripe live',
 ['rk_test_'+fake('0abcdefghijklmnop')]:'Stripe restricted',
 ['glpat-'+fake('abcdefghijklmno')]:'GitLab',
 ['HRKU-'+fake('abcdefghijklmnopqrstu')]:'Heroku',
 ['SG.'+fake('ghijklmnop')+'.'+fake('ghijklmnopqrstuvwxyz0123456789ABCDEFGK')]:'SendGrid'
};
for(const [token,vendor] of Object.entries(shapes)){
 const line='paste: '+token+' done';
 assert.equal(scrub(line).includes(token),false,vendor+' token survived scrub');
 assert.equal(scrub(line),'paste: [REDACTED] done',vendor+' token disturbed surrounding text');
}
});

test('scrub redacts a token next to punctuation but leaves diffs and ids readable',()=>{
const token='sk-'+'a1'.repeat(20);
for(const frame of ['(', '"', '_', '-', '', 'sk-'+'b1'.repeat(20)+' and '])
 assert.equal(scrub(frame+token).includes(token),false,'token survived after '+JSON.stringify(frame));
// A 40-hex git SHA and a UUID are not secrets; redacting them would turn every
// diff line and every lockfile id into noise.
const sha='9f2c1d7a4b6e8f0a1b2c3d4e5f60718293a4b5c6';
assert.equal(scrub('commit '+sha),'commit '+sha);
const uuid='3f2504e0-4f89-11d3-9a0c-0305e82c3301';
assert.equal(scrub('id '+uuid),'id '+uuid);
assert.equal(scrub('use sk_live and glpat- prefixes'),'use sk_live and glpat- prefixes');
});

test('detectSecrets names the vendor token kinds scrub removes',()=>{
const found=detectSecrets('xoxb-EXAMPLE0EXAMPLE0-EXAMPLE012345EXAMPLE0123 glpat-EXAMPLEabcdefghijklmno');
assert.deepEqual(found.map(f=>f.kind).sort(),['gitlab-token','slack-token']);
});

test('scrub stays linear on one long unbroken token-like run',()=>{
// The AWS assignment guards opened with an unbounded [A-Za-z0-9_]* before a
// literal, so every start position retried the whole run: 160KB of one word
// took 24s. A pasted minified log line would have hung the CLI.
const text='a'.repeat(160000);
const started=performance.now();
const out=scrub(text);
const ms=performance.now()-started;
assert.equal(out,text);
assert.ok(ms<2000,'scrub took '+Math.round(ms)+'ms on a 160KB run');
assert.equal(scrub('AWS_SECRET_ACCESS_KEY=abc123def456ghi789'),'AWS_SECRET_ACCESS_KEY=[REDACTED]');
assert.equal(scrub('APP_AWS_SESSION_TOKEN=abc123def456ghi789'),'APP_AWS_SESSION_TOKEN=[REDACTED]');
});
