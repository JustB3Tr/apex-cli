import {stripVTControlCharacters} from 'node:util';
const segments=new Intl.Segmenter(undefined,{granularity:'grapheme'});
export const graphemes=text=>Array.from(segments.segment(text),s=>s.segment);
export function cellWidth(text){
 return graphemes(stripVTControlCharacters(text)).reduce((n,ch)=>{
  const cp=ch.codePointAt(0);
  if(/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(ch))return n+2;
  return n+(cp>=0x1100&&(cp<=0x115f||cp>=0x2e80&&cp<=0xa4cf||cp>=0xac00&&cp<=0xd7a3||cp>=0xf900&&cp<=0xfaff||cp>=0xfe10&&cp<=0xfe6f||cp>=0xff00&&cp<=0xff60||cp>=0x20000)?2:1);
 },0);
}

export function wrapCells(text,width){
 width=Math.max(1,width);const lines=[];let line='';
 for(const word of String(text).split(/\s+/).filter(Boolean)){
  if(line&&cellWidth(line+' '+word)<=width){line+=' '+word;continue;}
  if(line){lines.push(line);line='';}
  for(const ch of graphemes(word)){if(cellWidth(line+ch)>width&&line){lines.push(line);line='';}line+=ch;}
 }
 if(line)lines.push(line);return lines;
}

export function wrapAnsiCells(text,width){
 width=Math.max(1,width);const lines=[];let line='',cells=0;
 for(const part of String(text).split(/(\x1b\[[0-9;]*m)/)){
  if(part.startsWith('\x1b[')){line+=part;continue;}
  for(const ch of graphemes(part)){const size=cellWidth(ch);if(cells+size>width&&cells){lines.push(line);line='';cells=0;}line+=ch;cells+=size;}
 }
 lines.push(line);return lines;
}
