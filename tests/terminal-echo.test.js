import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {TerminalUI} from '../cli/terminal.js';
import {runCommandEchoing} from '../cli/command-echo.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function terminal(){
 const input=new PassThrough(),output=new PassThrough();
 input.setRawMode=()=>{};input.isTTY=true;output.columns=90;output.rows=30;
 let text='';output.on('data',chunk=>{text+=chunk.toString();});
 const ui=new TerminalUI(input,output);
 return {ui,input,output,text:()=>text};
}

test('a menu that was cancelled takes its command line back out of the transcript',async()=>{
 const {ui,input}=terminal();
 try{
  const answer=ui.question('',{history:true});
  input.write('/model\r');
  assert.equal(await answer,'/model');
  assert.ok(ui.screenHistory.some(line=>line.includes('/model')),'the typed command is echoed first');
  // The command opens a menu; the person presses Esc.
  await runCommandEchoing(ui,async()=>{
   const menu=ui.dialog({title:'Model',items:[{value:'a',label:'A'},{value:'b',label:'B'}]});
   input.write('\x1b');
   await wait(120);
   assert.equal(await menu,null);
  });
  assert.ok(!ui.screenHistory.some(line=>line.includes('/model')),'a command that never ran leaves no line behind');
 }finally{ui.close();}
});

test('a menu that answered keeps its command line in the transcript',async()=>{
 const {ui,input}=terminal();
 try{
  const answer=ui.question('',{history:true});
  input.write('/model\r');
  assert.equal(await answer,'/model');
  await runCommandEchoing(ui,async()=>{
   const menu=ui.dialog({title:'Model',items:[{value:'a',label:'A'},{value:'b',label:'B'}]});
   input.write('\r');
   assert.equal(await menu,'a');
  });
  assert.ok(ui.screenHistory.some(line=>line.includes('/model')));
 }finally{ui.close();}
});

test('menus stop repeating the clipboard hint on every dialog',async()=>{
 const {ui,input,text}=terminal();
 try{
  const menu=ui.dialog({title:'Home',items:[{value:'ask',label:'Ask something'},{value:'all',label:'All commands'}]});
  await wait(40);
  assert.doesNotMatch(text(),/F6 copy · F7 paste/,'the clipboard line no longer takes a row of its own');
  assert.match(text(),/F6 copy/,'F6 is still discoverable in the hint');
  assert.match(text(),/Esc/,'the hint that matters is still there');
  // F1 explains the rest, including the clipboard keys on a narrow terminal.
  ui.key('',{name:'f1'});
  await wait(40);
  assert.match(text(),/F6 copies the highlighted choice/);
  ui.key('',{name:'escape'}); // Close the help overlay.
  await wait(40);
  ui.key('',{name:'escape'}); // Cancel the dialog itself.
  await wait(120);
  assert.equal(await menu,null);
 }finally{ui.close();}
});
