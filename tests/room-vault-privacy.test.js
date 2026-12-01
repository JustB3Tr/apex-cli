import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHub} from '../server/hub.js';
import {createStore} from '../server/store.js';
import {encryptEvent,roomClient} from '../server/rooms.js';
import {localVault} from '../server/vault.js';

async function fixture(fn,names=['Alice','Bob','Carol']){
 const root=await mkdtemp(path.join(os.tmpdir(),'apex-room-vault-'));let hub;
 try{
  hub=await createHub({home:path.join(root,'hub'),bootstrapToken:'fixture-owner'});
  const people=[];
  for(const name of names){
   const {store}=await createStore(path.join(root,name,'state'));
   const project=await store.createProject({name,path:path.join(root,name,'project')});
   const entries=new Map(),secrets={get:async id=>entries.get(id),set:async(id,value)=>entries.set(id,value),remove:async id=>entries.delete(id)};
   await store.writeSettings({identity:{name}});
   people.push({store,project,secrets,client:roomClient(store,{secrets})});
  }
  const [owner]=people,room=await owner.client.create(owner.project.id,hub.endpoint,hub.bootstrapToken,'Privacy fixture');
  for(const person of people.slice(1))await person.client.join(person.project.id,await owner.client.invite(room.id));
  for(const person of people){
   person.memberId=(await person.client.membership(room.id)).memberId;
   person.vaultPath=(await person.store.getProject(person.project.id)).vaultPath;
   assert.ok(person.vaultPath);
  }
  await fn({root,hub,room,people});
 }finally{await hub?.close();await rm(root,{recursive:true,force:true});}
}

async function markdown(root,relative=''){
 const files=[];
 for(const entry of await readdir(path.join(root,relative),{withFileTypes:true})){
  const name=path.posix.join(relative,entry.name);
  if(entry.isDirectory())files.push(...await markdown(root,name));
  else if(entry.isFile()&&name.endsWith('.md'))files.push({file:name,text:await readFile(path.join(root,name),'utf8')});
 }
 return files;
}

function storedEvent(person,roomId,event,value){
 return {id:'room:'+roomId+':'+event.id,projectId:person.project.id,type:'room_event',roomId,seq:event.seq,sender:event.sender,...(Object.hasOwn(event,'audience')?{audience:event.audience}:{}),data:value,createdAt:event.createdAt,untrusted:true};
}

async function assertStored(person,roomId,events,values){
 const rows=await person.store.records('events',{roomId,type:'room_event'});
 for(const row of rows)assert.ok(row.updatedAt);
 assert.deepEqual(rows.map(({updatedAt,...row})=>row),events.map(event=>storedEvent(person,roomId,event,values.get(event.id))));
 return rows;
}

test('only broadcasts enter shared vaults while encrypted directed events remain deliverable and durable',()=>fixture(async({root,room,people})=>{
 const [alice,bob,carol]=people;
 const messages=[
  {value:{type:'message',role:'user',content:'broadcastprimaryuniquemarker'}},
  {value:{type:'message',role:'agent',content:'broadcastsecondaryuniquemarker'},audience:[]},
  {value:{type:'message',role:'agent',content:'directedbobuniquesecret'},audience:[bob.memberId]},
  // Listing every current member is still audience-restricted, including for future members.
  {value:{type:'message',role:'assistant',content:'directedallcurrentuniquesecret'},audience:[alice.memberId,bob.memberId,carol.memberId]},
  {value:{type:'topic_update',content:'nonmessageuniquemarker'},audience:[]},
  {value:{type:'message',role:'user',content:'directedowneruniquesecret'},audience:[alice.memberId]}
 ];
 const values=new Map();
 for(const message of messages){
  message.id=randomUUID();values.set(message.id,message.value);
  const options={id:message.id,...(Object.hasOwn(message,'audience')?{audience:message.audience}:{})};
  const receipt=await alice.client.post(room.id,message.value,options);
  assert.equal(receipt.id,message.id);
 }
 const hubFile=path.join(root,'hub','hub.json'),before=await readFile(hubFile),hubRoom=JSON.parse(before).rooms.find(row=>row.id===room.id);
 assert.equal(hubRoom.events.length,messages.length);
 assert.deepEqual(hubRoom.events.map(event=>event.audience),messages.map(message=>message.audience||[]));
 for(const message of messages)assert.ok(!before.toString().includes(message.value.content));

 for(const person of people){
  const visible=hubRoom.events.filter(event=>event.audience.length===0||event.audience.includes(person.memberId)||event.sender===person.memberId);
  const delivered=await person.client.pull(room.id);
  assert.deepEqual(delivered,visible.map(event=>({...event,data:values.get(event.id)})));
  const rows=await assertStored(person,room.id,visible,values);
  assert.equal((await person.store.record('rooms',room.id)).cursor,hubRoom.sequence);
  assert.deepEqual(await person.client.pull(room.id),[]);
  assert.deepEqual(await person.store.records('events',{roomId:room.id,type:'room_event'}),rows);

  const notes=await markdown(person.vaultPath),shared=notes.filter(note=>note.file.startsWith('Shared/'));
  assert.equal(shared.length,2);
  const chat=notes.filter(note=>note.file.startsWith('Chats/'));
  assert.equal(chat.length,1);
  for(const message of messages.slice(0,2)){
   const matching=shared.filter(note=>note.text.includes(message.value.content));
   assert.equal(matching.length,1);
   assert.match(matching[0].text,/^visibility: shared$/m);
   assert.ok(matching[0].text.includes('apex_id: '+JSON.stringify(message.id)));
   assert.ok(chat[0].text.includes('[['+matching[0].file.replace(/\.md$/,'')+']]'));
   assert.ok((await localVault(person.vaultPath).search(message.value.content,{visibility:'shared'})).some(note=>note.text.includes(message.value.content)));
  }
  for(const message of messages.slice(2)){
   assert.ok(notes.every(note=>!note.text.includes(message.value.content)));
   assert.deepEqual(await localVault(person.vaultPath).search(message.value.content,{visibility:'shared'}),[]);
  }
 }
 assert.deepEqual(await readFile(hubFile),before);
}));

test('replaying a directed event preserves an existing human-edited legacy vault file',()=>fixture(async({root,room,people})=>{
 const [alice,bob]=people,id=randomUUID(),value={type:'message',role:'agent',content:'legacydirectedsecretmarker'};
 await alice.client.post(room.id,value,{id,audience:[bob.memberId]});
 const event=JSON.parse(await readFile(path.join(root,'hub','hub.json'),'utf8')).rooms.find(row=>row.id===room.id).events[0];
 const vault=localVault(bob.vaultPath);
 // Reproduce a file made by the old projection, then add a human edit.
 const legacy=await vault.message({id,roomId:room.id,role:value.role,content:value.content,author:event.sender,createdAt:event.createdAt,audience:[]});
 const filename=path.join(bob.vaultPath,legacy.file),edited=(await readFile(filename,'utf8'))+'\nHuman annotation must be preserved.\n';
 await writeFile(filename,edited);
 const manifest=await readFile(path.join(bob.vaultPath,'.apex-vault.json'));
 const files=await markdown(bob.vaultPath);

 const delivered=await bob.client.pull(room.id);
 assert.deepEqual(delivered,[{...event,data:value}]);
 await assertStored(bob,room.id,[event],new Map([[id,value]]));
 assert.equal(await readFile(filename,'utf8'),edited);
 assert.deepEqual(await markdown(bob.vaultPath),files);
 assert.deepEqual(await readFile(path.join(bob.vaultPath,'.apex-vault.json')),manifest);
}));

test('missing or malformed authenticated audience metadata fails closed for vault projection',()=>fixture(async({hub,room,people})=>{
 const [alice]=people,membership=await alice.client.membership(room.id);
 const examples=[
  {content:'missingaudienceuniquesecret'},
  {audience:null,content:'nullaudienceuniquesecret'},
  {audience:'',content:'stringaudienceuniquesecret'},
  {audience:{length:0},content:'objectaudienceuniquesecret'},
  {audience:[],content:'explicitbroadcastuniquemarker'}
 ];
 const values=new Map(),events=examples.map((example,index)=>{
  const event={id:randomUUID(),seq:index+1,sender:alice.memberId,createdAt:'2026-01-02T03:04:05.000Z',...(Object.hasOwn(example,'audience')?{audience:example.audience}:{})};
  const value={type:'message',content:example.content};values.set(event.id,value);
  return {...event,envelope:encryptEvent(membership.key,{...event,roomId:room.id},value)};
 });
 const client=roomClient(alice.store,{secrets:alice.secrets,fetch:async(url,options)=>{
  assert.equal(url,hub.endpoint+'/rooms/'+room.id+'/events?after=0');
  assert.equal(options.headers.Authorization,'Bearer '+membership.token);
  return Response.json({events,latest:events.length,presence:[]});
 }});
 const delivered=await client.pull(room.id);
 assert.deepEqual(delivered,events.map(event=>({...event,data:values.get(event.id)})));
 await assertStored(alice,room.id,events,values);
 assert.equal((await alice.store.record('rooms',room.id)).cursor,events.length);
 const notes=await markdown(alice.vaultPath);
 assert.equal(notes.filter(note=>note.file.startsWith('Shared/')).length,1);
 assert.ok(notes.some(note=>note.text.includes(examples.at(-1).content)));
 for(const example of examples.slice(0,-1)){
  assert.ok(notes.every(note=>!note.text.includes(example.content)));
  assert.deepEqual(await localVault(alice.vaultPath).search(example.content,{visibility:'shared'}),[]);
 }
},['Alice']));

test('changing a directed audience to broadcast invalidates authentication before storage or projection',()=>fixture(async({room,people})=>{
 const [alice]=people,membership=await alice.client.membership(room.id),id=randomUUID();
 const directed={roomId:room.id,id,sender:alice.memberId,audience:[alice.memberId]};
 const event={id,seq:1,sender:alice.memberId,audience:[],createdAt:'2026-01-02T03:04:05.000Z',envelope:encryptEvent(membership.key,directed,{type:'message',content:'tampereduniquesecret'})};
 const client=roomClient(alice.store,{secrets:alice.secrets,fetch:async()=>Response.json({events:[event],latest:1,presence:[]})});
 await assert.rejects(()=>client.pull(room.id),/Room event authentication failed at sequence 1; cursor preserved/);
 assert.equal((await alice.store.record('rooms',room.id)).cursor,0);
 assert.deepEqual(await alice.store.records('events',{roomId:room.id,type:'room_event'}),[]);
 assert.deepEqual((await markdown(alice.vaultPath)).filter(note=>note.file.startsWith('Shared/')),[]);
},['Alice']));
