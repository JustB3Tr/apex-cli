import {validateBaseURL} from './providers.js';
import {document} from '../document.js';
import {roomSecrets} from '../room-secrets.js';
import {scrub} from '../safe-content.js';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
const RESOURCE_OUTPUT_LIMIT=256*1024;
const SECRET_FLAG=/^--(?:api[-_]?key|(?:access[-_]?|auth[-_]?)?token|secret|password)(?==|$)/i;

// The approval card is read by a person and kept in the transcript, so the
// command line is shown with credential values removed.
export function approvalView(config){
 const args=Array.isArray(config.args)?config.args.map(String):[];
 const visible=args.map((value,index)=>{
  const previous=args[index-1];
  if(previous&&SECRET_FLAG.test(previous)&&!previous.includes('='))return '[REDACTED]';
  if(SECRET_FLAG.test(value)&&value.includes('='))return value.slice(0,value.indexOf('=')+1)+'[REDACTED]';
  return scrub(value);
 });
 const view={...config,args:visible};
 for(const key of ['name','command','cwd','url'])if(typeof view[key]==='string')view[key]=scrub(view[key]);
 view.redacted=visible.some((value,index)=>value!==args[index])||['name','command','cwd','url'].some(key=>view[key]!==config[key]);
 return view;
}

export function resourceURI(value){
 const uri=typeof value==='string'?value.trim():'';
 if(!uri)throw Error('Enter a resource URI from /mcp resources');
 if(/[\s\u0000-\u001f\u007f]/.test(uri))throw Error('Resource URI contains whitespace or control characters. Copy it from /mcp resources');
 return uri;
}

function advertisedTools(result){
 const tools=result.tools||[],seen=new Set();
 for(const {name} of tools){
  if(seen.has(name))throw Error('Duplicate advertised tool name '+name);
  seen.add(name);
 }
 return tools;
}

export function createMcpManager(home) {
 const file=path.join(home,'mcp.json'),clients=new Map(),secretValues=new Set();
 const clean=value=>JSON.parse(JSON.stringify(value,(_key,v)=>{if(typeof v!=='string')return v;let text=scrub(v);for(const secret of secretValues)text=text.split(secret).join('[REDACTED]');return text;}));
 const doc=document(file,[],value=>{if(!Array.isArray(value))throw Error('Invalid MCP configuration');return value;}),secrets=roomSecrets(home);
 const safeCall=async fn=>{try{return clean(await fn());}catch(e){throw Error(clean(String(e.message||e.name)).slice(0,1000));}};
 const configs=()=>doc.read();
 const save=transform=>doc.mutate(rows=>{const next=transform(rows);rows.splice(0,rows.length,...next);return rows;});
 return {
  async list(){return (await configs()).map(c=>({...c,connected:clients.has(c.id)}));},
  async add(config){
   const type=config.type||config.transport||'stdio';if(!['stdio','http'].includes(type))throw Error('MCP type must be stdio or http');
   if(config.env||config.headers||config.apiKey||config.token)throw Error('Use environment variable names, never secret values in MCP configuration');
   const c={id:randomUUID(),name:String(config.name||'MCP server').slice(0,100),type,enabled:config.enabled!==false};if(config.projectId)c.projectId=String(config.projectId);if(config.cwd)c.cwd=path.resolve(config.cwd);if(config.source)c.source=JSON.parse(scrub(JSON.stringify(config.source)));if(config.ownerPlugin)c.ownerPlugin=String(config.ownerPlugin);
   if(type==='stdio'){if(typeof config.command!=='string'||!config.command.trim())throw Error('MCP command required');c.command=config.command;c.args=Array.isArray(config.args)?config.args.map(String):[];c.envNames=Array.isArray(config.envNames)?config.envNames.filter(x=>/^[A-Z_][A-Z0-9_]*$/.test(x)):[];if(c.args.some(x=>/(sk-[a-z0-9]|bearer\s|api[_-]?key=|token=)/i.test(x)))throw Error('Secrets are not allowed in process arguments');}
   else {validateBaseURL(config.url);const url=new URL(config.url);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('Use an HTTP MCP URL without embedded credentials/query');c.url=url.href;if(config.authEnv){if(!/^[A-Z_][A-Z0-9_]*$/.test(config.authEnv))throw Error('Invalid authEnv');c.authEnv=config.authEnv;}}
   await save(rows=>[...rows,c]);return c;
  },
  async setEnabled(id,enabled){if(!enabled){await clients.get(id)?.client.close();clients.delete(id);}await save(rows=>rows.map(c=>c.id===id?{...c,enabled:enabled===true}:c));return {id,enabled:enabled===true};},
  async setAuth(id,values){const c=(await configs()).find(c=>c.id===id);if(!c)throw Error('Unknown MCP server');const names=[...(c.envNames||[]),...(c.authEnv?[c.authEnv]:[])];if(Object.entries(values).some(([k,v])=>!names.includes(k)||typeof v!=='string'||v.length>8192))throw Error('Use declared environment names only');await secrets.set('mcp:'+id,{...(await secrets.get('mcp:'+id)||{}),...values});await clients.get(id)?.client.close();clients.delete(id);await save(rows=>rows.map(row=>row.id===id?{...row,authRevision:randomUUID()}:row));return {id,savedNames:Object.keys(values)};},
  async remove(id){const exists=(await configs()).some(c=>c.id===id);if(!exists)throw Error('Unknown MCP server');await clients.get(id)?.client.close();clients.delete(id);await save(rows=>rows.filter(c=>c.id!==id));return {removed:id};},
  async connect(id){
   if(clients.has(id))return clients.get(id);
   const c=(await configs()).find(c=>c.id===id);if(!c)throw Error('Unknown MCP server');if(c.enabled===false)throw Error('MCP server is disabled');const stored=await secrets.get('mcp:'+id)||{};for(const key of [...(c.envNames||[]),...(c.authEnv?[c.authEnv]:[])]){const value=process.env[key]||stored[key];if(value?.length>=6&&(/KEY|TOKEN|SECRET|PASSWORD/i.test(key)||key===c.authEnv))secretValues.add(value);}
   const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
   const client=new Client({name:'apex-agent-cli',version:'0.6.0'},{capabilities:{}});let transport;
   if(c.type==='stdio'){
    const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
    const env={NODE_TLS_REJECT_UNAUTHORIZED:'1'};for(const n of ['PATH','Path','SystemRoot','TEMP','TMP',...c.envNames])if(process.env[n]||stored[n])env[n]=process.env[n]||stored[n];
    transport=new StdioClientTransport({command:c.command,args:c.args,env,cwd:c.cwd,stderr:'pipe'});
   }else{
    const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const headers={};if(c.authEnv){const key=process.env[c.authEnv]||stored[c.authEnv];if(!key)throw Error('Configure '+c.authEnv+' with /mcp auth '+id);headers.Authorization='Bearer '+key;}
    transport=new StreamableHTTPClientTransport(new URL(c.url),{requestInit:{headers}});
   }
   // A crashed server stayed cached as connected: its tools were advertised every turn
   // and connect() handed back the dead client. Evict on close and respawn on demand.
   client.onclose=()=>{if(clients.get(id)?.client===client)clients.delete(id);};
   try{await client.connect(transport);transport.stderr?.on('data',()=>{});
    const tools=clean(advertisedTools(await client.listTools()));
    if(!client.transport)throw Error('MCP server closed during connection');
    const identityHash=createHash('sha256').update(JSON.stringify({config:c,credentialBindings:[...(c.envNames||[]),...(c.authEnv?[c.authEnv]:[])].map(n=>[n,createHash('sha256').update(process.env[n]||stored[n]||'').digest('hex')])})).digest('hex');const item={client,config:c,identityHash,tools};clients.set(id,item);return item;}
   catch(e){await client.close().catch(()=>{});throw Error('MCP connection failed: '+clean(String(e.message||e.name)).slice(0,400));}
  },
  tools(projectId){return [...clients.values()].filter(item=>!projectId||!item.config.projectId||item.config.projectId===projectId).flatMap(item=>item.tools.map(t=>({...t,serverId:item.config.id,serverName:item.config.name,identityHash:item.identityHash})));},
  async refreshTools(id){const item=clients.get(id);if(!item)throw Error('Connect MCP first');item.tools=await safeCall(async()=>advertisedTools(await item.client.listTools(undefined,{timeout:5000})));return item.tools;},
  async call(id,name,args){const item=clients.get(id);if(!item)throw Error('Connect MCP server first');return safeCall(()=>item.client.callTool({name,arguments:args},undefined,{timeout:30000}));},
  async resources(id){const item=clients.get(id);if(!item)throw Error('Connect MCP first');return safeCall(()=>item.client.listResources());},
  async readResource(id,uri){
   const target=resourceURI(uri),item=clients.get(id);
   if(!item)throw Error('Connect MCP first');
   const result=await safeCall(()=>item.client.readResource({uri:target},{timeout:30000}));
   const json=JSON.stringify(result),bytes=Buffer.byteLength(json);
   if(bytes<=RESOURCE_OUTPUT_LIMIT)return result;
   return {truncated:true,bytes,preview:json.slice(0,2048)};
  },
  async prompts(id){const item=clients.get(id);if(!item)throw Error('Connect MCP first');return safeCall(()=>item.client.listPrompts());},
  async getPrompt(id,name,args={}){const item=clients.get(id);if(!item)throw Error('Connect MCP first');return safeCall(()=>item.client.getPrompt({name,arguments:args}));},
  async sync(){const rows=await configs();for(const [id,item] of clients)if(!rows.some(c=>c.id===id&&c.enabled!==false&&JSON.stringify(c)===JSON.stringify(item.config))){await item.client.close();clients.delete(id);}},
  async close(){await Promise.allSettled([...clients.values()].map(x=>x.client.close()));clients.clear();}
 };
}
