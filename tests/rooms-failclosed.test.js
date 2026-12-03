import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {createStore} from '../server/store.js';
import {roomClient,encryptEvent} from '../server/rooms.js';

async function scratch(fn){const root=await mkdtemp(path.join(os.tmpdir(),'apex-rooms-fc-'));try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}}

async function member(store,home,id){
 const entries=new Map();
 const secrets={set:async(k,v)=>entries.set(k,v),get:async k=>entries.get(k),remove:async k=>entries.delete(k)};
 await store.writeSettings({identity:{id:randomUUID(),name:id,device:id}});
 const roomId=randomUUID(),key=randomBytes(32).toString('base64');
 await store.saveRecord('rooms',{id:roomId,projectId:store.__pid,endpoint:'https://hub.example',name:'R',memberId:id,role:'member',cursor:0});
 await secrets.set(roomId,{token:'t',key});
 return {store,secrets,roomId,key,memberId:id};
}

test('a tampered room event fails closed and preserves the cursor',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'home'));
 const p=await store.createProject({name:'P',path:path.join(root,'project')});store.__pid=p.id;
 const m=await member(store,root,'alice');
 const event={id:randomUUID(),seq:1,sender:'bob',audience:[],createdAt:new Date().toISOString()};
 // Encrypt with a key the client does not hold, so authentication fails.
 const envelope=encryptEvent(randomBytes(32).toString('base64'),{...event,roomId:m.roomId},{type:'message',content:'x'});
 const client=roomClient(store,{secrets:m.secrets,fetch:async()=>Response.json({events:[{...event,envelope}],latest:1,presence:[]})});
 await assert.rejects(()=>client.pull(m.roomId),/authentication failed at sequence 1; cursor preserved/);
 assert.equal((await store.record('rooms',m.roomId)).cursor,0,'cursor advanced past a tampered event');
}));

test('an oversized presence snapshot fails closed and preserves the cursor',()=>scratch(async root=>{
 const {store}=await createStore(path.join(root,'home'));
 const p=await store.createProject({name:'P',path:path.join(root,'project')});store.__pid=p.id;
 const m=await member(store,root,'alice');
 const presence=Array.from({length:65},()=>({ephemeral:true,sender:randomUUID(),expiresAt:new Date(Date.now()+60000).toISOString(),envelope:{}}));
 const client=roomClient(store,{secrets:m.secrets,fetch:async()=>Response.json({events:[],latest:0,presence})});
 await assert.rejects(()=>client.pull(m.roomId),/Presence snapshot exceeds member limit; cursor preserved/);
 assert.equal((await store.record('rooms',m.roomId)).cursor,0);
}));