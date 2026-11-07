export function usageSummary(messages){
 const rows=(messages||[]).filter(m=>m.usage&&!m.usage.inherited).map(m=>m.usage);
 if(!rows.length)return 'No model usage recorded for this chat yet.';
 const sum=key=>rows.every(u=>typeof u[key]==='number'&&Number.isFinite(u[key]))?rows.reduce((a,u)=>a+u[key],0):null;
 const input=sum('inputTokens'),output=sum('outputTokens'),cost=sum('cost'),display=n=>n===null?'not reported':n.toLocaleString('en-US');
 return 'Model calls: '+rows.length+' · Input: '+display(input)+' · Output: '+display(output)+' · Recorded cost: '+(cost===null?'not reported':'$'+cost.toFixed(4));
}
