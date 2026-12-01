// Content-Length is only a hint. Enforce the limit while reading, before JSON
// parsing or retaining an arbitrarily large provider response in memory.
// A caller-supplied signal aborts the active read and cancels the body stream
// without waiting for a slow or stuck source to finish.
export async function boundedBody(response,{maxBytes=4*1024*1024,signal}={}) {
 signal?.throwIfAborted();
 const reader=response.body?.getReader();
 if(!reader)throw Error('Response has no JSON body');
 let size=0;const chunks=[];
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal?.addEventListener('abort',abort,{once:true});
 try{
  while(true){
   signal?.throwIfAborted();
   const {done,value}=await reader.read();
   signal?.throwIfAborted();
   if(done)break;size+=value.byteLength;if(size>maxBytes)throw Error(`Response exceeds ${maxBytes} byte JSON limit`);chunks.push(value);
  }
  return Buffer.concat(chunks,size);
 }catch(error){void reader.cancel().catch(()=>{});throw error;}
 finally{signal?.removeEventListener('abort',abort);reader.releaseLock();}
}
export async function boundedJSON(response,options={}) {
 const text=new TextDecoder('utf-8',{fatal:true}).decode(await boundedBody(response,options));
 try{return JSON.parse(text);}catch{throw new SyntaxError('Response was not valid JSON (HTTP '+response.status+')');}
}
// Best-effort bounded read for human-facing error bodies. Always cancels the
// stream so the connection is released, and never throws into caller logic.
export async function boundedText(response,{maxBytes=8192}={}) {
 const reader=response.body?.getReader();
 if(!reader)return '';
 const chunks=[];let size=0;
 try{while(size<maxBytes){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;chunks.push(value);}}catch{}
 try{await reader.cancel();}catch{}
 return new TextDecoder('utf-8',{fatal:false}).decode(Buffer.concat(chunks)).slice(0,maxBytes);
}
