import test from 'node:test';
import assert from 'node:assert/strict';
import {commandSearch,commandDescription} from '../cli/command-discovery.js';

test('common intents resolve to the right command keywords',()=>{
 const pairs=[
  ['/room invite','invite'],['/room invite','friend'],['/room join','code'],
  ['/vault','notes'],['/vault','obsidian'],['/model','provider'],['/model','effort'],
  ['/github','repository'],['/github','pull'],['/mcp','tools'],['/usage','cost'],
  ['/doctor','diagnostics'],['/permissions','approve'],['/remote','pair'],
 ];
 for(const [command,word] of pairs)assert.ok(commandSearch(command).split(' ').includes(word),`${command} should be searchable by "${word}"`);
});

test('an unmapped command still matches its base word',()=>{
 assert.equal(commandSearch('/something odd'),'something');
 assert.equal(commandSearch('/vault'),'notes obsidian folder memory markdown open desk');
});

test('every command has a non-empty search string',()=>{
 for(const command of ['/a','/some-command','/group action'])assert.ok(commandSearch(command).length>0);
});

test('commandDescription defers to the catalog fallback unless overridden',()=>{
 assert.equal(commandDescription('/doctor','Check local setup'),'Check local setup');
 assert.equal(commandDescription('/model','catalog line'),'Choose the AI model to use');
});