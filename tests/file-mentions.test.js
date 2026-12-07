import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {activeMention,rankMentions,completeMention,mentionTokens,directoryOf,mentionable} from '../cli/file-mentions.js';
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
 // A sentence-ending period typed after the mention stays in the sentence.
 assert.deepEqual(completeMention('see @cli/ma.',14,'@cli/main.js'),{text:'see @cli/main.js.',cursor:16});
 assert.deepEqual(completeMention('is it @a.js?!',14,'@a.js'),{text:'is it @a.js?!',cursor:11});
 assert.deepEqual(completeMention('see "@cli/ma"',12,'@cli/main.js'),{text:'see "@cli/main.js"',cursor:17});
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
 // A mention inside brackets or quotes is the same file the caret offered.
 assert.deepEqual(mentionTokens('see [@cli/main.js] and "@src/a.js" and `@x/y.js`'),['cli/main.js','src/a.js','x/y.js']);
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
 assert.match(result.message,/--- src\/main\.js \(26 B\) ---/,'a small file reports its real size, not a rounded KB');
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
test('the budget covers the whole message that reaches the model',async()=>scratch(async root=>{
 const limits={maxFiles:8,totalBytes:24000,perFileBytes:12000};
 for(let i=0;i<5;i++)await writeFile(path.join(root,'f'+i+'.txt'),'Z'.repeat(12000));
 const result=await mentionContext('@f0.txt @f1.txt @f2.txt @f3.txt @f4.txt',root,{limits});
 assert.ok(result.spent<=limits.totalBytes,'the assembled prompt never outgrows its own limit');
 assert.ok(result.included.length>0);
 assert.equal(result.spent,Buffer.byteLength(result.message,'utf8'),'the reported size is measured, not estimated');
}));

test('a long message is charged first, so a file is dropped rather than truncated to nothing',async()=>scratch(async root=>{
 await writeFile(path.join(root,'a.txt'),'y'.repeat(2000));
 const result=await mentionContext('q'.repeat(23000)+' @a.txt',root,{limits:{maxFiles:8,totalBytes:24000,perFileBytes:12000}});
 assert.equal(result.included.length,0,'the person\'s own words are never cut out of the way of an attachment');
 assert.match(result.skipped.at(0).reason,/no room left/);
 assert.equal(result.message,'q'.repeat(23000)+' @a.txt');
}));

test('a truncated file tells the model where the excerpt stops and how to read the rest',async()=>scratch(async root=>{
 await writeFile(path.join(root,'big.js'),'line();\n'.repeat(4000));
 const result=await mentionContext('explain @big.js',root);
 assert.deepEqual(result.truncated,['big.js']);
 assert.match(result.message,/truncated from/,'the header says the full size');
 assert.match(result.message,/read it with a ranged read of big\.js/);
 assert.match(result.message,/lines 1-\d+/,'the model knows where to resume');
}));

test('a cut never splits a multi-byte character in half',async()=>scratch(async root=>{
 // A surrogate pair straddling the cut would render as U+FFFD and silently
 // change what the model reads.
 await writeFile(path.join(root,'emoji.txt'),'a'.repeat(11999)+String.fromCodePoint(0x1F600).repeat(20));
 const result=await mentionContext('@emoji.txt',root,{limits:{maxFiles:8,totalBytes:24000,perFileBytes:12000}});
 assert.ok(!result.included[0].content.includes(String.fromCharCode(0xFFFD)),'no replacement character appears');
}));

test('the menu never offers a path that would resolve to a different file',()=>{
 // "my file.js" cannot be mentioned: the space ends the token, so the message
 // would name "my" instead. Offering it would be a lie.
 assert.deepEqual(rankMentions(['my file.js','ok.js'],'ok').map(item=>item.path),['ok.js']);
 assert.deepEqual(rankMentions(['my file.js'],'my file'),[]);
 assert.equal(mentionable('ok.js'),true);
 assert.equal(mentionable('fn(1).js'),true,'brackets inside a name are fine');
 assert.equal(mentionable('poll.js.'),false,'a trailing dot would be read as punctuation');
 assert.equal(mentionable('a@b.js'),false);
});

test('a Windows-style path completes and resolves as one mention',async()=>{
 const back='cli'+String.fromCharCode(92)+'main.js';
 assert.equal(completeMention('@cli'+String.fromCharCode(92)+'m',6,'@'+back).text,'@cli/main.js ');
 assert.deepEqual(mentionTokens('open @'+back+' now'),['cli/main.js']);
 assert.deepEqual(rankMentions([back],'cli/main').map(item=>item.path),[back],'a stored backslash path still matches');
});

test('a 400-file message stays fast and bounded',async()=>scratch(async root=>{
 await writeFile(path.join(root,'c0.js'),'x');
 const message=Array.from({length:400},(_,i)=>'@c'+i+'.js').join(' ');
 const started=Date.now(),result=await mentionContext(message,root);
 assert.ok(Date.now()-started<3000);
 assert.equal(result.included.length,1);
 assert.equal(result.skipped.length,399);
}));

test('object prototype names are treated as ordinary missing files',async()=>scratch(async root=>{
 const result=await mentionContext('@__proto__ @constructor @toString',root);
 assert.equal(result.included.length,0);
 assert.equal(result.skipped.length,3);
}));
test('the header reports the real file size, not a double-divided one',async()=>scratch(async root=>{
 await writeFile(path.join(root,'big.txt'),'z'.repeat(33*1024));
 const result=await mentionContext('@big.txt',root,{limits:{maxFiles:8,totalBytes:24000,perFileBytes:12000}});
 const header=result.message.split('\n').find(line=>line.startsWith('---'));
 assert.equal(header,'--- big.txt (12 KB · truncated from 33 KB) ---');
}));
test('the index cache stays bounded when projects are visited',async()=>scratch(async root=>{
 const {indexSize}=await import('../cli/mention-context.js');
 resetMentionIndex();
 for(let i=0;i<8;i++){const dir=path.join(root,'p'+i);await mkdir(dir);await writeFile(path.join(dir,'a.js'),'x');await mentionIndex(dir);}
 assert.ok(indexSize()<=4,'a long session must not pin every checkout it has visited');
 resetMentionIndex();
}));
test('binary files are skipped even when they contain no NUL byte',async()=>scratch(async root=>{
 // A PNG header has no NUL for its first bytes; attaching it would hand the
 // model mojibake and charge the budget for it.
 await writeFile(path.join(root,'png.dat'),Buffer.from([0x89,0x50,0x4e,0x47,1,2,3,0xff,0xfe]));
 await writeFile(path.join(root,'ok.js'),'const x=1;');
 await writeFile(path.join(root,'tabs.txt'),'a\tb\nc\td','utf8');
 await writeFile(path.join(root,'crlf.txt'),'line1\r\nline2\r\n');
 const result=await mentionContext('@png.dat @ok.js @tabs.txt @crlf.txt',root);
 assert.deepEqual(result.included.map(file=>file.path),['ok.js','tabs.txt','crlf.txt'],'real text survives, including tabs and CRLF');
 assert.deepEqual(result.skipped.map(file=>file.path),['png.dat']);
 assert.match(result.skipped[0].reason,/not a text file/);
}));
test('a refused file says why it was refused',async()=>scratch(async root=>{
 await writeFile(path.join(root,'credentials.json'),'{"token":"x"}');
 await writeFile(path.join(root,'.env'),'SECRET=1');
 const result=await mentionContext('@credentials.json @.env @missing.js',root);
 assert.deepEqual(result.skipped.map(file=>file.path),['credentials.json','.env','missing.js']);
 assert.equal(result.skipped[0].reason,'sensitive path','a policy refusal is not a missing file');
 assert.equal(result.skipped[2].reason,'file not found');
}));
test('a wide-character file is measured in bytes, so its excerpt fits the per-file cap',async()=>scratch(async root=>{
  // Counting characters and subtracting a byte overrun made the arithmetic negative,
  // and the file was silently dropped as soon as its text was not plain ASCII.
  const text=String.fromCharCode(0x4f60,0x597d,0x4e16,0x754c).repeat(3000);
  await writeFile(path.join(root,'cjk.txt'),text,'utf8');
  const limits={maxFiles:8,totalBytes:24000,perFileBytes:12000},result=await mentionContext('read @cjk.txt',root,{limits});
  assert.equal(result.included.length,1,'a non-ASCII file is still attached');
  assert.ok(result.included[0].bytes<=limits.perFileBytes,'the per-file cap is bytes, not characters');
  assert.ok(result.spent<=limits.totalBytes);
  assert.match(result.message,/truncated/,'the model is told the excerpt is short');
}));
test('one file named two ways is attached once',async()=>scratch(async root=>{
  await writeFile(path.join(root,'a.txt'),'body');
  const result=await mentionContext('@./a.txt and @sub/../a.txt',root);
  assert.equal(result.included.length,1);
  assert.equal(result.skipped[0].reason,'already referenced');
}));
test('a small mention reports a real size and an empty file says so',async()=>scratch(async root=>{
  await writeFile(path.join(root,'tiny.txt'),'abc');
  await writeFile(path.join(root,'empty.txt'),'');
  const small=await mentionContext('@tiny.txt',root);
  assert.match(small.message,/--- tiny\.txt \(3 B\) ---/,'3 bytes is not rounded up to 1 KB');
  const empty=await mentionContext('@empty.txt',root);
  assert.match(empty.message,/--- empty\.txt \(empty\) ---/);
}));
test('binary bytes past the old four-kilobyte sample are still refused',async()=>scratch(async root=>{
  // Only a sample used to be inspected; the control bytes here start after it.
  const head=Buffer.alloc(5000,0x20),tail=Buffer.alloc(60,0x01);
  await writeFile(path.join(root,'mixed.txt'),Buffer.concat([head,tail]));
  const result=await mentionContext('@mixed.txt',root);
  assert.equal(result.included.length,0,'a file with a binary tail is not attached');
  assert.equal(result.skipped[0].reason,'not a text file');
}));
