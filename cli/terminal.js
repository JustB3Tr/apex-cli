import {systemClipboard} from './clipboard.js';
import {menuHelp} from './menu-help.js';
import {MenuCommand} from './menu-command.js';
import {commandSearch,commandDescription} from './command-discovery.js';
import {activeMention,rankMentions,completeMention} from './file-mentions.js';
import {emitKeypressEvents} from 'node:readline';
import {EventEmitter} from 'node:events';
import {stripVTControlCharacters} from 'node:util';
import {PassThrough} from 'node:stream';
import {StringDecoder} from 'node:string_decoder';
import {terminalText} from './output.js';
import {graphRows} from './vault-graph-view.js';
import {fg,PALETTE,footerLine,workingLine,completionLine,PHRASES,fit,bold,visibleWidth} from './look.js';

import {graphemes,cellWidth,wrapCells,wrapAnsiCells} from './text-width.js';
export {graphemes,cellWidth} from './text-width.js';
export function inputWindow(text,cursor,capacity){
 const chars=graphemes(text);cursor=Math.max(0,Math.min(cursor,chars.length));let start=cursor,end=cursor,used=0;
 while(start>0&&used+cellWidth(chars[start-1])<=capacity-1)used+=cellWidth(chars[--start]);
 while(end<chars.length&&used+cellWidth(chars[end])<=capacity)used+=cellWidth(chars[end++]);
 return {text:chars.slice(start,end).join(''),cursor:cellWidth(chars.slice(start,cursor).join('')),width:used};
}
const clean=text=>stripVTControlCharacters(text).replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
// A command body keeps its line breaks. Collapsing them made a two-statement
// command read as one, so the approval prompt showed 'echo done Remove-Item
// -Recurse' while both statements were about to run.
const cleanBody=text=>stripVTControlCharacters(String(text)).replace(/\t/g,' ').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,' ').replace(/\r\n?/g,'\n');

/** Small inline terminal editor. It never starts a browser or hides scrollback. */
export class TerminalUI extends EventEmitter{
 constructor(input,output,{clipboard=systemClipboard()}={}){
  super();this.clipboard=clipboard;this.input=input;this.output=output;this.history=[];this.footer={cwd:'',model:''};this.mode='build';this.cursorRow=0;this.active=null;this.dialogTitles=[];this.stopped=false;this.pasteSerial=0;this.motion=process.env.APEX_REDUCED_MOTION==='1'?'reduced':process.env.TERM==='dumb'?'off':'full';this.frame=0;
  this.keyInput=new PassThrough();this.decoder=new StringDecoder('utf8');this.inputBuffer='';emitKeypressEvents(this.keyInput);this.onKey=(text,key)=>this.key(text,key||{});this.onResize=()=>{if(this.overlayDepth){this.overlayResized=true;if(this.active)this.render();}else this.redrawScreen();};
  this.onData=chunk=>{clearTimeout(this.inputTimer);this.inputBuffer+=typeof chunk==='string'?chunk:this.decoder.write(chunk);this.processInput();};input.on('data',this.onData);
  this.statusTimer=setInterval(()=>{if(this.active&&this.drawn&&this.footer.cache&&this.footer.cacheVisible!==false)this.refreshFooter();},1000);this.statusTimer.unref();
  this.keyInput.on('keypress',this.onKey);output.on('resize',this.onResize);this.previousRaw=Boolean(input.isRaw);input.setRawMode?.(true);input.resume();output.write('\x1b[?2004h');
 }
 processInput(){
  while(this.inputBuffer){
   if(this.stopped){this.inputBuffer='';return;}
   const pos=this.inputBuffer.indexOf('\x1b');if(pos<0){this.keyInput.write(this.inputBuffer);this.inputBuffer='';break;}
   if(pos>0){this.keyInput.write(this.inputBuffer.slice(0,pos));this.inputBuffer=this.inputBuffer.slice(pos);}
   const position=this.inputBuffer.match(/^\x1b\[\??(\d+);(\d+)R/),mouse=this.inputBuffer.match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])/);
   if(this.pasting===undefined&&position){this.inputScreenRow=Number(position[1]);this.inputBuffer=this.inputBuffer.slice(position[0].length);continue;}
   if(this.pasting===undefined&&mouse){this.handleMouse(Number(mouse[1]),Number(mouse[2]),Number(mouse[3]),mouse[4]==='m');this.inputBuffer=this.inputBuffer.slice(mouse[0].length);continue;}
   if(/^\x1b(?:\[(?:[<?]?[0-9;]*)?)?$/.test(this.inputBuffer)){this.inputTimer=setTimeout(()=>{const pending=this.inputBuffer;this.inputBuffer='';if(pending==='\x1b')this.key('',{name:'escape',sequence:pending});else this.keyInput.write(pending);},40);return;}
   // Send one escape sequence at a time so bracketed-paste state is current.
   const sequence=this.inputBuffer.match(/^\x1b\[[0-9;?]*[A-Za-z~]/)?.[0]||this.inputBuffer.slice(0,2);
   this.keyInput.write(sequence);this.inputBuffer=this.inputBuffer.slice(sequence.length);
  }
 }
 get width(){return Math.max(8,(this.output.columns||80)-1);}
 get expandedLayout(){return (this.output.columns||80)>=110&&(this.output.rows||24)>=32;}
 async withOverlay(fn){
  if(this.overlayDepth)return fn();
  if(this.active&&!this.active.history)throw Error('Another prompt is active');
  const suspended=this.active,working=this.started?{started:this.started,frame:this.frame,channel:this.workChannel}:null;this.clear();this.active=null;this.stopWorking();const workEpoch=this.workEpoch;this.overlayDepth=1;
  this.output.write('\x1b[?1049h\x1b[2J');
  try{return await fn();}finally{this.clear();this.active=null;this.overlayDepth=0;this.mouse(false);this.output.write('\x1b[?1049l');for(const entry of this.overlayWrites||[])this.write(entry.value,{trusted:entry.trusted});this.overlayWrites=[];if(!this.stopped){this.active=suspended;if(working&&this.workEpoch===workEpoch)this.startWorking({...working,activity:this.activity});if(this.overlayResized){this.overlayResized=false;this.redrawScreen();}else if(suspended)this.render();}else suspended?.reject(Error('Terminal closed'));}
 }
 async dialog({title,description='',items,input=false,secret=false,placeholder='',allowCustom=false,copyValue,defaultValue,path}={}){
  description ||= menuHelp(title,{secret,items});
  if(!this.overlayDepth)return this.withOverlay(()=>this.dialog({title,description,items,input,secret,placeholder,allowCustom,copyValue,defaultValue,path}));
  return this.question('',{secret,dialog:{title,description,items,input,placeholder,allowCustom,copyValue,defaultValue,path}});
 }
 showLoading(title,description=''){if(!this.overlayDepth||this.active)return;const width=Math.max(1,this.width-4),row=Math.max(1,Math.floor((this.output.rows||24)/2));this.output.write('\x1b[2J'+`\x1b[${row};3H`+fit(fg(PALETTE.purple,clean(title)),width)+(description?`\x1b[${row+1};3H`+fit(fg(PALETTE.dim,clean(description)),width):''));}
 async vaultGraph(graph,state={}){if(!this.overlayDepth)return this.withOverlay(()=>this.vaultGraph(graph,state));return this.question('',{dialog:{graph,state:{selection:0,zoom:1,panX:0,panY:0,query:'',privateVisible:true,...state}}});}
 renderVaultGraph(){if(this.tinyScreen()){this.renderTinyScreen();return;}const a=this.active,g=graphRows(a.dialog.graph,{width:this.width,height:Math.max(4,(this.output.rows||24)-1),...a.dialog.state});this.graphSelection=g;this.dialogHits=[];this.output.write('\x1b[H\x1b[2J'+g.lines.join('\r\n'));this.drawn=false;this.mouse(false);}
 dialogItems(){const a=this.active;if(!a?.dialog?.items)return [];const text=this.expanded().trim(),stop=new Set('a an the to for of my i is it and or with how do can want need please in on at get me this that'.split(' ')),terms=text.toLowerCase().split(/\s+/).filter(term=>term&&!stop.has(term)),all=a.dialog.items,hay=item=>(item.label+' '+String(item.value)+' '+(item.description||'')+' '+(item.search||'')).toLowerCase(),every=terms.length?all.filter(item=>terms.every(term=>hay(item).includes(term))):all,items=terms.length&&!every.length?all.filter(item=>terms.some(term=>hay(item).includes(term))):every;if(!a.dialog.allowCustom||!text||/\s/.test(text))return items;const exact=items.find(item=>String(item.value).toLowerCase()===text.toLowerCase()||item.label.toLowerCase()===text.toLowerCase());if(exact)return [exact,...items.filter(item=>item!==exact)];const custom={value:text,label:'Use exact ID: '+text,description:'Use the text you typed exactly'};return /[/:]/.test(text)||!items.length?[custom,...items]:[...items,custom];}
 mouse(enabled){if(this.mouseEnabled===enabled)return;this.mouseEnabled=enabled;this.output.write(enabled?'\x1b[?1000h\x1b[?1006h':'\x1b[?1000l\x1b[?1006l');}
 tinyScreen(){return (this.output.rows||24)<6||(this.output.columns||80)<12;}
 renderTinyScreen(){const width=Math.max(1,(this.output.columns||80)-1),lines=['APEX: enlarge terminal','Esc returns without selecting'].slice(0,this.output.rows||24);this.output.write('\x1b[2J\x1b[H'+lines.map(line=>fit(line,width)).join('\r\n'));this.dialogBounds={left:1,right:width,top:1,bottom:lines.length};this.dialogHits=[];this.drawn=false;this.mouse(false);}
 renderDialog(){
  if(this.tinyScreen()){this.renderTinyScreen();return;}
  const a=this.active,d=a.dialog,w=Math.min(76,this.width),inner=Math.max(1,w-4),height=Math.max(6,this.output.rows||24),items=this.dialogItems();
  a.selection=Math.min(a.selection||0,Math.max(0,items.length-1));
  const border=s=>fg(PALETTE.purple,s),dim=s=>fg(PALETTE.dim,s),title=bold(fg(PALETTE.purple,clean(d.title)));
  let lines=[],inputIndex,visibleRows=[];
  if(a.helpExpanded){
   const trail=d.path?.length?d.path:this.dialogTitles,parent=trail.at(-2),text=[...wrapCells(clean(d.description),inner),'',...wrapCells('Enter: '+(d.items?'select the highlighted choice':'use the value you typed')+' or run a typed /command.',inner),...wrapCells('Esc: back to '+(parent?clean(parent):'the composer')+'.',inner),...wrapCells('F6 copies '+(d.items?'the highlighted choice':'your draft')+'. F7 pastes without submitting. F1 or Esc closes this help.',inner)],count=Math.max(1,height-6);
   a.helpScroll=Math.max(0,Math.min(a.helpScroll||0,Math.max(0,text.length-count)));
   lines=[title,...text.slice(a.helpScroll,a.helpScroll+count),dim(inner<34?'F1/Esc back':'↑↓ scroll · F1/Esc back')];
  }else{
   const description=wrapCells(clean(d.description||''),inner),helpLines=description.slice(0,height>=18?2:height>=12?1:0);
   lines=[title,...helpLines.map(dim)];if(height>=16)lines.push('');
   inputIndex=lines.length;
   const prefix=d.items?(inner>=24?'Search: ':'Find: '):'> ',capacity=Math.max(1,inner-cellWidth(prefix)),display=a.secret?'':this.display(a.text),before=a.secret?'':this.display(graphemes(a.text).slice(0,a.cursor).join('')),editor=inputWindow(display,graphemes(before).length,capacity);
   lines.push(fg(PALETTE.cyan,prefix)+(a.secret?(a.text?'[hidden]':dim(d.defaultValue??d.placeholder)):clean(editor.text)||dim(d.defaultValue??d.placeholder)));
   const trailForHint=d.path?.length?d.path:this.dialogTitles,escWord=trailForHint.length>1?'Esc back':trailForHint.length===1?'Esc close':'Esc cancel',hint=inner<58?(d.items?'↑↓ Enter '+escWord+' F1':'Enter '+escWord+' F1'):(d.items?'↑↓ choose · Enter select · '+escWord+' · F6 copy · F1 help':'Enter continue · '+escWord+' · F7 paste · F1 help');
   const footer=[dim(this.clipboardNotice||hint)];
   const selected=items[a.selection],details=inner<48&&height>=16&&selected?.description?wrapCells(clean(selected.description),inner).slice(0,height>=22?2:1):[];
   if(d.items){
    if(height>=14)lines.push('');
    const count=Math.max(1,Math.min(7,height-2-lines.length-footer.length-details.length-(details.length?1:0))),start=Math.max(0,Math.min(a.selection-count+1,Math.max(0,items.length-count))),rows=items.slice(start,start+count);
    visibleRows=rows.map((item,i)=>({item,line:lines.length+i}));
    lines.push(...rows.map((item,i)=>{const label=clean(item.label),selected=start+i===a.selection,heading=selected?fg(PALETTE.purple,'› '+label):'  '+label;const gap=Math.max(2,20-cellWidth(label)),room=inner-visibleWidth(heading)-gap;if(!(inner>=48&&item.description&&room>1))return heading;const text=clean(item.description),width=room-1,shown=cellWidth(text)>width?fit(text,Math.max(1,width-1)).replace(/\s+$/,'')+'…':text;return heading+' '.repeat(gap)+dim(shown);}));
    if(!items.length)lines.push(dim(d.allowCustom?'Enter uses this exact ID':'No match. Esc goes back; type a /command and press Enter to run it.'));
    if(details.length)lines.push('',...details.map(dim));
    this.dialogRange={start,end:start+rows.length,total:items.length};
   }
   lines.push(...footer);
   this.dialogEditor={prefix:cellWidth(prefix),cursor:editor.cursor};
  }
  lines=lines.slice(0,Math.max(1,height-2));
  const trail=d.path?.length?d.path:this.dialogTitles,crumb=trail.length>1?'─ '+trail.map(clean).join(' › ')+' ':'';const crumbText=cellWidth(crumb)>w-2?fit(crumb,w-3)+'…':crumb,topBorder=crumb?border('╭')+dim(crumbText)+border('─'.repeat(Math.max(0,w-2-cellWidth(crumbText)))+'╮'):border('╭'+'─'.repeat(w-2)+'╮');
  const top=Math.max(1,Math.floor((height-lines.length-2)/2)+1),left=Math.max(1,Math.floor(((this.output.columns||80)-w)/2)+1),box=[topBorder,...lines.map(line=>{const clipped=fit(line,inner);return border('│ ')+clipped+' '.repeat(Math.max(0,inner-visibleWidth(clipped)))+border(' │');}),border('╰'+'─'.repeat(w-2)+'╯')];
  this.output.write('\x1b[2J'+box.map((line,i)=>`\x1b[${top+i};${left}H`+line).join(''));
  if(inputIndex!==undefined)this.output.write(`\x1b[${top+inputIndex+1};${Math.min(left+w-3,left+2+this.dialogEditor.prefix+this.dialogEditor.cursor)}H`);
  else this.output.write(`\x1b[${top+lines.length};${left+2}H`);
  this.dialogBounds={left,right:left+w-1,top,bottom:top+box.length-1};
  this.dialogHits=visibleRows.filter(r=>r.line<lines.length).map(r=>({row:top+r.line+1,item:r.item}));this.mouse(Boolean(d.items)&&!a.helpExpanded);this.drawn=false;
 }

 finishDialog(value){const a=this.active;this.active=null;this.mouse(false);this.lastDialogCancelled=value===null||value==='';a.resolve(value);}
 handleMouse(button,x,y,release=false){
  if(button!==0||release)return;
  if(this.active?.dialog){const hit=x>=this.dialogBounds?.left&&x<=this.dialogBounds?.right?this.dialogHits?.find(h=>h.row===y):null;if(hit)this.finishDialog(hit.item.value);return;}
  if(this.active?.history&&this.chatTabs&&this.inputScreenRow&&this.inputScreenRow+2===y){this.emit('tabs');return;}
  if(this.active?.history&&this.expandedLayout&&this.inputScreenRow){const hit=this.dashboardHits?.find(h=>this.inputScreenRow+h.offset===y);if(hit){if(String(hit.id).startsWith('cmd:'))this.emit('command',String(hit.id).slice(4));else this.emit('mcp',hit.id);}}
 }
 mentionState(){const a=this.active;if(!a?.history||a.secret)return null;const chars=graphemes(a.text),offset=chars.slice(0,a.cursor).join('').length,active=activeMention(a.text,offset);return active?{...active,offset}:null;}
 suggestions(){const a=this.active;if(!a?.history||a.secret||a.dismissed)return [];const mention=this.mentionFiles?.length&&!/^[!/]/.test(a.text)?this.mentionState():null;if(mention)return rankMentions(this.mentionFiles,mention.query,{limit:6});if(!/^\/[^\s]*$/.test(a.text))return [];const query=a.text.slice(1).toLowerCase(),commands=this.commands||[],prefix=commands.filter(c=>c.command.startsWith('/'+query));return (prefix.length?prefix:commands.filter(c=>((c.description||'')+' '+commandSearch(c.command)).toLowerCase().includes(query))).slice(0,6);}
 clear(){if(!this.drawn)return;this.output.write('\r'+(this.cursorRow?`\x1b[${this.cursorRow}A`:'')+'\x1b[J');this.drawn=false;this.cursorRow=0;}
 render(){
  if(this.active?.dialog?.graph){this.renderVaultGraph();return;}
  if(this.active?.dialog){this.renderDialog();return;}
  if(!this.active)return;this.clear();const width=this.width,capacity=width-6,a=this.active;
  const shell=a.history&&a.text.startsWith('!'),visible=shell?a.text.slice(1):a.text;
  const display=this.display(visible),before=this.display(graphemes(a.text).slice(shell?1:0,a.cursor).join(''));
  const win=inputWindow(display,graphemes(before).length,capacity),border=s=>fg(PALETTE.gray,s),empty=border('│')+' '.repeat(width-2)+border('│');
  const suggestions=this.suggestions();a.selection=Math.min(a.selection||0,Math.max(0,suggestions.length-1));
  let menu=suggestions.map((c,i)=>fit((i===a.selection?' > ':'   ')+c.command+'  '+commandDescription(c.command,c.description),width));
  let dashboard=this.expandedLayout&&a.history?(this.dashboard||[]).filter(d=>d.id):[];
  const tabLines=a.history&&this.chatTabs?[fit(' '+terminalText(this.chatTabs),width)]:[];
  const progress=a.history&&this.started&&(!this.workChannel||this.workChannel===this.chatChannel)?[fit(' '+terminalText(this.activity||'Working'),width)]:[];
  const preview=a.history&&this.liveText&&(!this.workChannel||this.workChannel===this.chatChannel)?[fit(' '+terminalText(this.liveText).slice(-Math.max(10,width-3)),width)]:[];
  const extraRows=Math.max(0,(this.output.rows||24)-8-tabLines.length-progress.length-preview.length);menu=menu.slice(0,extraRows);dashboard=dashboard.slice(0,Math.max(0,extraRows-menu.length));
  const lines=[border('╭'+'─'.repeat(width-2)+'╮'),border(shell?'│ ! ':'│ > ')+win.text+' '.repeat(capacity-win.width)+border(' │'),border('╰'+'─'.repeat(width-2)+'╯'),...tabLines,...menu,...progress,...preview,...dashboard.map(d=>fit(' '+terminalText(d.text),width)),footerLine(this.statusFooter,width)];
  this.dashboardHits=dashboard.flatMap((d,i)=>d.id?[{id:d.id,offset:2+tabLines.length+menu.length+progress.length+preview.length+i}]:[]);
  this.footerOffset=lines.length-2;this.output.write(lines.join('\r\n')+`\x1b[${this.footerOffset}A\r\x1b[${4+win.cursor}C`);this.cursorRow=1;this.drawn=true;this.mouse(Boolean(this.dashboardHits.length||tabLines.length));if(this.dashboardHits.length||tabLines.length)this.output.write('\x1b[6n');
 }
 get statusFooter(){return {...this.footer,cwd:'',executionLabel:(this.active?.history&&this.active.text.startsWith('!')?'SHELL':this.mode.toUpperCase())+' '+(this.mode==='plan'?'read-only':this.permissions||'ask')};}
 refreshFooter(){if(!this.active||this.active.dialog||!this.drawn||this.stopped)return;this.output.write(`\x1b7\x1b[${this.footerOffset||4}B\r\x1b[2K`+footerLine(this.statusFooter,this.width)+'\x1b8');}
 display(text){if(this.active?.secret)return text?'[hidden input]':'';return graphemes(text).map(ch=>this.active?.pastes.get(ch)?.label??clean(ch)).join('');}
 expanded(){return graphemes(this.active.text).map(ch=>this.active.pastes.get(ch)?.text??ch).join('');}
 insert(text){const a=this.active,chars=graphemes(a.text),prefix=chars.slice(0,a.cursor).join('')+text;a.text=prefix+chars.slice(a.cursor).join('');a.cursor=graphemes(prefix).length;}
 insertPaste(text,{recall=false}={}){
  const a=this.active;if(!a)return;
  text=stripVTControlCharacters(text).replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,'');
  if(a.history&&!a.text&&text.startsWith('!')){this.insert('!');text=text.slice(1);}
  if(!text){this.render();return;}
  if(!a.secret&&(a.history&&!recall||text.includes('\n')||text.length>200)){
   const marker=String.fromCodePoint(0xf0000+(++this.pasteSerial%65534)),lines=text.split('\n').length;
   a.pastes.set(marker,{text,label:`[Pasted ${lines} lines #${this.pasteSerial}]`});this.insert(marker);
  }else this.insert(a.secret&&!a.preserveWhitespace?text.trim():text);
  this.render();
 }
 rememberOutput(text){this.screenHistory||=[];this.screenHistory.push(text);let total=this.screenHistory.reduce((n,s)=>n+s.length,0);while(total>262144&&this.screenHistory.length>1)total-=this.screenHistory.shift().length;}
 redrawScreen(){
  if(this.stopped)return;this.drawn=false;this.cursorRow=0;this.workingDrawn=false;this.inputScreenRow=null;
  const room=Math.max(0,(this.output.rows||24)-8),logical=(this.screenHistory||[]).join('').split(/\r?\n/);if(logical.at(-1)==='')logical.pop();const history=logical.flatMap(line=>wrapAnsiCells(line,this.width));
  this.output.write('\x1b[2J\x1b[H'+(room?history.slice(-room):[]).join('\r\n')+'\x1b[0m'+(room&&history.length?'\r\n':''));
  if(this.active)this.render();else if(this.started)this.drawWorking();
 }
 write(value='',{trusted=false}={}){
  if(this.overlayDepth){(this.overlayWrites||=[]).push({value,trusted});return;}
  this.clear();this.clearWorking();const text=(trusted?String(value):terminalText(value)).replace(/\r?\n/g,'\r\n')+'\r\n';this.rememberOutput(text);this.output.write(text);
  if(this.active)this.render();else if(this.timer)this.drawWorking();
 }
 hideLastSubmittedCommand(){const entry=this.lastSubmission?.historyEntry;if(!entry||!this.screenHistory)return;const index=this.screenHistory.lastIndexOf(entry);if(index>=0)this.screenHistory.splice(index,1);}
 hasChatChannel(id){return this.chatChannel===id||Boolean(this.chatChannels?.has(id));}
 writeChatChannel(id,value,{trusted=false}={}){
  if(!id||id===this.chatChannel)return this.write(value,{trusted});
  this.chatChannels||=new Map();const saved=this.chatChannels.get(id)||{history:[],draft:null,screenHistory:[]};
  (saved.screenHistory||=[]).push((trusted?String(value):terminalText(value)).replace(/\r?\n/g,'\r\n')+'\r\n');
  while(saved.screenHistory.length>1000)saved.screenHistory.shift();this.chatChannels.set(id,saved);
 }
 setChatChannel(id){
  if(this.chatChannel===id)return;
  this.chatChannels||=new Map();const a=this.active;
  if(!this.chatChannel){this.chatChannel=id;return;}
  this.chatChannels.set(this.chatChannel,{history:this.history,screenHistory:this.screenHistory||[],draft:a?.history?{text:a.text,cursor:a.cursor,pastes:new Map(a.pastes)}:null});
  this.chatChannel=id;const saved=this.chatChannels.get(id);this.history=saved?.history||[];this.screenHistory=saved?.screenHistory||[];
  if(a?.history){Object.assign(a,saved?.draft||{text:'',cursor:0,pastes:new Map()});a.index=this.history.length;a.draft='';a.selection=0;}
  if(this.overlayDepth)this.overlayResized=true;else this.redrawScreen();
 }

 async question(label='',{history=false,secret=false,preserveWhitespace=false,dialog,prefill=''}={}){
  if(this.stopped)throw Error('Terminal closed');if(this.active)throw Error('Another prompt is active');
  this.clearWorking();if(label){const text=terminalText(label)+'\r\n';this.rememberOutput(text);this.output.write(text);}
  if(dialog)this.dialogTitles.push(dialog.title||'');
  const start=String(prefill||'');
  try{return await new Promise((resolve,reject)=>{this.clipboardNotice='';this.active={text:start,cursor:start.length,resolve,reject,history:history&&!secret,secret,preserveWhitespace,dialog,pastes:new Map(),index:this.history.length,draft:''};this.render();});}finally{if(dialog)this.dialogTitles.pop();}
 }
 cancelQuestion(){const a=this.active;if(!a)return;this.clear();this.active=null;a.resolve('');}
 key(text,key){
  if(this.pasting!==undefined&&key.name!=='paste-end'){this.pasting+=key.sequence??text??'';return;}
  const position=key.sequence?.match(/^\x1b\[(\d+);(\d+)R$/);if(position){this.inputScreenRow=Number(position[1]);return;}
  if(key.sequence==='\x1b[<'){this.mouseSequence='';return;}
  if(this.mouseSequence!==undefined){this.mouseSequence+=key.sequence??text??'';const m=this.mouseSequence.match(/^(\d+);(\d+);(\d+)([Mm])$/);if(m){this.mouseSequence=undefined;this.handleMouse(Number(m[1]),Number(m[2]),Number(m[3]),m[4]==='m');}else if(this.mouseSequence.length>64)this.mouseSequence=undefined;return;}
  if(key.name==='paste-start'){this.pasting='';return;}
  if(key.name==='paste-end'){const pasted=this.pasting;this.pasting=undefined;if(pasted!==undefined)this.insertPaste(pasted);return;}
  if(this.pasting!==undefined){this.pasting+=key.sequence??text??'';return;}
  if(key.name==='f6'||key.ctrl&&key.shift&&key.name==='c'){void this.copyClipboard();return;}
  if(key.name==='f7'||key.ctrl&&key.name==='v'){void this.pasteClipboard();return;}
  if(key.ctrl&&key.name==='c'){this.emit('SIGINT');return;}
  if(!this.active){if(key.name==='escape'){if(this.finishCelebration)this.finishCelebration();else this.emit('cancel');}return;}
  const a=this.active,chars=graphemes(a.text),shell=a.history&&a.text.startsWith('!'),start=shell?1:0;
  if(a.dialog&&this.tinyScreen()){if(key.name==='escape')this.finishDialog(null);return;}
  if(a.dialog&&!a.dialog.graph&&key.name==='f1'){a.helpExpanded=!a.helpExpanded;a.helpScroll=0;this.render();return;}
  if(a.dialog&&a.helpExpanded){if(key.name==='escape'){a.helpExpanded=false;}else if(['up','down','pageup','pagedown'].includes(key.name))a.helpScroll=Math.max(0,(a.helpScroll||0)+(['up','pageup'].includes(key.name)?-1:1)*(key.name.startsWith('page')?5:1));this.render();return;}
  if(a.dialog?.graph){const s=a.dialog.state,selected=this.graphSelection?.selected;if(key.name==='escape'){this.finishDialog(null);return;}if(['return','enter'].includes(key.name)){this.finishDialog({node:selected,state:s});return;}if(key.ctrl&&key.name==='p')s.privateVisible=!s.privateVisible;else if(key.name==='down'||key.name==='tab'&&!key.shift)s.selection=(s.selection+1)%Math.max(1,this.graphSelection.candidates.length);else if(key.name==='up'||key.name==='tab'&&key.shift)s.selection=(s.selection-1+this.graphSelection.candidates.length)%Math.max(1,this.graphSelection.candidates.length);else if(text==='+')s.zoom=Math.min(8,s.zoom*1.2);else if(text==='-')s.zoom=Math.max(.3,s.zoom/1.2);else if(text==='0'){s.zoom=1;s.panX=s.panY=0;}else if(key.meta&&['w','a','s','d'].includes(key.name)){s.panX+=key.name==='a'?-80:key.name==='d'?80:0;s.panY+=key.name==='w'?-80:key.name==='s'?80:0;}else if(key.name==='backspace'){s.query=s.query.slice(0,-1);s.selection=0;}else if(text&&!key.ctrl&&!key.meta){s.query+=clean(text);s.query=s.query.slice(0,100);s.selection=0;}this.render();return;}
  if(a.dialog){
   const items=this.dialogItems();
   if(key.name==='escape'){this.finishDialog(null);return;}
   if(['up','down'].includes(key.name)&&a.dialog.items){a.selection=((a.selection||0)+(key.name==='up'?-1:1)+Math.max(1,items.length))%Math.max(1,items.length);this.render();return;}
   if(['return','enter'].includes(key.name)){const line=this.expanded().trim(),token=line.split(/\s/)[0].toLowerCase(),known=/^\/[A-Za-z][\w-]*(?:\s|$)/.test(line)&&(this.commands||[]).some(c=>String(c.command).toLowerCase()===token),exact=(a.dialog.items||[]).some(item=>[item.label,item.value].some(value=>String(value??'').toLowerCase()===line.toLowerCase()));if(known&&!exact&&!a.dialog.secret){this.active=null;this.mouse(false);this.clear();a.reject(new MenuCommand(line));return;}if(!a.dialog.items)this.finishDialog(this.expanded()||String(a.dialog.defaultValue??''));else if(items.length)this.finishDialog(items[a.selection||0].value);else if(a.dialog.allowCustom&&this.expanded().trim())this.finishDialog(this.expanded().trim());return;}
   if(key.name==='tab')return;
  }
  if(a.history&&key.ctrl&&key.name==='g'){this.emit('tabs');return;}
  if(a.history&&key.name==='f4'){this.emit('mcp');return;}
  if(a.history&&key.ctrl&&key.name==='p'){this.emit('palette');return;}
  const suggestions=this.suggestions();
  if(suggestions.length&&['up','down'].includes(key.name)){a.selection=((a.selection||0)+(key.name==='up'?-1:1)+suggestions.length)%suggestions.length;this.render();return;}
  if(suggestions.length&&(key.name==='tab'&&!key.shift||['return','enter'].includes(key.name)&&!suggestions.some(c=>c.command===a.text))){const chosen=suggestions[Math.min(a.selection||0,suggestions.length-1)],mention=chosen?.mention?this.mentionState():null;if(mention){const done=completeMention(a.text,mention.offset,chosen.command);a.text=done.text;a.cursor=graphemes(done.text.slice(0,done.cursor)).length;}else{a.text=chosen?.command??a.text;a.cursor=graphemes(a.text).length;}a.dismissed=true;this.render();return;}
  if(a.history&&key.name==='escape'){if(suggestions.length){a.dismissed=true;}else if(a.text.startsWith('!')){a.text='';a.cursor=0;}else if(!a.text)this.emit('cancel');this.render();return;}
  if(a.secret&&key.name==='escape'){this.cancelQuestion();return;}
  if(key.name==='tab'&&key.shift){this.emit('mode');return;}
  if(key.name==='return'||key.name==='enter'){
   const answer=this.expanded(),display=this.display(shell?a.text.slice(1):a.text);this.lastSubmission={pasted:[...a.pastes.keys()].some(marker=>a.text.includes(marker))};this.clear();this.active=null;if(a.history&&answer.trim())this.history.push(answer);
   const submitted=fg(PALETTE.gray,shell?'! ':'> ')+(a.secret?'[credential hidden]':display)+'\r\n';this.rememberOutput(submitted);if(!a.secret)this.lastSubmission.historyEntry=submitted;this.output.write(submitted);a.resolve(answer);return;
  }
  if(key.ctrl&&key.name==='d'){if(!a.text)this.close();return;}
  if(key.name==='left')a.cursor=Math.max(start,a.cursor-1);
  else if(key.name==='right')a.cursor=Math.min(chars.length,a.cursor+1);
  else if(key.name==='home'||key.ctrl&&key.name==='a')a.cursor=start;
  else if(key.name==='end'||key.ctrl&&key.name==='e')a.cursor=chars.length;
  else if(key.name==='backspace'){if(a.cursor>0)chars.splice(--a.cursor,1);a.text=chars.join('');}
  else if(key.name==='delete'){chars.splice(a.cursor,1);a.text=chars.join('');}
  else if(key.ctrl&&key.name==='u'){a.text=(shell?'!':'')+chars.slice(a.cursor).join('');a.cursor=start;}
  else if(key.ctrl&&key.name==='k')a.text=chars.slice(0,a.cursor).join('');
  else if(key.ctrl&&key.name==='w'){const before=chars.slice(start,a.cursor).join('').replace(/\s*\S+\s*$/,'');a.text=(shell?'!':'')+before+chars.slice(a.cursor).join('');a.cursor=start+graphemes(before).length;}
  else if(a.history&&(key.name==='up'||key.name==='down')){
   if(a.index===this.history.length)a.draft=this.expanded();
   a.index=Math.max(0,Math.min(this.history.length,a.index+(key.name==='up'?-1:1)));
   a.text='';a.cursor=0;a.pastes.clear();this.insertPaste(this.history[a.index]??a.draft,{recall:true});
  }else if(text&&!key.ctrl&&!key.meta&&key.name!=='escape'&&key.name!=='tab'){
   if(text.includes('\n')||text.length>200)this.insertPaste(text);else this.insert(clean(text));
  }else return;
  a.dismissed=false;a.selection=0;this.render();
 }
 async copyClipboard(){
  const a=this.active;if(!a)return;
  if(a.secret&&a.dialog?.copyValue===undefined){this.clipboardNotice='Hidden input cannot be copied';this.render();return;}
  const value=a.dialog?.copyValue??(a.dialog?.items?this.dialogItems()[a.selection||0]?.value:this.expanded());
  if(value===undefined)return;
  try{await this.clipboard.write(String(value));if(this.active===a){this.clipboardNotice='Copied';this.render();}}catch{if(this.active===a){this.clipboardNotice='Clipboard unavailable; use terminal copy';this.render();}}
 }
 async pasteClipboard(){
  const a=this.active;if(!a)return;
  try{const value=await this.clipboard.read();if(this.active===a&&!this.stopped){this.clipboardNotice='';this.insertPaste(value);}}catch{if(this.active===a){this.clipboardNotice='Clipboard unavailable; use terminal paste';this.render();}}
 }
 startWorking({started=Date.now(),activity=null,frame=0,channel=this.chatChannel}={}){this.stopWorking();this.started=started;this.activity=activity;this.frame=frame;this.workChannel=channel;if(this.motion!=='off'){this.timer=setInterval(()=>{this.frame++;if(!this.active)this.drawWorking();},this.motion==='full'?140:1000);this.timer.unref();}this.drawWorking();}
 setLiveResponse(text){this.liveText=String(text||'').slice(-1200);this.scheduleProgress();}
 setLiveThought(text){this.thought=String(text||'').slice(-2000);this.scheduleProgress();}
 scheduleProgress(){if(this.progressTimer||this.stopped)return;this.progressTimer=setTimeout(()=>{this.progressTimer=null;if(this.active?.history)this.render();else if(this.started)this.drawWorking();},60);this.progressTimer.unref();}
 setActivity(label){this.activity=clean(String(label)).slice(0,160);this.scheduleProgress();}
 setMotion(value){if(!['full','reduced','off'].includes(value))throw Error('Choose full, reduced or off');this.motion=process.env.TERM==='dumb'?'off':value;}
 clearWorking(){if(this.workingDrawn){this.output.write('\r\x1b[J');this.workingDrawn=false;}}
 drawWorking(){if(this.active||this.stopped||this.workChannel&&this.workChannel!==this.chatChannel)return;this.clearWorking();const seconds=Math.floor((Date.now()-this.started)/1000),dashboard=this.expandedLayout?(this.dashboard||[]):[],rows=[];
  if(this.thought)for(const line of wrapCells(terminalText(this.thought.slice(-this.width*3)),this.width).filter(line=>line.trim()).slice(-2))rows.push(fg(PALETTE.dim,fit('✻ '+line,this.width)));
  if(this.liveText)for(const line of wrapCells(terminalText(this.liveText.slice(-this.width*6)),this.width).filter(line=>line.trim()).slice(-4))rows.push(fit('  '+line,this.width));
  for(const row of dashboard)rows.push(fit(terminalText(row.text),this.width));
  this.output.write(workingLine(this.activity||PHRASES[Math.floor(seconds/12)%PHRASES.length],seconds,this.width,this.frame,this.motion));
  if(rows.length)this.output.write('\r\n'+rows.join('\r\n')+`\x1b[${rows.length}A\r`);
  this.workingDrawn=true;}
 stopWorking(){this.workEpoch=(this.workEpoch||0)+1;clearInterval(this.timer);this.timer=null;this.started=null;this.clearWorking();}
 async celebrate({title='Complete',detail=''}){
  if(this.stopped)return;if(this.active)throw Error('Cannot animate over an active prompt');this.stopWorking();
  if(this.motion==='full'&&this.output.isTTY!==false){await new Promise(resolve=>{let frame=0;const finish=()=>{clearInterval(this.celebrationTimer);this.celebrationTimer=null;this.finishCelebration=null;this.clearWorking();resolve();};this.finishCelebration=finish;const draw=()=>{if(this.stopped)return finish();this.clearWorking();this.output.write(completionLine(title,frame++,this.width));this.workingDrawn=true;if(frame>6)finish();};draw();this.celebrationTimer=setInterval(draw,90);});}
  if(!this.stopped)this.write('✓ '+clean(title)+(detail?'\n  '+clean(detail):''));
 }
 pause(){this.clear();this.stopWorking();this.mouse(false);this.output.write('\x1b[?2004l');this.input.setRawMode?.(false);this.input.pause();}
 resume(){this.input.setRawMode?.(true);this.input.resume();this.output.write('\x1b[?2004h');}
 close(){if(this.stopped)return;this.stopped=true;clearTimeout(this.progressTimer);clearInterval(this.statusTimer);clearTimeout(this.inputTimer);this.statusTimer=null;this.finishCelebration?.();this.stopWorking();this.clear();this.mouse(false);const a=this.active;this.active=null;a?.reject(Error('Terminal closed'));this.input.removeListener('data',this.onData);this.keyInput.removeListener('keypress',this.onKey);this.keyInput.destroy();this.output.removeListener('resize',this.onResize);this.output.write('\x1b[?2004l');this.input.setRawMode?.(this.previousRaw);this.input.pause();}
}
