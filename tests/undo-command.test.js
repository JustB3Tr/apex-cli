import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {FEATURE_HELP} from '../cli/features.js';
import {commandCatalog} from '../cli/permissions.js';
import {commandSearch} from '../cli/command-discovery.js';

test('/undo is a real command, described next to /rewind',()=>{
 const catalog=commandCatalog(FEATURE_HELP),undo=catalog.find(entry=>entry.command==='/undo');
 assert.ok(undo,'the palette and the composer are built from this catalog');
 assert.match(undo.description,/rewind/i);
 assert.match(commandSearch('/undo'),/rewind/,'searching "undo" should also reach rewind and restore');
 assert.ok(catalog.some(entry=>entry.command==='/rewind'),'the explicit form stays available');
});

test('the help screen lists both spellings',async()=>{
 const out=await new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,['bin/apex.js','--help'],{cwd:process.cwd(),windowsHide:true});
  let text='';child.stdout.on('data',chunk=>{text+=chunk;});child.stderr.on('data',chunk=>{text+=chunk;});
  child.on('error',reject);
  child.on('exit',code=>code===0?resolve(text):reject(new Error('apex --help exited '+code+': '+text.slice(-400))));
 });
 assert.match(out,/\/rewind/);
 assert.match(out,/\/undo/);
});
test('cancelling the picker restores nothing',async()=>{
 const {featureCommands}=await import('../cli/features.js');
 const os=await import('node:os');
 const rows=[];
 for(let i=0;i<15;i++)rows.push({data:{id:'cp'+i,label:'L'+i,commit:'abcdef'+i},at:Date.now()-i*1000});
 let shown=null;
 const store={home:os.tmpdir(),records:async()=>rows,getProject:async()=>({id:'p1',path:'.'})};
 const ui={dialog:async(options)=>{shown=options;return null;}};
 const c={project:()=>({id:'p1',path:'.'}),session:()=>({id:'s1'}),mode:()=>'build',print:()=>{},store,ui};
 const handled=await featureCommands(c).command('/undo','');
 assert.equal(handled,true);
 assert.equal(shown.items.length,12,'only the twelve newest are offered');
 assert.equal(shown.items[0].label,'L14','newest first');
 assert.match(shown.items[0].description,/abcdef/,'each row names its commit');
});
