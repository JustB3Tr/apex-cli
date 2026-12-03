import test from 'node:test';
import assert from 'node:assert/strict';
import {readModelResponse} from '../server/runtime/stream.js';

const enc=new TextEncoder();
function sse(chunks){
 let i=0;
 return new Response(new ReadableStream({pull(c){if(i>=chunks.length){c.close();return;}const v=chunks[i++];c.enqueue(typeof v==='string'?enc.encode(v):v);}}),{headers:{'content-type':'text/event-stream'}});
}
const provider={protocol:'openai-compatible'};
const okChunk=content=>`data: ${JSON.stringify({id:'1',model:'m',choices:[{index:0,delta:{role:'assistant',content},finish_reason:null}]})}\n\n`;
const stopChunk=`data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})}\n\n`;
const done='data: [DONE]\n\n';
const valid=[okChunk('hi'),stopChunk,done];

test('a well-formed chat stream becomes a final assistant message',async()=>{
 const result=await readModelResponse(sse(valid),{provider});
 assert.equal(result.choices[0].message.content,'hi');
 assert.equal(result.choices[0].finish_reason,'stop');
});

test('a multi-byte character split across TCP chunks is decoded, not corrupted',async()=>{
 const bytes=enc.encode(okChunk('héllo')+stopChunk+done);
 const cut=enc.encode(okChunk('h')).length+1;
 const result=await readModelResponse(sse([bytes.slice(0,cut),bytes.slice(cut)]),{provider});
 assert.equal(result.choices[0].message.content,'héllo');
});

test('malformed JSON is a typed protocol error, not an uncaught crash',async()=>{
 await assert.rejects(()=>readModelResponse(sse(['data: {not json}\n\n']),{provider}),e=>e.code==='APEX_STREAM_INVALID');
});

test('a stream that ends without a finish reason is refused',async()=>{
 await assert.rejects(()=>readModelResponse(sse([okChunk('hi')]),{provider}),e=>e.code==='APEX_STREAM_INVALID'&&/finish reason/.test(e.message));
});

test('data after [DONE] is refused instead of appended',async()=>{
 await assert.rejects(()=>readModelResponse(sse([...valid,okChunk('more')]),{provider}),e=>e.code==='APEX_STREAM_INVALID'&&/after stream completion/.test(e.message));
});

test('multiple completion choices are refused',async()=>{
 const body='data: '+JSON.stringify({choices:[{index:0,delta:{}},{index:1,delta:{}}]})+'\n\n';
 await assert.rejects(()=>readModelResponse(sse([body]),{provider}),e=>e.code==='APEX_STREAM_INVALID');
});

test('an oversized event is refused before it can grow the buffer',async()=>{
 await assert.rejects(()=>readModelResponse(sse(['data: '+'x'.repeat(300000)+'\n\n']),{provider,maxEventBytes:1024}),e=>e.code==='APEX_STREAM_INVALID'&&/byte limit/.test(e.message));
});

test('incomplete streamed tool arguments are refused, never executed',async()=>{
 const body='data: '+JSON.stringify({choices:[{index:0,delta:{tool_calls:[{index:0,id:'t',type:'function',function:{name:'f',arguments:'{"a":'}}]},finish_reason:null}]})+'\n\n';
 await assert.rejects(()=>readModelResponse(sse([body,stopChunk,done]),{provider}),e=>e.code==='APEX_STREAM_INVALID'&&/tool arguments/.test(e.message));
});

test('an aborted read surfaces as a cancellation, not a protocol error',async()=>{
 const controller=new AbortController();controller.abort(new Error('stop now'));
 await assert.rejects(()=>readModelResponse(sse(valid),{provider,signal:controller.signal}),e=>e.code==='APEX_STREAM_CANCELLED');
});
