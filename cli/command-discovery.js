// Local intent keywords make every command discoverable from the Home menu and
// palette without sending a model request. commandSearch(command) returns the
// extra words a person might type ("invite a friend", "connect github"); the
// base command word is always included so a bare name still matches.
const keywords={
 // Models, providers and access
 '/model':'ai model choose change reasoning effort provider',
 '/models':'ai model list browse catalog available',
 '/provider':'ai provider api key login connect service endpoint base url',
 '/providers':'ai provider list configure endpoint',
 '/endpoint':'provider base url api address host change',
 '/login':'api key login connect provider credential sign in',
 '/logout':'remove api key log out disconnect provider',
 '/auth':'credential api key presence login status',
 '/pricing':'price cost estimate tokens per million usd rate',
 '/effort':'reasoning effort think budget quality',
 '/free':'free access no cost trial models',
 // Rooms and collaboration
 '/room':'group chat join invite friend collaboration create members',
 '/room create':'create room start group friend collaboration host',
 '/room join':'join room invitation code friend group',
 '/room invite':'invite friend someone share code group',
 '/room members':'members people who is here group',
 '/group':'group chat shared board conversation team people',
 '/collaborate':'collaborate work with someone friend group room',
 '/work':'collaborate work with someone friend group room',
 '/task':'task goal brief negotiate assignment acceptance',
 '/decision':'decision record rationale why choice',
 '/claims':'claims who is working overlap ownership',
 '/passport':'passport context packet share project snapshot',
 '/github':'github repository pull request issue connect share code',
 '/vercel':'vercel deploy project connect hosting',
 '/fork':'fork chat branch copy conversation lineage',
 '/forks':'forked chats lineage branches history',
 // Vault and notes
 '/vault':'notes obsidian folder memory markdown open desk',
 '/memory':'memory notes save find search project remember',
 '/journal':'journal rationale search reasoning history',
 '/vault-task':'vault task obsidian draft note export',
 // Files, git and project
 '/repo':'git repository commit status branch sync save',
 '/checkpoint':'checkpoint git bookmark save point restore',
 '/rewind':'rewind restore checkpoint undo git',
 '/undo':'undo rewind restore checkpoint revert rollback git back',
 '/integrate':'integrate merge agent branch git',
 '/project':'project switch folder open change',
 '/project-copy':'copy project duplicate clone folder',
 '/timeline':'timeline events activity log history',
 // Inspect and diagnostics
 '/doctor':'doctor check setup diagnostics health troubleshoot',
 '/health':'health status diagnostics inspect',
 '/usage':'usage tokens cost spend price limits',
 '/evidence':'evidence checks receipts recorded proof inspect',
 '/perf':'performance timings speed latency inspect',
 '/workbench':'workbench inspect tools activity overview',
 '/task-brief':'task brief objective goal durable acceptance',
 '/history-search':'search chat history find message conversation',
 '/route':'route model eligibility what can run plan',
 '/isolation':'isolation host docker execution profile sandbox',
 // Context and recovery
 '/context':'context window horizon policy private shared combined',
 '/recover':'recover context restore session history reread',
 '/packet':'context packet selected share snapshot',
 '/handoff':'handoff snapshot transfer context resume',
 '/map':'project map structure code symbols navigate',
 '/receipt':'result receipt checks evidence proof',
 // Extensions and skills
 '/mcp':'mcp tools connect integration server roblox studio external',
 '/plugin':'plugin marketplace extension install workflow',
 '/skills':'skills workflows discover manage enable disable',
 '/skill':'skill run invoke workflow start',
 '/mcp-policy':'mcp permission grant approve tool temporary',
 '/pack':'mcp pack bundle export import tools config',
 // Jobs, attention and experiments
 '/job':'job bounded background task run allowance',
 '/attention':'attention parked waiting question answer human',
 '/repro':'repro failure replay reproduce debug run',
 '/compare':'compare a b trial model evaluation run',
 '/rehearse':'rehearse isolated two person demo docker trial',
 '/extension-trial':'extension trial test plugin skill run',
 // Account, remote and cache
 '/account':'account backup restore sync login cloud service',
 '/remote':'remote control phone device pair host tui',
 '/cache':'cache counters clear inspect performance',
 // Sessions and chat
 '/new':'new chat start conversation reset',
 '/sessions':'sessions saved chats list browse history',
 '/resume':'resume open saved chat conversation continue',
 '/history':'history print show chat transcript',
 // Setup and settings
 '/setup':'setup configure welcome start first run',
 '/guide':'guide help walkthrough tutorial learn',
 '/palette':'palette command search quick actions',
 '/permissions':'permissions approve ask safety allow actions auto',
 '/mode':'mode plan build read only change',
 '/plan':'plan mode read only design',
 '/build':'build mode make changes execute',
 '/multiline':'multiline compose multi line message',
 '/terminal':'terminal background shells run process',
 '/shell':'shell run command foreground execute',
 '/agents':'agents team colleagues status scopes',
 '/team':'team propose goal delegate agents',
 '/share':'share export publish send link',
 '/pool':'pool peers people available group',
 '/credit':'credit attribution contribution sponsors',
 '/clinic':'clinic maintainer help review clinic',
 '/recipes':'recipes reusable workflow contracts',
 '/capabilities':'capabilities probes what works check',
 '/console':'console work overview sections activity',
 '/board':'board jobs agents approvals evidence budget',
 '/outbox':'outbox offline drafts pending sync',
 '/support':'support sponsor donate help funding',
 '/research':'research progress report status update',
 '/eval':'eval evaluation diagnostics compatibility case',
 '/lab':'lab compatibility testing sandbox',
 '/requirements':'requirements records acceptance criteria define',
 '/teach':'teach requirement interview define acceptance',
 '/changeset':'changeset cross repo contract changes',
 '/motion':'motion animation terminal reduce calm',
};
export function commandSearch(command){
 const name=String(command||'').toLowerCase();
 if(keywords[name])return keywords[name];
 // Fall back to the base command word so a bare name (e.g. "vault") still matches.
 return name.replace(/^\//,'').split(/\s+/)[0]||'';
}
// Only override the catalog description where a shorter, clearer line helps;
// otherwise defer to the help-text description passed in as fallback.
const descriptions={
 '/setup':'Set up APEX step by step',
 '/model':'Choose the AI model to use',
 '/permissions':'Choose when APEX asks permission',
 '/effort':'Choose how much reasoning effort to use',
 '/new':'Start a new chat',
 '/resume':'Open a saved chat',
 '/sessions':'Browse your saved chats',
 '/room':'Create or join a shared room',
 '/group':'Open your shared board',
 '/mcp':'Connect external tools and servers',
 '/vault':'Open or set up your notes',
 '/usage':'See tokens and recorded cost',
 '/provider':'Connect an AI provider',
};
export function commandDescription(command,fallback=''){return descriptions[command]||fallback;}