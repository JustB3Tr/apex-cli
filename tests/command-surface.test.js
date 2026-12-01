import test from 'node:test';
import assert from 'node:assert/strict';
import {commandCatalog,helpIndex} from '../cli/permissions.js';

const SAMPLE=' /vault  Vault desk\n /skills  Manage workflows\n /collaborate | /work  Collaboration\n /PLUGIN:SKILL  Namespaced\n /plan /build  Modes';

test('commandCatalog is line-ending agnostic and drops dynamic invocation artifacts',()=>{
 for(const eol of ['\n','\r\n']){
  const rows=commandCatalog(SAMPLE.split('\n').join(eol));
  const names=rows.map(r=>r.command);
  assert.ok(names.includes('/vault'));
  assert.ok(names.includes('/skills'));
  assert.ok(names.includes('/collaborate'));
  assert.ok(names.includes('/work'));
  assert.ok(!names.includes('/PLUGIN'),'dynamic /PLUGIN:SKILL is not a typeable command');
 }
});

test('a CRLF help block yields the same catalog as its LF form',()=>{
 const lf=' /alpha  First\n /beta  Second\n /gamma | /g  Third';
 assert.deepEqual(commandCatalog(lf.replace(/\n/g,'\r\n')),commandCatalog(lf));
});

test('helpIndex renders one scannable line per command and points to the full reference',()=>{
 const out=helpIndex(SAMPLE);
 const lines=out.split('\n').filter(Boolean);
 assert.match(lines[0],/full reference: \/help full/);
 assert.ok(lines.some(l=>l.includes('/vault')));
 assert.ok(lines.some(l=>l.includes('/collaborate')));
 assert.ok(!out.includes(':SKILL'));
 assert.ok(lines.length<=SAMPLE.split('\n').length+2);
});