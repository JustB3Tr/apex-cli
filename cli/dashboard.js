const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const count=v=>finite(v)?Math.round(v).toLocaleString('en-US'):'unknown';

// The checklist answers one question: what is not ready yet, and which command
// fixes it. Every row names its own fix, so nothing here is wallpaper. Only
// real blockers appear: an optional vault or the safe default permissions are
// choices, not problems.
export function setupRows({model,settings={},project={},providerState=[]}={}){
 const need=[],provider=String(model||'').split(':')[0];
 const state=providerState.find(row=>row.provider===provider);
 const paid=Boolean(state);
 if(!model)need.push({text:'Setup · No model selected · /model',action:'/model'});
 if(model&&state&&!state.saved&&!state.environment)need.push({text:'Setup · No '+provider+' key saved or in the environment · /login',action:'/login'});
 if(model&&paid&&!settings.maxTurnUSD)need.push({text:'Setup · No spending limit per turn for a paid provider · /budget',action:'/budget'});
 if(!need.length)return [{text:'Setup · ready · '+model+' is set up'}];
 return need.map(row=>({...row,id:'cmd:'+row.action}));
}

export function dashboardRows({messages=[],model,settings={},projection,mcps=[],project={},providerState=[]}={}){
 const calls=messages.filter(m=>!m.agentId&&m.usage&&!m.usage.inherited),usage=calls.map(m=>m.usage),last=usage.filter(u=>u.model===model).at(-1),meta=settings.modelMetadata?.[model]||{},prices=settings.modelPrices?.[model];
 const sum=key=>usage.length&&usage.every(u=>finite(u[key]))?usage.reduce((n,u)=>n+u[key],0):null;
 const context=last&&finite(last.inputTokens)?last.inputTokens+(finite(last.outputTokens)?last.outputTokens:0):null;
 const input=prices?.inputPerMillion??(finite(meta.inputPrice)?meta.inputPrice*1e6:null),output=prices?.outputPerMillion??(finite(meta.outputPrice)?meta.outputPrice*1e6:null),cost=sum('cost');
 const rows=[
  {text:`Usage · ${count(sum('inputTokens'))} in / ${count(sum('outputTokens'))} out · ${cost===null?'cost unknown':'reported $'+cost.toFixed(4)}`},
  {text:`Context · ${count(context)} / ${count(meta.contextLength)} tokens (last request + reply) · effort ${settings.defaultEffort||'auto'}${last?.effort?.control?.includes('prompt guidance')?' (prompt only)':''}`},
  {text:`Price · ${meta.local?'local, no provider charge assumed':finite(input)&&finite(output)?'$'+input.toFixed(3)+' in / $'+output.toFixed(3)+' out per 1M tokens (estimate)':'unknown · configure /pricing'}`},
  {text:`Context window · ${settings.contextPolicy?.mode==='wide'?'wide (opt-in)':'safe'} · ${projection?.includedTurns!=null?projection.includedTurns+'/'+projection.sourceTurns+' turns · '+(projection.omittedTurns||0)+' omitted · ':''}${projection?.maxMessages||40} msgs / ${count(projection?.maxBytes||500000)} bytes · /context horizon`},
  ...setupRows({model,settings,project,providerState}),
  {text:'MCP · click a server or F4 to configure'},
  ...mcps.slice(0,4).map(r=>({id:r.id,text:`  ${r.connected?'● active':r.enabled===false?'○ disabled':'○ inactive'} · ${r.name}`}))
 ];
 if(!mcps.length)rows.push({id:'browse',text:'  + Add MCP server'});if(mcps.length>4)rows.push({id:'',text:`  + ${mcps.length-4} more · F4 opens all servers`});
 return rows;
}
