import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createStore} from '../server/store.js';
import {createPortal} from '../server/portal.js';

const runtimeFactory=()=>({chat:async()=>({content:'ok',usage:{inputTokens:1,outputTokens:1,cost:null}}),approve:async()=>({}),cancel:async()=>({}),close:()=>{}});

async function withPortal(fn){
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-owner-'));const {store}=await createStore(home);
 const portal=await createPortal({store,home,port:0,runtimeFactory});
 try{return await fn({store,portal});}finally{await portal.close();await rm(home,{recursive:true,force:true});}
}
const signup=(portal,email,extra={})=>fetch(portal.url+'auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:'a very long password',mode:'signup',...extra})});
const session=async(portal,cookie)=>(await fetch(portal.url+'api/session',{headers:{cookie}})).json();

test('a non-owner invited user cannot touch provider keys, the model, the vault or the remote terminal',()=>withPortal(async({store,portal})=>{
 const owner=await signup(portal,'owner@example.com');const ownerCookie=owner.headers.get('set-cookie').split(';')[0];const ownerInfo=await session(portal,ownerCookie);assert.equal(ownerInfo.user.owner,true);
 const invite=await fetch(portal.url+'api/invites',{method:'POST',headers:{cookie:ownerCookie,'x-csrf':ownerInfo.csrf,'content-type':'application/json'},body:'{}'});const {code}=await invite.json();
 const friend=await signup(portal,'friend@example.com',{invite:code});const friendCookie=friend.headers.get('set-cookie').split(';')[0];const friendInfo=await session(portal,friendCookie);assert.equal(friendInfo.user.owner,false);
 const project=await store.createProject({name:'P',path:await mkdtemp(path.join(os.tmpdir(),'apex-owner-proj-'))});
 const get=route=>fetch(portal.url+route,{headers:{cookie:friendCookie}});
 const post=(route,body)=>fetch(portal.url+route,{method:'POST',headers:{cookie:friendCookie,'x-csrf':friendInfo.csrf,'content-type':'application/json'},body:JSON.stringify(body||{})});
 const del=(route,body)=>fetch(portal.url+route,{method:'DELETE',headers:{cookie:friendCookie,'x-csrf':friendInfo.csrf,'content-type':'application/json'},body:JSON.stringify(body||{})});
 assert.equal((await post('api/keys',{provider:'openrouter',key:'sk-friend-key-value'})).status,403);
 assert.equal((await del('api/keys',{provider:'openrouter'})).status,403);
 assert.equal((await post('api/models')).status,403);
 assert.equal((await get('api/vault')).status,403);
 assert.equal((await get('api/vault/files?project='+project.id)).status,403);
 assert.equal((await get('api/vault/export?project='+project.id)).status,403);
 assert.equal((await post('api/vault/import',{projectId:project.id,bundle:{bundle:'apex-vault-export',version:1,files:[]}})).status,403);
 assert.equal((await post('api/tui/open',{projectId:project.id})).status,403);
 assert.equal((await post('api/tui/stop')).status,403);
 // The owner keeps full access.
 assert.equal((await fetch(portal.url+'api/vault',{headers:{cookie:ownerCookie}})).status,200);
}));