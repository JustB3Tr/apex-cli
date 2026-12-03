import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {scrub,detectSecrets,privatePath,digest} from '../server/safe-content.js';
import {fileRead,fileReadSnapshot,fileReadRange} from '../server/runtime/files.js';

const scratch=fn=>mkdtemp(path.join(os.tmpdir(),'apex-hygiene-')).then(async root=>{try{return await fn(root);}finally{await rm(root,{recursive:true,force:true});}});

test('scrub removes whole PEM private-key blocks for every key type',()=>{
 const blocks={
  rsa:['-----BEGIN RSA PRIVATE KEY-----','MIIEowIBAAKCAQEAprivatebody','-----END RSA PRIVATE KEY-----'],
  ec:['-----BEGIN EC PRIVATE KEY-----','MHcCAQEEprivatebody','-----END EC PRIVATE KEY-----'],
  pkcs8:['-----BEGIN PRIVATE KEY-----','MIIEvQIBADANprivatebody','-----END PRIVATE KEY-----'],
  openssh:['-----BEGIN OPENSSH PRIVATE KEY-----','b3BlbnNzaC1rZXktdjEprivatebody','-----END OPENSSH PRIVATE KEY-----']
 };
 for(const [kind,parts] of Object.entries(blocks)){
  const pem=parts.join('\n'),out=scrub('before\n'+pem+'\nafter');
  assert.equal(out,'before\n[REDACTED]\nafter',kind+' private-key block was not fully removed');
  assert.ok(!out.includes('privatebody'),kind+' key body leaked');
 }
});

test('scrub leaves public certificates and public keys readable',()=>{
 const cert='-----BEGIN CERTIFICATE-----\nMIIBpubliccertbody\n-----END CERTIFICATE-----';
 const pub='-----BEGIN PUBLIC KEY-----\nMIIBpublickeybody\n-----END PUBLIC KEY-----';
 assert.equal(scrub(cert),cert);
 assert.equal(scrub(pub),pub);
});

test('scrub removes HTTP Basic credentials in URLs but leaves ports and token-only URLs alone',()=>{
 assert.equal(scrub('clone https://alice:s3cretPass@example.com/repo'),'clone https://[REDACTED]@example.com/repo');
 assert.equal(scrub('http://user:p@ss@host/path'),'http://[REDACTED]@host/path');
 assert.equal(scrub('https://example.com:8443/path'),'https://example.com:8443/path');
 assert.equal(scrub('https://token@example.com/path'),'https://token@example.com/path');
});

test('scrub removes a labeled AWS secret access key but not a commit SHA',()=>{
 const secret='wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
 const out=scrub('AWS_SECRET_ACCESS_KEY='+secret);
 assert.ok(!out.includes(secret),'AWS secret survived');
 assert.match(out,/\[REDACTED\]/);
 const sha='9f2c1d7a4b6e8f0a1b2c3d4e5f60718293a4b5c6';
 assert.equal(scrub('commit '+sha),'commit '+sha);
});

test('scrub is idempotent and leaves ordinary prose untouched',()=>{
 const inputs=[
  'plain words stay plain',
  'the token budget is reviewed before a release',
  'AWS_SECRET_ACCESS_KEY='+'a'.repeat(40),
  'https://u:p@h/x',
  '-----BEGIN PRIVATE KEY-----\nAA\n-----END PRIVATE KEY-----'
 ];
 for(const input of inputs){const once=scrub(input);assert.equal(scrub(once),once,'not idempotent for '+JSON.stringify(input.slice(0,24)));}
 assert.equal(scrub('plain words stay plain'),'plain words stay plain');
});

test('detectSecrets names URL credentials without changing scrub behavior',()=>{
 assert.ok(detectSecrets('https://u:p@host/path').some(f=>f.kind==='url-credentials'));
});

test('privatePath treats key material as private but public certs and source stay readable',()=>{
 for(const file of ['keys/server.pem','certs/private.key','store.p12','bundle.pfx','app.jks','app.keystore','id.ppk','db.kdbx','deploy/server.pem.bak','.pem']){
  assert.equal(privatePath(file),true,file+' should be private');
 }
 for(const file of ['certs/server.crt','certs/chain.crt','src/app.js','keys/readme.md','docs/key-rotation.md']){
  assert.equal(privatePath(file),false,file+' should stay readable');
 }
});

test('model file reads refuse a private key file and still read normal text',()=>scratch(async root=>{
 await writeFile(path.join(root,'server.pem'),'-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANprivatebody\n-----END PRIVATE KEY-----');
 await assert.rejects(()=>fileRead(root,'server.pem'),/Sensitive files/i);
 await writeFile(path.join(root,'notes.md'),'hello world');
 assert.equal(await fileRead(root,'notes.md'),'hello world');
}));

test('model file reads scrub planted secrets while sourceSHA256 stays the raw-file hash',()=>scratch(async root=>{
 const raw='AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nplain line';
 const rawBuffer=Buffer.from(raw);
 await writeFile(path.join(root,'leak.txt'),rawBuffer);
 const direct=await fileRead(root,'leak.txt');
 assert.ok(direct.includes('[REDACTED]'),'fileRead did not redact');
 assert.ok(!direct.includes('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'),'fileRead leaked the secret');
 const snapshot=await fileReadSnapshot(root,'leak.txt');
 assert.ok(snapshot.content.includes('[REDACTED]'),'snapshot did not redact');
 assert.ok(!snapshot.content.includes('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'),'snapshot leaked the secret');
 assert.equal(snapshot.sourceSHA256,digest(rawBuffer),'snapshot hash must describe raw bytes');
 assert.equal(snapshot.bytes,rawBuffer.length,'snapshot bytes must describe raw bytes');
 const ranged=await fileReadRange(root,'leak.txt',{startLine:1,endLine:1});
 assert.ok(ranged.content.includes('[REDACTED]'),'range did not redact');
 assert.ok(!ranged.content.includes('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'),'range leaked the secret');
 assert.equal(ranged.sourceSHA256,digest(rawBuffer),'range hash must describe raw bytes');
 await writeFile(path.join(root,'notes.md'),'hello world');
 assert.equal(await fileRead(root,'notes.md'),'hello world');
}));

test('privatePath covers credential dotfiles and secret manifests without over-blocking',()=>{
 for(const name of ['.netrc','_netrc','.npmrc','.pypirc','.git-credentials','.dockercfg','.htpasswd','secrets.json','secrets.yml','secrets.yaml','config/secrets.yaml']){
  assert.equal(privatePath(name),true,name+' should be private');
 }
 for(const name of ['src/secrets.js','mysecrets.json','npmrc','netrc','docs/secrets.md','src/app.js','package.json']){
  assert.equal(privatePath(name),false,name+' should stay readable');
 }
});
