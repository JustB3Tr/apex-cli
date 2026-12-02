import test from 'node:test';import assert from 'node:assert/strict';import {PassThrough} from 'node:stream';import xterm from '@xterm/headless';
import {TerminalUI} from '../cli/terminal.js';import {MenuCommand} from '../cli/menu-command.js';import {footerLine} from '../cli/look.js';import {homeMenu} from '../cli/home-menu.js';import {parseArgs,fixForMessage,FULL_HELP,suggestCommand} from '../cli/main.js';import {commandCatalog} from '../cli/permissions.js';import {popupSetup} from '../cli/menus.js';
function fixture(){const input=new PassThrough(),output=new PassThrough();output.columns=100;output.rows=30;input.setRawMode=()=>{};const terminal=new xterm.Terminal({cols:100,rows:30,allowProposedApi:true});let pending=Promise.resolve();output.on('data',data=>pending=pending.then(()=>new Promise(r=>terminal.write(data.toString(),r))));return {ui:new TerminalUI(input,output),flush:()=>pending,screen:()=>Array.from({length:terminal.rows},(_,i)=>terminal.buffer.active.getLine(terminal.buffer.active.viewportY+i)?.translateToString(true)||'').join('\n'),close(){this.ui.close();input.destroy();output.destroy();terminal.dispose();}};}
const items=[{value:'choice',label:'Choice'}];
test('typed known command rejects the dialog and restores the composer',async()=>{const f=fixture();try{f.ui.commands=[{command:'/doctor'}];const result=f.ui.dialog({title:'Menu',items});f.ui.insert('/doctor');f.ui.key('',{name:'return'});await assert.rejects(result,e=>e instanceof MenuCommand&&e.line==='/doctor');const question=f.ui.question('');f.ui.insert('hello');f.ui.key('',{name:'return'});assert.equal(await question,'hello');}finally{f.close();}});
test('Enter selects the highlighted item',async()=>{const f=fixture();try{const result=f.ui.dialog({title:'Menu',items});f.ui.key('',{name:'return'});assert.equal(await result,'choice');}finally{f.close();}});
test('Escape cancels a dialog',async()=>{const f=fixture();try{const result=f.ui.dialog({title:'Menu',items});f.ui.key('',{name:'escape'});assert.equal(await result,null);}finally{f.close();}});
test('nested dialog displays its breadcrumb',async()=>{const f=fixture();try{const result=f.ui.dialog({title:'Set up',path:['Home','Set up'],items});await f.flush();assert.match(f.screen(),/Home › Set up/);f.ui.key('',{name:'escape'});await result;}finally{f.close();}});
test('F1 describes Enter and the parent destination',async()=>{const f=fixture();try{const result=f.ui.dialog({title:'Set up',path:['Home','Set up'],items});f.ui.key('',{name:'f1'});await f.flush();assert.match(f.screen(),/Enter:/);assert.match(f.screen(),/Esc: back to Home/);f.ui.key('',{name:'escape'});f.ui.key('',{name:'escape'});await result;}finally{f.close();}});
test('footer prompts for a model only when none is selected',()=>{assert.match(footerLine({model:'',cwd:'',executionLabel:''},80),/no model · \/model/);assert.doesNotMatch(footerLine({model:'ollama:qwen'},80),/no model · \/model/);});
test('submenu cancellation returns home without dispatch',async()=>{const answers=['setup',null,null],titles=[],sent=[];await homeMenu({ui:{commands:[{command:'/model'}],dialog:async o=>{titles.push(o.title);return answers.shift();}},dispatch:async line=>sent.push(line)});assert.deepEqual(titles,['Home','Set up','Home']);assert.deepEqual(sent,[]);});
test('--simple is the calm-mode alias of --plain',()=>{assert.equal(parseArgs(['--simple']).plain,true);assert.equal(parseArgs(['--plain']).plain,true);assert.equal(parseArgs(['--simple']).simple,undefined);});
test('submenu selection dispatches its command',async()=>{const answers=['setup','/model',null],sent=[];await homeMenu({ui:{commands:[{command:'/model'}],dialog:async()=>answers.shift()},dispatch:async line=>sent.push(line)});assert.deepEqual(sent,['/model']);});
test('intent search ignores filler words',async()=>{const f=fixture();try{const list=[{value:'work',label:'Work with someone',search:'friend invite collaboration'},{value:'setup',label:'Set up',search:'model keys budget'}];const result=f.ui.dialog({title:'Home',items:list});f.ui.insert('invite a friend');await f.flush();assert.deepEqual(f.ui.dialogItems().map(i=>i.value),['work']);f.ui.key('',{name:'escape'});assert.equal(await result,null);}finally{f.close();}});
test('intent search still finds something when no row matches every word',async()=>{const f=fixture();try{const list=[{value:'work',label:'Work with someone',search:'friend invite collaboration'},{value:'setup',label:'Set up',search:'model keys budget'}];const result=f.ui.dialog({title:'Home',items:list});f.ui.insert('friend budget');await f.flush();assert.deepEqual(f.ui.dialogItems().map(i=>i.value),['work','setup']);f.ui.key('',{name:'escape'});assert.equal(await result,null);}finally{f.close();}});
test('a no-model failure knows which menu fixes it',()=>{assert.equal(fixForMessage('Choose a model with /model before sending a message.'),'/model');assert.equal(fixForMessage('Something else broke'),null);assert.equal(fixForMessage(null),null);});
test('the welcome offers a question-first path',async()=>{const writes=[];const r=await popupSetup({ui:{withOverlay:fn=>fn(),dialog:async()=>'ask'},store:{writeSettings:async v=>writes.push(v)}});assert.equal(r.completed,true);assert.equal(r.ask,true);assert.equal(writes[0].onboardingVersion,3);});
test('the tour is five cards and returns to Home',async()=>{const answers=['check','tour','next','next','next','next','next',null],titles=[];await homeMenu({ui:{commands:[{command:'/doctor'}],dialog:async o=>{titles.push(o.title);return answers.shift();}},dispatch:async()=>{}});assert.deepEqual(titles.slice(0,7),['Home','Check','Tour · 1 of 5','Tour · 2 of 5','Tour · 3 of 5','Tour · 4 of 5','Tour · 5 of 5']);assert.equal(titles.length,8);assert.equal(titles[7],'Home');});
test('the tour is a registered command',()=>{assert.ok(commandCatalog(FULL_HELP).some(row=>row.command==='/tour'));});
test('an unknown command points at the nearest one',()=>{assert.equal(suggestCommand('/modle',[{command:'/mode'},{command:'/model'}]),'Did you mean /model? Type /home to search every command.');assert.equal(suggestCommand('/zzzz',[{command:'/model'}]),'Type /home to search every command.');assert.equal(suggestCommand('/model',[{command:'/model'}]),'');assert.equal(suggestCommand('hello',[{command:'/model'}]),'');});

test('the plain terminal shows where a menu sits',async()=>{
 const {PlainTerminalUI}=await import('../cli/plain-terminal.js');
 const {PassThrough}=await import('node:stream');
 const input=new PassThrough(),output=new PassThrough();let text='';
 output.on('data',chunk=>{text+=chunk.toString();});
 const ui=new PlainTerminalUI(input,output);
 try{
  const answer=ui.dialog({title:'Set up',path:['Home','Set up'],items:[{value:'model',label:'Model and effort'},{value:'back',label:'Back'}]});
  input.write('1\n');
  assert.equal(await answer,'model');
  assert.match(text,/Home > Set up/);
  assert.match(text,/Set up/);
 }finally{ui.close();input.destroy();output.destroy();}
});
