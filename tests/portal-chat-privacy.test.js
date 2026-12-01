import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createStore} from '../server/store.js';
import {createPortal} from '../server/portal.js';

const runtimeFactory=()=>({chat:async()=>({content:'ok',usage:{inputTokens:1,outputTokens:1,cost:null}}),approve:async()=>({}),cancel:async()=>({}),close:()=>{}});

async function withPortal(fn){
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-chat-privacy-'));
 const {store}=await createStore(home);
 const portal=await createPortal({store,home,port:0,runtimeFactory});
 try{return await fn({home,store,portal});}finally{await portal.close();await rm(home,{recursive:true,force:true});}
}
const signup=(portal,email,extra={})=>fetch(portal.url+'auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:'a very long password',mode:'signup',...extra})});
const session=async(portal,cookie)=>(await fetch(portal.url+'api/session',{headers:{cookie}})).json();

test('each portal account sees only its own chats',()=>withPortal(async({store,portal})=>{
 const owner=await signup(portal,'owner@example.com');
 const ownerCookie=owner.headers.get('set-cookie').split(';')[0];
 const ownerInfo=await session(portal,ownerCookie);
 assert.equal(ownerInfo.user.owner,true);
 const invite=await fetch(portal.url+'api/invites',{method:'POST',headers:{cookie:ownerCookie,'x-csrf':ownerInfo.csrf,'content-type':'application/json'},body:'{}'});
 const {code}=await invite.json();
 const friend=await signup(portal,'friend@example.com',{invite:code});
 const friendCookie=friend.headers.get('set-cookie').split(';')[0];
 const friendInfo=await session(portal,friendCookie);
 assert.equal(friendInfo.user.owner,false);

 await store.createProject({name:'P',path:await mkdtemp(path.join(os.tmpdir(),'apex-chat-project-'))});

 const ownerPost=(route,body)=>fetch(portal.url+route,{method:'POST',headers:{cookie:ownerCookie,'x-csrf':ownerInfo.csrf,'content-type':'application/json'},body:JSON.stringify(body||{})});
 const friendPost=(route,body)=>fetch(portal.url+route,{method:'POST',headers:{cookie:friendCookie,'x-csrf':friendInfo.csrf,'content-type':'application/json'},body:JSON.stringify(body||{})});
 const friendGet=route=>fetch(portal.url+route,{headers:{cookie:friendCookie}});
 const ownerGet=route=>fetch(portal.url+route,{headers:{cookie:ownerCookie}});

 // The owner starts a chat in the portal.
 const created=await ownerPost('api/chats',{title:'Owner chat'});
 assert.equal(created.status,201);
 const {id:ownerChat}=await created.json();

 // A guest cannot list, read, post into or export somebody else's chat.
 const list=await (await friendGet('api/chats?empty=1')).json();
 assert.ok(!list.chats.some(chat=>chat.id===ownerChat),'the guest does not see the owner chat');
 assert.equal((await friendGet('api/chats/'+ownerChat)).status,404);
 assert.equal((await friendGet('api/chats/'+ownerChat+'/export')).status,404);
 assert.equal((await friendPost('api/chats/'+ownerChat+'/message',{message:'hello'})).status,404);
 assert.equal((await friendPost('api/chats/'+ownerChat+'/share')).status,404);

 // A guest starts their own chat and sees only that one.
 const guestChat=await (await friendPost('api/chats',{title:'Guest chat'})).json();
 const guestList=await (await friendGet('api/chats?empty=1')).json();
 assert.deepEqual(guestList.chats.map(chat=>chat.id),[guestChat.id]);
 assert.equal((await friendGet('api/chats/'+guestChat.id)).status,200);

 // The owner keeps sight of everything on their own portal.
 const ownerList=await (await ownerGet('api/chats?empty=1')).json();
 const ids=ownerList.chats.map(chat=>chat.id);
 assert.ok(ids.includes(ownerChat));
 assert.ok(ids.includes(guestChat.id),'the owner can see a guest chat the guest started');
}));

test('a chat made in the terminal belongs to the portal owner',()=>withPortal(async({store,portal})=>{
 const project=await store.createProject({name:'P',path:await mkdtemp(path.join(os.tmpdir(),'apex-chat-local-'))});
 const localSession=await store.createSession({projectId:project.id,title:'Terminal chat'});
 await store.appendMessage(localSession.id,{role:'user',content:'local work'});
 const owner=await signup(portal,'owner@example.com');
 const ownerCookie=owner.headers.get('set-cookie').split(';')[0];
 const ownerInfo=await session(portal,ownerCookie);
 const invite=await fetch(portal.url+'api/invites',{method:'POST',headers:{cookie:ownerCookie,'x-csrf':ownerInfo.csrf,'content-type':'application/json'},body:'{}'});
 const {code}=await invite.json();
 const friend=await signup(portal,'friend@example.com',{invite:code});
 const friendCookie=friend.headers.get('set-cookie').split(';')[0];

 const list=await (await fetch(portal.url+'api/chats',{headers:{cookie:friendCookie}})).json();
 assert.ok(!list.chats.some(chat=>chat.id===localSession.id),'a terminal chat is not readable by a guest');
 assert.equal((await fetch(portal.url+'api/chats/'+localSession.id,{headers:{cookie:friendCookie}})).status,404);

 const ownerList=await (await fetch(portal.url+'api/chats',{headers:{cookie:ownerCookie}})).json();
 assert.ok(ownerList.chats.some(chat=>chat.id===localSession.id),'the owner still sees their terminal chats');
}));
