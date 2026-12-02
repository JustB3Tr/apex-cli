import {commandSearch,commandDescription} from './command-discovery.js';
import {menuHelp} from './menu-help.js';
import {myApexMenu,preferences} from './my-apex.js';
import {configCheckpoints} from './config-checkpoints.js';

const item=(value,label,description='',search='')=>({value,label,description,search});
const groups=[
 {id:'setup',label:'Set up',description:'Configure APEX',search:'settings model provider permissions budget',items:[item('/model','Model and effort','Choose a model and reasoning effort','provider ai'),item('/permissions','Permissions','Choose when APEX asks permission','approval safety'),item('/login','Provider keys','Connect a provider','api key login'),item('/vault','Notes vault','Open or set up your notes','memory folder'),item('/budget','Spending limit','Set a per-turn limit','cost usage'),item('checkpoints','Configuration checkpoints','Save this setup and return to it later','config snapshot restore settings')]},
 {id:'work',label:'Work with someone',description:'Rooms and shared work',search:'friend group collaboration invite',items:[item('/room create','Create a room','Start a shared room','group collaborate'),item('/room join','Join with invitation','Join a shared room','friend code'),item('/room invite','Invite someone','Create an invitation','friend share'),item('/room members','Members','See room members','people'),item('/group','Shared board','Open your shared workspace','group chat')]},
 {id:'notes',label:'Notes',description:'Open or search notes',search:'vault memory search',items:[item('/vault','Open the notes desk','Open your vault','notes folder'),item('/memory find','Search notes','Search project memory','find vault')]},
 {id:'check',label:'Check',description:'Inspect setup and activity',search:'doctor health usage evidence',items:[item('/doctor','Doctor','Check local setup','diagnostics'),item('/health','Health','Inspect health','status'),item('/usage','Usage','See token and cost totals','spending'),item('/evidence','Evidence','Inspect recorded evidence','checks'),item('tour','Learn the keys','Five cards: typing, menus, Esc and F1','tour help keys')]},
];

const tourCards=[
 ['You are at the composer','Type a question and press Enter. The answer streams in above; the prompt stays here. Type ? when you are lost.'],
 ['Slash is the power shelf','Type / to see every command, or /home for the menu. A command typed into any menu runs it directly. Type @ to point at a file; Tab completes the path.'],
 ['Menus all move the same way','Up and down to choose, Enter to pick, Esc to go back one level, F1 to hear what the screen does.'],
 ['Home has five doors','Ask, Set up, Work with someone, Notes and Check. Every command is still under All commands.'],
 ['Nothing you pick is permanent','Change any setting with /setup or /model; /doctor explains the current state.'],
];

export async function tour(ui){
 for(let i=0;i<tourCards.length;i++){
  const [title,body]=tourCards[i];
  const more=await ui.dialog({title:'Tour · '+(i+1)+' of '+tourCards.length,description:body,path:['Home','Tour'],items:[{value:'next',label:i===tourCards.length-1?'Finish':'Continue',description:i===tourCards.length-1?'Back to Home':'Next card'}]});
  if(more===null)return;
 }
}

export async function homeMenu(c){
 const commands=c.ui.commands||[],available=new Set(commands.map(x=>String(x.command||x).toLowerCase()));
 const valid=row=>['tour','checkpoints'].includes(row.value)||available.has(row.value.split(/\s+/)[0].toLowerCase());
 const {pins,aliases}=preferences(await c.store?.readSettings?.()||{});
 const pinned=pins.filter(name=>available.has(name)).slice(0,6).map(name=>item(name,name,commandDescription(name),commandSearch(name)));
 const aliased=Object.entries(aliases).slice(0,6).map(([name,target])=>item(name,name,'Runs '+target+(available.has(String(target).split(/\s+/)[0].toLowerCase())?'':' · not available right now'),'alias personal'));
 const mine=[...pinned,...aliased];
 const sections=[...(mine.length?[{id:'mine',label:'Yours',description:'Your pinned commands and your own aliases',search:'pinned alias mine personal',items:mine}]:[]),...groups.map(group=>({...group,items:group.items.filter(valid)}))].filter(group=>group.items.length);
 const common=['/setup','/model','/permissions','/effort','/new','/resume','/room','/mcp','/vault','/usage'];
 const all=commands.filter(x=>x.command&&!['/help','/menu'].includes(x.command)).sort((a,b)=>(common.includes(a.command)?common.indexOf(a.command):100)-(common.includes(b.command)?common.indexOf(b.command):100)).map(x=>item(x.command,x.command,commandDescription(x.command,x.description),commandSearch(x.command)));
 while(true){
  const selected=await c.ui.dialog({title:'Home',description:'One screen for everything APEX does. Type to search, Enter to open, Esc to go back.',path:['Home'],items:[item('ask','Ask something','Return to the composer','chat request'),item('my-apex','My APEX','Pins and aliases that are yours','pin alias personal'),...sections.map(group=>item(group.id,group.label,group.description,group.search)),...(c.ui.plain?[]:[item('all','All commands','Browse every command','find action search')])]});
  if(selected===null||selected==='ask')return;
  if(selected==='my-apex'){await myApexMenu(c);continue;}
  const group=sections.find(row=>row.id===selected),items=selected==='all'?all:group?.items;
  if(!items)return;
  const title=selected==='all'?'Find an action':group.label;
  const choice=await c.ui.dialog({title,description:menuHelp(title,{items}),items,path:['Home',title]});
  if(choice===null)continue;
  if(choice==='tour'){await tour(c.ui);continue;}
  if(choice==='checkpoints'){await configCheckpoints(c);continue;}
  if(items.some(row=>row.value===choice)){await c.dispatch(choice);}
 }
}
