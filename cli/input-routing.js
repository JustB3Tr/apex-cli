export async function classifyInput(ui,text,pasted,{destination='agent'}={}){
 if(!text.startsWith('/'))return 'message';
 if(!pasted)return 'command';
 const action=await ui.dialog({title:'Pasted text',description:'Choose what to do. Nothing is run or sent until you choose.',items:[{value:'cancel',label:'Cancel'},...(/[\r\n]/.test(text)?[]:[{value:'command',label:'Run as APEX command'}]),{value:'message',label:destination==='group'?'Send to group':'Send to your agent'}]});
 return action==='command'||action==='message'?action:'cancel';
}
