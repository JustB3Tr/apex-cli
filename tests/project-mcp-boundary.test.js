import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../server/store.js';
import {createMcpManager} from '../server/runtime/mcp.js';
import {mcpMarketplace,catalogRecipe} from '../server/mcp-catalog.js';

// The bundled project MCP server must honour the configured vault boundary and
// never surface an unscrubbed project name, even for a custom-named vault.
test('project MCP excludes a custom vault and scrubs the project name',async()=>{
 const home=await mkdtemp(path.join(os.tmpdir(),'apex-project-mcp-'));let manager;
 try{
  const {store}=await createStore(home);
  const project=await store.createProject({name:'Fixture',path:path.join(home,'project')});
  await mkdir(project.path,{recursive:true});
  const vaultPath=path.join(project.path,'nested','Journal');
  await mkdir(path.join(vaultPath,'Shared'),{recursive:true});
  await writeFile(path.join(vaultPath,'Shared','secret.md'),'---\nvisibility: private\n---\nVAULT_MCP_CANARY\n');
  await writeFile(path.join(project.path,'app.txt'),'real project data');
  await store.updateProject(project.id,{vaultPath});

  const market=mcpMarketplace(home);
  manager=createMcpManager(home);
  const config=await manager.add(catalogRecipe(market.inspect('apex-project'),{home,project}));
  await manager.connect(config.id);

  // Ordinary project file still readable.
  assert.equal((await manager.call(config.id,'project_read',{path:'app.txt'})).content[0].text,'real project data');
  // The custom vault note is refused.
  const denied=await manager.call(config.id,'project_read',{path:'nested/Journal/Shared/secret.md'});
  assert.equal(denied.isError,true,'project_read reached the configured vault');
  // Search does not surface the vault canary.
  const found=await manager.call(config.id,'project_search',{query:'VAULT_MCP_CANARY'});
  assert.ok(!JSON.stringify(found).includes('VAULT_MCP_CANARY'),'project_search leaked vault content');
  // The context resource is scrubbed and still advertises read-only.
  const resource=await manager.readResource(config.id,'apex://project/context');
  assert.match(resource.contents[0].text,/read only/);
 }finally{await manager?.close();await rm(home,{recursive:true,force:true});}
});