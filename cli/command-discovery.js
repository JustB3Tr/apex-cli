// Local keywords make common actions discoverable without sending a model request.
const keywords={
 '/room':'group chat join invite friend collaboration',
 '/group':'group chat people conversation team',
 '/model':'ai provider choose change model',
 '/provider':'api key login connect service',
 '/vault':'notes obsidian folder memory',
 '/mcp':'tools connect roblox integration server',
 '/sessions':'saved chats conversations history',
 '/resume':'open saved chat conversation history',
 '/new':'start new chat conversation',
 '/permissions':'approve permission safety allow actions',
 '/usage':'tokens cost price spend usage',
 '/setup':'start setup configure welcome',
};
export function commandSearch(command){return keywords[command]||'';}
const descriptions={
 '/setup':'Set up APEX step by step', '/model':'Choose the AI model to use',
 '/permissions':'Choose when APEX asks permission', '/effort':'Choose how much effort the AI uses',
 '/new':'Start a new chat', '/resume':'Open a saved chat', '/sessions':'Browse your saved chats',
 '/room':'Create or join a shared chat', '/group':'Open your shared chat',
 '/mcp':'Connect tools such as Roblox Studio', '/vault':'Open or set up your notes',
 '/usage':'See tokens and recorded cost', '/provider':'Connect an AI provider',
};
export function commandDescription(command,fallback=''){return descriptions[command]||fallback;}
