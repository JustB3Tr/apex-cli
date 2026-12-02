import test from 'node:test';import assert from 'node:assert/strict';import {PassThrough} from 'node:stream';
import {TerminalUI} from '../cli/terminal.js';import {systemClipboard} from '../cli/clipboard.js';import {menuHelp} from '../cli/menu-help.js';
const tick=()=>new Promise(r=>setTimeout(r,5));
function uiFixture(clipboard){const input=new PassThrough(),output=new PassThrough();output.columns=90;output.rows=30;input.setRawMode=()=>{};let screen='';output.on('data',b=>screen+=b);return {ui:new TerminalUI(input,output,{clipboard}),screen:()=>screen,close(){this.ui.close();input.destroy();output.destroy();}};}
test('clipboard pastes never submit, preserve multiline payloads, and copy expanded drafts',async()=>{
 let copied;const f=uiFixture({read:async()=> 'line one\nline two',write:async value=>{copied=value;}});
 try{const answer=f.ui.question('',{history:true});f.ui.key('',{name:'f7'});await tick();assert.equal(f.ui.expanded(),'line one\nline two');assert.ok(f.ui.active);f.ui.key('',{name:'f6'});await tick();assert.equal(copied,'line one\nline two');f.ui.key('',{name:'return'});assert.equal(await answer,copied);}finally{f.close();}
});
test('hidden fields accept clipboard but refuse copying, while explicit invitation copy is supported',async()=>{
 let copied;const f=uiFixture({read:async()=> 'private-fixture',write:async value=>{copied=value;}});
 try{const secret=f.ui.question('',{secret:true});f.ui.key('',{name:'v',ctrl:true});await tick();f.ui.key('',{name:'f6'});await tick();assert.equal(copied,undefined);assert.doesNotMatch(f.screen(),/private-fixture/);f.ui.key('',{name:'return'});assert.equal(await secret,'private-fixture');
 const popup=f.ui.dialog({title:'Copy private invitation',copyValue:'fixture-invitation',items:[{value:true,label:'Done'}]});f.ui.key('',{name:'f6'});await tick();assert.equal(copied,'fixture-invitation');assert.doesNotMatch(f.screen(),/fixture-invitation/);f.ui.key('',{name:'return'});assert.equal(await popup,true);
 }finally{f.close();}
});
test('late clipboard read cannot paste into a different prompt',async()=>{
 let finish;const f=uiFixture({read:()=>new Promise(r=>finish=r),write:async()=>{}});
 try{const first=f.ui.question('',{history:true});f.ui.key('',{name:'f7'});f.ui.cancelQuestion();await first;const next=f.ui.question('',{secret:true});finish('old text');await tick();assert.equal(f.ui.active.text,'');f.ui.cancelQuestion();await next;}finally{f.close();}
});
test('every popup receives navigation help and wrapped descriptions keep mouse selection aligned',async()=>{
 const f=uiFixture({read:async()=>'',write:async()=>{}});f.ui.output.columns=50;
 try{const answer=f.ui.dialog({title:'Test',description:'This detailed explanation wraps across several lines so the click target must follow the actual menu layout.',items:[{value:'picked',label:'Choose me'}]});assert.match(f.screen(),/Esc close/);const hit=f.ui.dialogHits[0];f.ui.handleMouse(0,1,hit.row);assert.equal(await answer,'picked');assert.match(menuHelp('Paste room invitation'),/server address is included/);}finally{f.close();}
});
test('clipboard writes send literal content via stdin, never a shell argument',async()=>{
 const calls=[];const cb=systemClipboard({platform:'win32',run:(command,args,options,done)=>{const input={on(){},end(value){calls.push({command,args,value});queueMicrotask(()=>done(null,''));}};return {stdin:input};}});
 await cb.write('$(bad) & "literal"');assert.equal(calls[0].value,'$(bad) & "literal"');assert.ok(!calls[0].args.some(x=>x.includes('$(bad)')));
});
