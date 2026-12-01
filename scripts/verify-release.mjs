// Release Runway: one local command that produces an inspected release
// candidate. It runs the tests and the runtime self-test, packs once, proves
// the tarball matches this checkout, installs that exact tarball into a
// disposable prefix, and records the digest and results together.
//
// It never publishes, never pushes and never spends money. The evidence file
// says exactly what was checked; it does not claim provider, platform or
// quality checks that did not run.
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdir,mkdtemp,rm,readdir,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
const flag=name=>args.includes(name);
const option=(name,fallback)=>{const index=args.indexOf(name);return index>=0&&args[index+1]?args[index+1]:fallback;};
const metadata=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
const version=metadata.version;
const node=process.execPath;
const started=new Date().toISOString();

// npm is a batch file on Windows, so it runs through the npm CLI JavaScript
// when that file is next to this Node install, and through a shell otherwise.
const npmCli=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
const npmExists=await readFile(npmCli,'utf8').then(()=>true).catch(()=>false);
function npmRun(commandArgs,options={}){
 if(npmExists)return execFileSync(node,[npmCli,...commandArgs],{encoding:'utf8',maxBuffer:64*1024*1024,...options});
 return execFileSync(process.platform==='win32'?process.env.ComSpec||'cmd.exe':'npm',process.platform==='win32'?['/d','/s','/c','npm',...commandArgs]:commandArgs,{encoding:'utf8',maxBuffer:64*1024*1024,...options});
}

function run(label,command,commandArgs,{cwd=root,capture=false}={}){
 const began=Date.now();
 process.stdout.write('· '+label+' … ');
 const output=execFileSync(command,commandArgs,{cwd,encoding:'utf8',stdio:capture?['ignore','pipe','pipe']:'inherit',maxBuffer:64*1024*1024});
 process.stdout.write('ok ('+((Date.now()-began)/1000).toFixed(1)+'s)\n');
 return capture?output:'';
}

const evidence={version,startedAt:started,commit:run('commit',process.platform==='win32'?'git.exe':'git',['rev-parse','HEAD'],{capture:true}).trim(),steps:{},published:false};

if(!flag('--skip-tests')){
 const testFiles=(await readdir(path.join(root,'tests'))).filter(name=>name.endsWith('.test.js')).sort().map(name=>path.join('tests',name));
 run('tests',node,['--test','--test-concurrency=2',...testFiles]);
 evidence.steps.tests='passed';
}
const selfTest=run('runtime self-test',node,[path.join('server','runtime','selftest.mjs')],{capture:true});
evidence.runtimeSelfTest=JSON.parse(selfTest.trim().split(/\r?\n/).filter(Boolean).pop());
evidence.steps.runtimeSelfTest=evidence.runtimeSelfTest.passed?'passed':'failed';

const staging=await mkdtemp(path.join(root,'artifacts','release-'));
try{
 await mkdir(path.join(root,'artifacts','release'),{recursive:true});
 const packOutput=npmRun(['pack','--json','--ignore-scripts','--pack-destination',staging],{cwd:root,encoding:'utf8'});
 process.stdout.write('· pack '+version+' … ok\n');
 const packed=JSON.parse(packOutput.slice(packOutput.indexOf('['),packOutput.lastIndexOf(']')+1))[0];
 const tarball=path.join(staging,packed.filename);
 await copyFile(tarball,path.join(root,packed.filename));
 const digest=createHash('sha256').update(await readFile(tarball)).digest('hex');
 await writeFile(path.join(root,packed.filename+'.sha256'),digest+'  '+packed.filename+'\n','ascii');
 await writeFile(path.join(root,'artifacts','release',packed.filename+'.sha256'),digest+'  '+packed.filename+'\n','ascii');
 evidence.tarball=packed.filename;
 evidence.tarballSHA256=digest;
 evidence.tarballBytes=packed.size;
 evidence.entries=packed.entryCount??(packed.files||[]).length;

 // The tarball must be the checked-out source, entry for entry.
 run('tarball matches this checkout',node,[path.join('scripts','verify-package.mjs')]);
 evidence.steps.contentsMatchCheckout='passed';

 // Install that exact tarball into a disposable prefix and use the command.
 const prefix=await mkdtemp(path.join(root,'artifacts','install-'));
 try{
  npmRun(['install','--prefix',prefix,'--ignore-scripts','--no-audit','--no-fund','--omit=dev',path.join(root,packed.filename)],{cwd:root,encoding:'utf8'});
  process.stdout.write('· install in a disposable prefix … ok\n');
  const installed=path.join(prefix,'node_modules','apex-agent-cli');
  const installedVersion=run('installed command reports its version',node,[path.join(installed,'bin','apex.js'),'--version'],{capture:true}).trim();
  const help=run('installed command lists its commands',node,[path.join(installed,'bin','apex.js'),'--help'],{capture:true});
  if(installedVersion!==version)throw Error('The installed package reports '+installedVersion+', not '+version);
  if(!help.includes('/setup')||!help.includes('/home'))throw Error('The installed command does not list the documented entry points');
  evidence.steps.cleanInstall='passed';
  evidence.installedVersion=installedVersion;
 }finally{await rm(prefix,{recursive:true,force:true});}
}finally{await rm(staging,{recursive:true,force:true});}

evidence.finishedAt=new Date().toISOString();
evidence.note='Local pre-flight build. npm tarballs are not byte-reproducible, so the published artifact is the one built by the GitHub workflow, not this file.';
const evidencePath=path.join(root,'artifacts','release',version+'-evidence.json');
await mkdir(path.dirname(evidencePath),{recursive:true});
await writeFile(evidencePath,JSON.stringify(evidence,null,2));
console.log('\nRelease candidate verified: '+evidence.tarball);
console.log('sha256: '+evidence.tarballSHA256);
console.log('evidence: '+path.relative(root,evidencePath));
console.log('This is a local pre-flight build; the published artifact is the GitHub-built one.');
console.log('Nothing was published. Publishing to npm is a separate, explicit step.');
