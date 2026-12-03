import test from 'node:test';
import assert from 'node:assert/strict';
import {scrub,detectSecrets} from '../server/safe-content.js';

const AWS='wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

test('scrub removes an AWS secret access key written as JSON, quoted, or with an env prefix',()=>{
 for(const input of [
  '{"aws_secret_access_key": "'+AWS+'"}',
  "{'AWS_SECRET_ACCESS_KEY': '"+AWS+"'}",
  'MY_AWS_SECRET_ACCESS_KEY='+AWS,
  'AwsSecretAccessKey="'+AWS+'"'
 ]){
  const out=scrub(input);
  assert.ok(!out.includes(AWS),'AWS secret survived in '+JSON.stringify(input));
  assert.match(out,/\[REDACTED\]/);
 }
});

test('scrub removes AWS session and security tokens',()=>{
 for(const label of ['AWS_SESSION_TOKEN','AWS_SECURITY_TOKEN','MY_AWS_SESSION_TOKEN']){
  const out=scrub(label+'=FwoGZXIvYXdzEBYaDHJPexamplesessiontokenvalue1234567890');
  assert.ok(!out.includes('FwoGZXIv'),label+' survived');
  assert.equal(out,label+'=[REDACTED]');
 }
});

test('scrub redacts credentials in database, queue, ftp and ssh URLs, not just http',()=>{
 const cases=[
  ['postgres://alice:s3cretPass@db.example.com:5432/app','postgres://[REDACTED]@db.example.com:5432/app'],
  ['redis://alice:s3cretPass@cache.example.com:6379','redis://[REDACTED]@cache.example.com:6379'],
  ['amqp://alice:s3cretPass@mq.example.com','amqp://[REDACTED]@mq.example.com'],
  ['ftp://alice:s3cretPass@example.com/repo','ftp://[REDACTED]@example.com/repo'],
  ['ssh://git:s3cretPass@example.com/repo','ssh://[REDACTED]@example.com/repo'],
  ['mongodb+srv://u:p@cluster.example.net/app','mongodb+srv://[REDACTED]@cluster.example.net/app']
 ];
 for(const [input,expected] of cases)assert.equal(scrub(input),expected);
});

test('scrub removes armored private keys with non-canonical whitespace and PGP/x9.42 labels',()=>{
 const blocks=[
  '-----BEGIN  PRIVATE KEY-----\nMIIEvQbody\n-----END  PRIVATE KEY-----',
  '-----BEGIN\tPRIVATE KEY-----\nMIIEvQbody\n-----END\tPRIVATE KEY-----',
  '-----BEGIN PRIVATE  KEY-----\nMIIEvQbody\n-----END PRIVATE  KEY-----',
  '-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBFbody\n-----END PGP PRIVATE KEY BLOCK-----',
  '-----BEGIN X9.42 DH PRIVATE KEY-----\nMIIDbody\n-----END X9.42 DH PRIVATE KEY-----'
 ];
 for(const block of blocks){
  const out=scrub('before\n'+block+'\nafter');
  assert.equal(out,'before\n[REDACTED]\nafter','not fully removed: '+JSON.stringify(block.slice(0,40)));
 }
});

test('the widened rules still leave token-only URLs, ports, hashes and public keys alone',()=>{
 const keep=[
  'https://token@example.com/path',
  'https://example.com:8443/path',
  'commit 9f2c1d7a4b6e8f0a1b2c3d4e5f60718293a4b5c6',
  '-----BEGIN CERTIFICATE-----\nMIIBpubliccertbody\n-----END CERTIFICATE-----',
  '-----BEGIN PUBLIC KEY-----\nMIIBpublickeybody\n-----END PUBLIC KEY-----'
 ];
 for(const input of keep)assert.equal(scrub(input),input);
});

test('detectSecrets names the widened shapes and scrub stays idempotent on them',()=>{
 assert.ok(detectSecrets('{"aws_secret_access_key": "'+AWS+'"}').some(f=>f.kind==='aws-secret'));
 assert.ok(detectSecrets('AWS_SESSION_TOKEN=abc123examplevalue').some(f=>f.kind==='aws-session-token'));
 assert.ok(detectSecrets('postgres://u:p@host/db').some(f=>f.kind==='url-credentials'));
 assert.ok(detectSecrets('-----BEGIN PGP PRIVATE KEY BLOCK-----').some(f=>f.kind==='private-key'));
 for(const input of [
  '{"aws_secret_access_key": "'+AWS+'"}',
  'postgres://u:p@host/db',
  '-----BEGIN PGP PRIVATE KEY BLOCK-----\nbody\n-----END PGP PRIVATE KEY BLOCK-----'
 ]){const once=scrub(input);assert.equal(scrub(once),once);}
});
