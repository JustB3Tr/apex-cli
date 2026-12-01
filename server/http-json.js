// Content-Length is only a hint. Enforce the limit while reading, before JSON
// parsing or retaining an arbitrarily large provider response in memory.
// A caller-supplied signal aborts the active read and cancels the body stream
// without waiting for a slow or stuck source to finish.
export async function boundedJSON(response,{maxBytes=4*1024*1024,signal}={}) {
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
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
 }catch(error){void reader.cancel().catch(()=>{});throw error;}
 finally{signal?.removeEventListener('abort',abort);reader.releaseLock();}
}
