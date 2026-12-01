// Short task-oriented explanations shared by every popup.
export function menuHelp(title,{secret=false,items}={}){
 const t=String(title).toLowerCase();
 if(/^home$/.test(t))return 'Everything APEX does, in one place. Type to search (try model, friend or notes), Enter to open it, Esc to close.';
 if(/^set up$/.test(t))return 'Choose a setting to change. Each one opens its own short menu and Esc returns here.';
 if(/^work with someone$/.test(t))return 'Start or join a shared room, invite someone, or open the shared board. Esc returns here.';
 if(/^notes$/.test(t))return 'Open the notes desk or search what you have already written. Esc returns here.';
 if(/^check$/.test(t))return 'Inspect your setup, usage and saved evidence. Nothing here changes a setting. Esc returns here.';
 if(/find an action/.test(t))return 'Search what you want to do, like model, friend or notes. Choose an action to open its menu.';
 if(/environment.*name/.test(t))return 'Enter variable names such as OPENROUTER_API_KEY, not their secret values. Save actual credentials through the hidden credential menu.';
 if(/argument/.test(t))return 'Paste one startup argument exactly as the server publisher specifies. For a complete JSON setup, return to MCP > Paste configuration.';
 if(/executable/.test(t))return 'Use the program path from the MCP publisher instructions. Easier option: return and choose Paste MCP configuration.';
 if(/requirement|acceptance|teach/.test(t))return 'Describe the expected behavior and relevant files. Review the exact requirement before approving it; checks run only when explicitly requested.';
 if(/attention|parked|pending answer/.test(t))return 'Choose the waiting question, review its current evidence and answer it. Resume work separately when ready.';
 if(/account|backup|restore/.test(t))return 'Use your configured APEX account service. Review the selected backup and destination before saving or restoring; API provider logins are separate.';
 if(/receipt|evidence|handoff/.test(t))return 'Select the saved work and actual checks to inspect or export. Model statements alone are not execution evidence.';
 if(/remote|pairing|device/.test(t))return 'Pair only with the host you intend to control. The host keeps its files and keys; review access and spending limits before enabling control.';
 if(/repro|compare|trial|evaluation|compatibility/.test(t))return 'Select the task or failing command, review the environment and allowance, then explicitly start the bounded run.';
 if(/invitation/.test(t))return 'Ask the room owner for an invitation. Paste the entire code here; the server address is included.';
 if(/owner token/.test(t))return 'This is the private admin credential from your collaboration server setup. Ask its owner; it is not an API key.';
 if(/api key|credential|token/.test(t)&&secret)return 'Create a key in this provider account, copy it, then paste here. Input stays hidden and is saved locally.';
 if(/endpoint|hub.*address|hub url|api base/.test(t))return 'Paste the full HTTPS address from your service administrator. For a room invitation, go back and choose Join instead.';
 if(/provider/.test(t))return 'Choose the service that holds your API key, or an already-running local model server.';
 if(/model/.test(t))return 'Choose your provider first, then search its model names. Selecting a model does not send a chat request.';
 if(/vault|folder|destination/.test(t))return 'A vault is a folder of Markdown notes. Choose a folder on this computer, or use the suggested project folder.';
 if(/mcp/.test(t))return 'MCP connects your agent to external tools. Add a server, configure its credentials, then explicitly Connect.';
 if(/permission|execution|isolation/.test(t))return 'Choose what the agent may run. Host execution uses your computer; Docker requires a working Docker installation.';
 if(/effort/.test(t))return 'Higher effort may improve difficult reasoning but can increase response time and token usage.';
 if(/price|usd|budget|spending|allowance/.test(t))return 'Enter an amount in US dollars. Personal per-turn 0 means unlimited; job and group allowances have separate rules.';
 if(/room|group/.test(t))return 'Join with a single invitation from your friend, or create a room on your configured collaboration server.';
 if(/git|repository|remote/.test(t))return 'Connect your GitHub repository to share code. Chat messages and Git file synchronization are separate.';
 if(/plugin|skill/.test(t))return 'Choose a reusable workflow or integration. Inspect what it does before enabling it.';
 if(/job|task|team|agent/.test(t))return 'Choose saved work or define its goal, scope and allowance. Review the preview before starting execution.';
 if(/share|publish|export/.test(t))return 'Review the selected content and destination. Sharing publishes only what you explicitly approve.';
 return items?'Type to filter, use arrows to choose, then Enter. Esc returns without selecting.':'Type or paste a value, then Enter. Esc returns without saving this field.';
}
