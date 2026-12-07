export function approvalSummary(tool,args={}){
 const target=args.path||args.command||args.url||args.uri||args.name||args.id||args.goal||'';
 const bytes=typeof args.content==='string'?' · '+Buffer.byteLength(args.content)+' bytes':'';
 // A newline-separated command runs every statement, so the summary keeps the
 // breaks and marks them rather than reading as one harmless line.
 const shown=tool==='run_shell'&&/\r|\n/.test(String(target))?String(target).replace(/\r\n?/g,'\n').split('\n').join(' ↵ '):target;
 return tool+(shown?' · '+shown:'')+bytes+(args.redacted===true?' · Credentials hidden':'');
}
export async function approvalDialog(ui,event,{projectPath=''}={}){
 const redacted=event.args?.redacted===true;
 for(;;){const value=await ui.dialog({title:'Allow '+event.tool+'?',description:approvalSummary(event.tool,event.args)+(projectPath?' · Project: '+projectPath:''),items:[{value:false,label:'Deny'},{value:'inspect',label:redacted?'Inspect request':'Inspect exact request'},{value:true,label:'Allow this action'}]});
  if(value!=='inspect')return value===true;
  const request=JSON.stringify(event.args,null,2);await ui.dialog({title:redacted?event.tool+' request with credentials hidden':'Exact '+event.tool+' request',description:request,copyValue:request,items:[{value:true,label:'Back to approval',description:'F1 opens the full scrollable request; F6 copies it'}]});
 }
}
