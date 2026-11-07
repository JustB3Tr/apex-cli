import test from 'node:test';
import assert from 'node:assert/strict';
import {systemPrompt} from '../server/runtime/prompt.js';
import {completionAssessment} from '../server/runtime/completion.js';
const prompt = options => systemPrompt({project:{name:'fixture',path:'.'},memory:[],...options});
test('plan does not receive implementation workflow even with bypass enabled',()=>{
 const p=prompt({mode:'plan',bypassTools:true});
 assert.match(p,/PLAN MODE/);assert.doesNotMatch(p,/IMPLEMENT, TEST, DIAGNOSE, REPAIR|BYPASS PERMISSIONS/);
});
test('build workflow supports repair without universal copy semantics or compulsory delegation',()=>{
 const p=prompt({mode:'build'});
 assert.match(p,/Rerun the failed check/);assert.match(p,/Delegation is optional/);
 assert.doesNotMatch(p,/For stateful APIs, write and run|Windows PowerShell 5.1/);
});
test('bypass worker describes runtime restrictions without a second human approval instruction',()=>{
 const p=prompt({mode:'build',bypassTools:true,agent:{name:'worker',role:'coding',scope:['src']}});
 assert.match(p,/BYPASS PERMISSIONS/);assert.match(p,/does not override worker restrictions/);
 assert.doesNotMatch(p,/only request them with explicit explanation and user approval/);
});
test('execution context can identify an isolated shell',()=>{
 assert.match(prompt({executionContext:'Docker execution: /bin/sh'}),/Docker execution: \/bin\/sh/);
});
const receipt=(command,passed,sourceCurrent=true)=>({command,ran:true,passed,sourceCurrent});
test('no receipts or stale receipts cannot establish current verification',()=>{
 assert.equal(completionAssessment().verificationStatus,'unverified');
 assert.equal(completionAssessment({checks:[receipt('tests',true,false)]}).verificationStatus,'unverified');
});
test('latest attempt supersedes prior failure but another current failure remains visible',()=>{
 assert.equal(completionAssessment({checks:[receipt('unit',false),receipt('unit',true)]}).verificationStatus,'checks_passed');
 assert.equal(completionAssessment({checks:[receipt('unit',false),receipt('lint',true)]}).verificationStatus,'checks_failed');
});
test('successful commands never claim full behavioral verification and billing uncertainty is retained',()=>{
 assert.equal(completionAssessment({checks:[receipt('echo hello',true)]}).behaviorVerified,false);
 assert.equal(completionAssessment({checks:[receipt('unit',true)],unresolvedRequests:['request']}).verificationStatus,'billing_unresolved');
});
