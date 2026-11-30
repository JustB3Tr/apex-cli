import {taskIntelligence,recommendModels} from '../server/task-intelligence.js';
import {executionMenu} from './execution-menu.js';

export const INSPECTOR_HELP=`
 /workbench                  Task, context, evidence and diagnostics menus
 /task-brief                 Create or inspect durable objectives and constraints
 /history-search WORDS       Search saved chats in this project without inference
 /evidence JOB_ID            Actual command and edit receipts, never model claims
 /route [local]              Explain configured model eligibility; never substitutes models
 /perf                       Measured local phase durations
 /health                     Waiting work, recent failures and isolation limits
 /isolation                  Choose approved host execution or confined Docker copies
`;
const item=(value,label,description='')=>({value,label,description});
export function inspectorCommands(c){
 const api=taskIntelligence(c.store),show=value=>c.print(typeof value==='string'?value:JSON.stringify(value,null,2));
 async function isolation(){if(!c.ui){show((await c.store.readSettings()).executionProfiles?.[c.project().id]||{mode:'host'});return;}await executionMenu(c);}
 async function brief(){
  const rows=await api.list(c.project().id);if(!c.ui){show(rows);return;}
  const id=await c.ui.dialog({title:'Durable task brief',description:'Human-owned task guidance survives history trimming and model switches. It never grants permissions.',items:[item('new','Create task brief'),...rows.map(t=>item(t.id,t.objective.slice(0,70),t.status+' · v'+t.version+' · '+t.visibility))]});if(!id)return;
  if(id==='new'){
   const objective=await c.ui.dialog({title:'What should APEX finish?',input:true});if(!objective?.trim())return;
   const criteria=await c.ui.dialog({title:'Acceptance criteria',description:'One per line. Optional. APEX must still record real checks.',input:true});if(criteria===null)return;
   const constraints=await c.ui.dialog({title:'Important constraints',description:'One per line. Optional. Keep instructions short and specific.',input:true});if(constraints===null)return;
   const visibility=await c.ui.dialog({title:'Task visibility',items:[item('private','Private to this profile'),item('shared','Eligible for shared context')]});if(!visibility)return;
   show(await api.save(c.project().id,{objective,criteria:criteria.split('\n'),constraints:constraints.split('\n'),visibility}));return;
  }
  const t=await api.get(c.project().id,id),action=await c.ui.dialog({title:t.objective,description:t.criteria.join('\n')+'\n'+t.constraints.join('\n')+'\nv'+t.version+' · '+t.hash.slice(0,12),items:[item('inspect','Inspect full brief'),item('edit','Revise objective'),item('active','Activate'),item('paused','Pause'),item('accepted','Mark accepted by me'),item('abandoned','Abandon')]});if(!action)return;if(action==='inspect'){show(t);return;}if(action==='edit'){const objective=await c.ui.dialog({title:'Revise task objective',description:t.objective,input:true});if(objective?.trim())show(await api.save(c.project().id,{objective},t.id,t.hash));}else{if(action==='accepted'&&await c.ui.dialog({title:'Record your acceptance?',description:'This records your decision, not an automatic claim that tests prove every requirement.',items:[item(false,'Keep current state'),item(true,'Record my acceptance')]})!==true)return;show(await api.save(c.project().id,{status:action},t.id,t.hash));}
 }
 return {async command(name,rest=''){
  if(name==='/workbench'){
   if(!c.ui){show(INSPECTOR_HELP);return true;}
   const action=await c.ui.dialog({title:'APEX workbench',description:'Inspect work without another model call.',items:[item('/task-brief','Task objectives and constraints'),item('/attention','Questions waiting for you'),item('/context inspect','Current context and recovery'),item('/history-search','Search saved chats'),item('/route','Model eligibility'),item('/perf','Performance timings'),item('/health','Diagnostics'),item('/isolation','Command execution boundaries'),item('/mcp-policy','Exact temporary MCP permissions'),item('/group','Shared workspace'),item('/vault','Vault connections')]});if(action==='/history-search'){const q=await c.ui.dialog({title:'Search this project’s saved chats',input:true});if(q)show(await api.search(c.project().id,q,{shared:c.project().contextMode==='shared'}));}else if(action)await c.command(action);return true;
  }
  if(name==='/task-brief'){await brief();return true;}
  if(name==='/history-search'){show(await api.search(c.project().id,rest,{shared:c.project().contextMode==='shared'}));return true;}
  if(name==='/evidence'){if(!rest.trim()){c.print('Usage: /evidence JOB_ID. Find job IDs with /board or /timeline.');return true;}show(await api.evidence(c.project().id,rest.trim()));return true;}
  if(name==='/perf'){show(await api.performance(c.project().id));return true;}
  if(name==='/health'){show(await api.health(c.project().id));return true;}
  if(name==='/isolation'){await isolation();return true;}
  if(name==='/route'){const models=await c.runtime.listModels();const eligible=recommendModels(models,{localOnly:rest.trim()==='local'});show({policy:'Suggestions only. Explicit model selection is preserved. Unknown capabilities are not treated as confirmed.',models:eligible.slice(0,40).map(m=>({id:m.id,eligible:m.eligible,reasons:m.reasons,inputPrice:m.inputPrice,outputPrice:m.outputPrice,contextLength:m.contextLength,capabilities:m.capabilities}))});return true;}
  return false;
 }};
}
