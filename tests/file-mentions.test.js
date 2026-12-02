import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {activeMention,rankMentions,completeMention,mentionTokens,directoryOf} from '../cli/file-mentions.js';
import {listMentionFiles,mentionIndex,mentionContext,resetMentionIndex,skippedDirectory} from '../cli/mention-context.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-mention-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

test('a mention starts at the line or after a separator, never inside an address',()=>{
 assert.deepEqual(activeMention('explain @cli/ter',16),{start:8,end:16,query:'cli/ter'});
 assert.deepEqual(activeMention('@src',4),{start:0,end:4,query:'src'});
 assert.equal(activeMention('mail me@example.com',18),null,'an email is not a mention');
 assert.equal(activeMention('nothing here',12),null);
 // The caret can sit inside a path; the token still ends at the next space.
 assert.deepEqual(activeMention('see @cli/main.js now',11),{start:4,end:16,query:'cli/ma'});
 assert.deepEqual(activeMention('open (@cli/x.js)',15),{start:6,end:15,query:'cli/x.js'});
});

test('completing a mention replaces only that token and leaves the sentence alone',()=>{
 assert.deepEqual(completeMention('explain @cli/ter',16,'@cli/terminal.js'),{text:'explain @cli/terminal.js ',cursor:25});
 assert.deepEqual(completeMention('see @cl rest',7,'@cli/main.js'),{text:'see @cli/main.js rest',cursor:16});
 assert.deepEqual(completeMention('no mention',10,'@a.js'),{text:'no mention',cursor:10});
});

test('ranking prefers a filename over a path and a shallow file over a deep one',()=>{
 const files=['src/deep/terminal.js','cli/terminal.js','tests/terminal.test.js','cli/other.js'];
 assert.equal(rankMentions(files,'terminal.js')[0].path,'cli/terminal.js');
 assert.deepEqual(rankMentions(files,'term').map(item=>item.path),['cli/terminal.js','tests/terminal.test.js','src/deep/terminal.js']);
 assert.equal(rankMentions(files,'deep').at(0).path,'src/deep/terminal.js');
 assert.deepEqual(rankMentions(files,'zzz'),[]);
 assert.equal(rankMentions(files,'other')[0].description,'cli');
 assert.equal(directoryOf('main.js'),'project root');
 assert.deepEqual(rankMentions(['a/b/c.js','z.js'],'').map(item=>item.path),['z.js','a/b/c.js'],'a bare @ offers the shallow files first');
 assert.equal(rankMentions(files,'term',{limit:2}).length,2);
 assert.equal(rankMentions(['cli/file-mentions.js'],'fmnt')[0].path,'cli/file-mentions.js','letters in order still find a file');
 assert.equal(rankMentions(files,'cli/term')[0].value,'@cli/terminal.js');
});

test('mention tokens are unique and survive trailing punctuation',()=>{
 assert.deepEqual(mentionTokens('see @cli/main.js. and @src/a.js, also @cli/main.js again'),['cli/main.js','src/a.js']);
 assert.deepEqual(mentionTokens('no mention here'),[]);
});

test('discovery skips dependencies, build output and the audit trail',async()=>scratch(async root=>{
 const put=async (name,text='x')=>{const file=path.join(root,name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,text);};
 await put('src/a.js');await put('.github/workflows/ci.yml');await put('node_modules/pkg/index.js');await put('.git/config');
 await put('artifacts/release/big.tgz');await put('.Codex/audit-tmp/AUDIT.md');await put('dist/bundle.js');await put('src/deep/nested/thing.ts');await put('.env','KEY=x');await put('credentials.json','{}');await put('.apex/state.json','{}');
 const files=await listMentionFiles(root);
 assert.ok(files.includes('src/a.js'));
 assert.ok(files.includes('.github/workflows/ci.yml'),'hidden config that people really mention stays');
 assert.ok(files.includes('src/deep/nested/thing.ts'));
 assert.ok(!files.includes('.env'),'a credential-shaped file is never offered');
 assert.ok(!files.includes('credentials.json'));
 for(const skipped of ['node_modules/pkg/index.js','.git/config','artifacts/release/big.tgz','.Codex/audit-tmp/AUDIT.md','dist/bundle.js'])assert.ok(!files.includes(skipped),skipped+' should stay out of the index');
 assert.equal(skippedDirectory('Node_Modules'),true);
}));

test('the index is reused until it expires',async()=>scratch(async root=>{
 await writeFile(path.join(root,'a.js'),'x');
 resetMentionIndex();
 const first=await mentionIndex(root);
 assert.equal(await mentionIndex(root),first,'a second prompt does not walk the checkout again');
 const expired=await mentionIndex(root,{now:first.at+60000});
 assert.notEqual(expired,first);
 resetMentionIndex();
}));

test('expansion attaches the file and keeps the typed sentence intact',async()=>scratch(async root=>{
 await mkdir(path.join(root,'src'),{recursive:true});
 await writeFile(path.join(root,'src/main.js'),'export const answer = 42;\n');
 const result=await mentionContext('why is @src/main.js like this?',root);
 assert.equal(result.included.length,1);
 assert.ok(result.bytes>0);
 assert.match(result.message,/^why is @src\/main\.js like this\?/,'the transcript keeps the words the person typed');
 assert.match(result.message,/Referenced files/);
 assert.match(result.message,/export const answer = 42/);
 assert.match(result.message,/--- src\/main\.js \(1 KB\) ---/);
}));

test('expansion refuses what the model could not read and says why',async()=>scratch(async root=>{
 await writeFile(path.join(root,'auth-token'),'secret');
 await writeFile(path.join(root,'notes.md'),'plain');
 const sensitive=await mentionContext('look at @auth-token',root);
 assert.equal(sensitive.included.length,0,'a sensitive path is never attached');
 assert.equal(sensitive.skipped.at(0).path,'auth-token');
 assert.equal(sensitive.message,'look at @auth-token','nothing is invented when nothing is attached');
 const escape=await mentionContext('look at @../outside.txt',root);
 assert.equal(escape.included.length,0,'a path outside the project is not read');
 assert.deepEqual((await mentionContext('same @notes.md and @notes.md',root)).included.length,1,'the same file is attached once');
 assert.equal((await mentionContext('@notes.md.',root)).included.length,1,'trailing punctuation still resolves');
}));

test('expansion is bounded and marks what it cut',async()=>scratch(async root=>{
 await writeFile(path.join(root,'big.txt'),'abcdefghij'.repeat(200));
 const result=await mentionContext('read @big.txt',root,{limits:{maxFiles:2,totalBytes:1000,perFileBytes:120}});
 assert.equal(result.included[0].truncated,true);
 assert.match(result.message,/truncated/);
 assert.ok(result.bytes<=1000);
 await writeFile(path.join(root,'second.txt'),'two');
 const capped=await mentionContext('@big.txt @second.txt',root,{limits:{maxFiles:1,totalBytes:1000,perFileBytes:120}});
 assert.equal(capped.included.length,1);
 assert.equal(capped.skipped.at(0).reason,'over the 1-file limit');
}));
