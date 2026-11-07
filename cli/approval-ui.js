export function approvalSummary(tool,args={}){
 const target=args.path||args.command||args.url||args.name||args.id||args.goal||'';
 const bytes=typeof args.content==='string'?' · '+Buffer.byteLength(args.content)+' bytes':'';
 return tool+(target?' · '+target:'')+bytes;
}
export async function approvalDialog(ui,event,{projectPath=''}={}){
 for(;;){const value=await ui.dialog({title:'Allow '+event.tool+'?',description:approvalSummary(event.tool,event.args)+(projectPath?' · Project: '+projectPath:''),items:[{value:false,label:'Deny'},{value:'inspect',label:'Inspect exact request'},{value:true,label:'Allow this action'}]});
  if(value!=='inspect')return value===true;
  const request=JSON.stringify(event.args,null,2);await ui.dialog({title:'Exact '+event.tool+' request',description:request,copyValue:request,items:[{value:true,label:'Back to approval',description:'F1 opens the full scrollable request; F6 copies it'}]});
 }
}
