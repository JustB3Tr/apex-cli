import test from 'node:test';import assert from 'node:assert/strict';
import {dashboardRows,setupRows} from '../cli/dashboard.js';

test('the checklist names what is missing and the command that fixes it',()=>{
 const rows=setupRows({model:'',settings:{},project:{}});
 assert.deepEqual(rows.map(row=>row.id),['cmd:/model']);
 assert.match(rows[0].text,/No model selected · \/model/);
});

test('a keyed provider without a key is a blocker with a fix',()=>{
 const rows=setupRows({model:'openrouter:some-model',settings:{maxTurnUSD:2},project:{},providerState:[{provider:'openrouter',saved:false,environment:false}]});
 assert.deepEqual(rows.map(row=>row.id),['cmd:/login']);
 assert.match(rows[0].text,/openrouter key/);
});

test('a key from the environment is enough',()=>{
 const rows=setupRows({model:'openrouter:some-model',settings:{maxTurnUSD:2},project:{},providerState:[{provider:'openrouter',saved:false,environment:true}]});
 assert.match(rows[0].text,/ready/);
});

test('a local model needs no key and no spending limit',()=>{
 const rows=setupRows({model:'ollama:llama3',settings:{},project:{},providerState:[]});
 assert.match(rows[0].text,/ready/);
});

test('a paid provider without a limit says so',()=>{
 const rows=setupRows({model:'openrouter:some-model',settings:{},project:{},providerState:[{provider:'openrouter',saved:true,environment:false}]});
 assert.deepEqual(rows.map(row=>row.id),['cmd:/budget']);
});

test('a ready setup says ready instead of nagging',()=>{
 const rows=setupRows({model:'openrouter:some-model',settings:{maxTurnUSD:5},project:{},providerState:[{provider:'openrouter',saved:true,environment:false}]});
 assert.match(rows[0].text,/ready/);
 assert.equal(rows[0].id,undefined,'a ready row has nothing to click');
});

test('the checklist keeps the usage rows and adds the setup rows',()=>{
 const rows=dashboardRows({messages:[],model:'',settings:{},mcps:[]});
 assert.ok(rows.some(row=>/^Usage ·/.test(row.text)));
 assert.ok(rows.some(row=>/^Setup ·/.test(row.text)));
 assert.ok(rows.some(row=>row.id==='cmd:/model'));
});

import {PassThrough} from 'node:stream';
import xterm from '@xterm/headless';
import {TerminalUI} from '../cli/terminal.js';

function fixture(cols=120,rows=40){const input=new PassThrough(),output=new PassThrough();output.columns=cols;output.rows=rows;input.setRawMode=()=>{};const terminal=new xterm.Terminal({cols,rows,allowProposedApi:true});let pending=Promise.resolve();output.on('data',data=>pending=pending.then(()=>new Promise(r=>terminal.write(data.toString(),r))));return {ui:new TerminalUI(input,output),flush:()=>pending,close(){this.ui.close();input.destroy();output.destroy();terminal.dispose();}};}

test('clicking a checklist row runs the command it names',async()=>{
 const f=fixture();
 try{
  const ran=[];
  f.ui.on('command',line=>ran.push(line));
  f.ui.dashboard=[{id:'cmd:/model',text:'Setup · No model selected · /model'},{id:'browse',text:'  + Add MCP server'}];
  const draft=f.ui.question('',{history:true});
  await f.flush();
  f.ui.inputScreenRow=1;
  f.ui.render();
  await f.flush();
  const hit=f.ui.dashboardHits.find(h=>String(h.id).startsWith('cmd:'));
  assert.ok(hit,'the setup row is a click target');
  f.ui.handleMouse(0,1,f.ui.inputScreenRow+hit.offset);
  assert.deepEqual(ran,['/model']);
  f.ui.cancelQuestion();
  await draft;
 }finally{f.close();}
});
