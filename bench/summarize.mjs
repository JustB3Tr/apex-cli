#!/usr/bin/env node
// Turn a results file into the table a person actually reads.
import {readFile} from 'node:fs/promises';

const file=process.argv[2]||'bench/results.json';
const data=JSON.parse(await readFile(file,'utf8'));
const rows=data.results;

const harnesses=[...new Set(rows.map(r=>r.harness))];
const tasks=[...new Set(rows.map(r=>r.task))];

const cell=(task,harness)=>{
 const row=rows.find(r=>r.task===task&&r.harness===harness);
 if(!row)return ' - ';
 return row.pass?'pass':'FAIL';
};

const width=Math.max(...tasks.map(t=>t.length))+2;
let out='| task'.padEnd(width)+' | '+harnesses.map(h=>h.padEnd(8)).join(' | ')+' |\n';
out+='|'+'-'.repeat(width)+'|'+harnesses.map(()=>'-'.repeat(10)).join('|')+'|\n';
for(const task of tasks){
 out+='| '+task.padEnd(width-2)+' | '+harnesses.map(h=>cell(task,h).padEnd(8)).join(' | ')+' |\n';
}
out+='| '+'**pass rate**'.padEnd(width-2)+' | ';
out+=harnesses.map(h=>{
 const subset=rows.filter(r=>r.harness===h);
 const passed=subset.filter(r=>r.pass).length;
 return (passed+'/'+subset.length).padEnd(8);
}).join(' | ')+' |\n';

process.stdout.write(out+'\n');

process.stdout.write('| harness | pass | mean time | model calls | tokens in/out |\n');
process.stdout.write('|---|---|---|---|---|\n');
for(const harness of harnesses){
 const subset=rows.filter(r=>r.harness===harness);
 const passed=subset.filter(r=>r.pass).length;
 const mean=subset.reduce((n,r)=>n+r.ms,0)/subset.length/1000;
 const calls=subset.map(r=>r.calls).filter(v=>typeof v==='number');
 const meanCalls=calls.length?(calls.reduce((a,b)=>a+b,0)/calls.length).toFixed(1):'-';
 const tin=subset.reduce((n,r)=>n+(r.tokens?.in||0),0),tout=subset.reduce((n,r)=>n+(r.tokens?.out||0),0);
 process.stdout.write('| '+harness+' | '+passed+'/'+subset.length+' | '+mean.toFixed(1)+'s | '+meanCalls+' | '+tin+'/'+tout+' |\n');
}

const failures=rows.filter(r=>!r.pass);
if(failures.length){
 process.stdout.write('\nFailures:\n');
 for(const row of failures)process.stdout.write('  '+row.task+' / '+row.harness+': '+String(row.detail||'').replace(/\s+/g,' ').slice(0,110)+'\n');
}
