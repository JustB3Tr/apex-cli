export class MenuCommand extends Error{constructor(line){super('Menu command');this.name='MenuCommand';this.line=String(line||'');}}
