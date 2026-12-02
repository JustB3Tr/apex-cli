import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {TerminalUI} from '../cli/terminal.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function terminal(files){
 const input=new PassThrough(),output=new PassThrough();
 input.setRawMode=()=>{};input.isTTY=true;output.columns=90;output.rows=30;
 let text='';output.on('data',chunk=>{text+=chunk.toString();});
 const ui=new TerminalUI(input,output);
 if(files)ui.mentionFiles=files;
 return {ui,input,output,text:()=>text};
}

test('typing @ opens the file list and Tab completes only that path',async()=>{
 const {ui,input,text}=terminal(['src/main.js','cli/terminal.js','tests/terminal.test.js']);
 try{
  const answer=ui.question('',{history:true});
  input.write('explain @cli/ter');
  await wait(60);
  assert.match(text(),/@cli\/terminal\.js/,'the matching file appears while typing a mention');
  input.write('\t');
  await wait(60);
  input.write('\r');
  assert.equal(await answer,'explain @cli/terminal.js ','the sentence is kept and the path is completed in place');
 }finally{ui.close();}
});

test('a completed mention leaves the words after it untouched',async()=>{
 const {ui,input}=terminal(['cli/main.js']);
 try{
  const answer=ui.question('',{history:true});
  input.write('see @cli/ma and more');
  await wait(60);
  // The caret sits inside the path, the way it does when someone goes back to fix a word.
  for(let step=0;step<9;step++){input.write('\x1b[D');await wait(10);}
  await wait(60);
  input.write('\t');
  await wait(60);
  input.write('\r');
  assert.equal(await answer,'see @cli/main.js and more');
 }finally{ui.close();}
});

test('escape dismisses the file list and keeps the text someone typed',async()=>{
 const {ui,input}=terminal(['src/main.js']);
 try{
  const answer=ui.question('',{history:true});
  input.write('look at @src');
  await wait(60);
  input.write('\x1b');
  await wait(60);
  input.write('\r');
  assert.equal(await answer,'look at @src','dismissing offers is not the same as editing the message');
 }finally{ui.close();}
});

test('without a file index the composer behaves exactly as before',async()=>{
 const {ui,input,text}=terminal();
 try{
  const answer=ui.question('',{history:true});
  input.write('email me@example.com');
  await wait(60);
  input.write('\r');
  assert.equal(await answer,'email me@example.com');
  assert.doesNotMatch(text(),/Referenced|src\/main/,'no file menu appears with nothing to offer');
 }finally{ui.close();}
});

test('a shell line or a command line is not treated as a file mention',async()=>{
 const {ui,input}=terminal(['src/main.js']);
 try{
  const answer=ui.question('',{history:true});
  input.write('!cat @sr');
  await wait(60);
  assert.deepEqual(ui.suggestions(),[],'a local shell command has its own syntax');
  input.write('\r');
  assert.equal(await answer,'!cat @sr');
  const second=ui.question('',{history:true});
  input.write('see @sr');
  await wait(60);
  assert.equal(ui.suggestions().length,1,'plain prose still offers the file');
  input.write('\t');
  await wait(60);
  input.write('\r');
  assert.equal(await second,'see @src/main.js ');
 }finally{ui.close();}
});

test('slash commands still complete as whole lines',async()=>{
 const {ui,input}=terminal(['src/main.js']);
 try{
  ui.commands=[{command:'/model',description:'Choose the AI model to use'}];
  const answer=ui.question('',{history:true});
  input.write('/mod');
  await wait(60);
  input.write('\t');
  await wait(60);
  input.write('\r');
  assert.equal(await answer,'/model');
 }finally{ui.close();}
});
test('a file whose name cannot be mentioned never appears in the menu',async()=>{
 const {ui,input}=terminal(['my file.js','src/app.js']);
 try{
  const answer=ui.question('',{history:true});
  input.write('look at @my');
  await wait(60);
  assert.deepEqual(ui.suggestions(),[],'a space would end the token, so the menu stays empty rather than lying');
  input.write(' file');
  await wait(60);
  input.write('\r');
  assert.equal(await answer,'look at @my file');
 }finally{ui.close();}
});

test('Tab on a safe file still works when an unsafe one is nearby',async()=>{
 const {ui,input}=terminal(['my file.js','src/app.js']);
 try{
  const answer=ui.question('',{history:true});
  input.write('check @src/ap');
  await wait(60);
  input.write('\t');
  await wait(60);
  input.write('\r');
  assert.equal(await answer,'check @src/app.js ');
 }finally{ui.close();}
});
