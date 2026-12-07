const readline=require('node:readline');
const mode=process.argv[2]||'duplicate';
const rl=readline.createInterface({input:process.stdin});
const send=message=>process.stdout.write(JSON.stringify(message)+'\n');
const tools=mode==='duplicate'?[{name:'dup',inputSchema:{type:'object'}},{name:'dup',inputSchema:{type:'object'}}]:[{name:'alive',inputSchema:{type:'object'}}];
rl.on('line',line=>{
 let message;try{message=JSON.parse(line);}catch{return;}
 if(message.method==='initialize')send({jsonrpc:'2.0',id:message.id,result:{protocolVersion:'2024-11-05',capabilities:{tools:{},resources:{}},serverInfo:{name:'fixture-'+mode,version:'1.0.0'}}});
 else if(message.method==='tools/list'){
  send({jsonrpc:'2.0',id:message.id,result:{tools}});
 }
 else if(message.method==='tools/call'&&mode==='crash')process.exit(3);
 else if(message.method==='resources/read'){
  const {uri}=message.params;
  const text=uri.endsWith('/large')?'Résumé\n'+'é'.repeat(150000):'Fixture resource';
  send({jsonrpc:'2.0',id:message.id,result:{contents:[{uri,text}]}});
 }
 else if(message.method==='ping')send({jsonrpc:'2.0',id:message.id,result:{}});
 else if(message.id!==undefined)send({jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Method not found'}});
});
