const $ = (id) => document.getElementById(id);
const notice = (text, bad = true) => { $('notice').textContent = text || ''; $('notice').className = bad ? 'error' : 'ok'; };
let csrf = '', currentChat = null, lastChats = [], sessionInfo = null, turnSource = null, running = false;
let providerCache = [], vaultCache = null;

async function api(path, options = {}) {
  const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}) };
  if (csrf && options.method && options.method !== 'GET') headers['x-csrf'] = csrf;
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) { location.href = '/'; throw Error('Signed out'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || 'HTTP ' + response.status);
  return data;
}
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
const modelText = (model, effort) => model ? String(model).replace(':', '/') + ' · ' + (effort || 'auto') : 'no model';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function renderMarkdown(text) {
  let source = escapeHtml(text);
  const blocks = [];
  source = source.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code) => { const i = blocks.push('<pre><code>' + code + '</code></pre>') - 1; return '\u0000' + i + '\u0000'; });
  source = source.replace(/^### (.*)$/gm, '<h3>$1</h3>').replace(/^## (.*)$/gm, '<h2>$1</h2>').replace(/^# (.*)$/gm, '<h1>$1</h1>');
  source = source.replace(/^[-*] (.*)$/gm, '<li>$1</li>').replace(/(<li>[\s\S]*?<\/li>)/g, '<ul>$1</ul>');
  source = source.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  source = source.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return source.split(/\n{2,}/).map((block) => /^\s*<(h\d|ul|pre|blockquote)/.test(block) || /^\u0000\d+\u0000$/.test(block.trim()) ? block : '<p>' + block.replace(/\n/g, '<br>') + '</p>').join('').replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
}

const VIEWS = {
  overview: ['Overview', 'Local workspace'],
  chats: ['Chats', 'Conversations from this APEX home'],
  keys: ['Providers and keys', 'Keys stay in this computer\u2019s storage'],
  vault: ['Vault', 'Project notes on this computer'],
  tui: ['Remote TUI', 'Read-only terminal view']
};
const rails = [...document.querySelectorAll('.rail-item')];
let view = 'overview';
function setView(next) {
  if (!VIEWS[next]) return;
  view = next;
  rails.forEach((item) => item.setAttribute('aria-selected', String(item.dataset.view === next)));
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel.id !== 'tab-' + next;
  $('view-title').textContent = VIEWS[next][0];
  $('view-sub').textContent = VIEWS[next][1];
  document.body.dataset.view = next;
  if (next === 'overview') renderOverview();
  if (next === 'vault') loadVaults().catch((e) => notice(e.message));
}
rails.forEach((item) => item.addEventListener('click', () => setView(item.dataset.view)));
document.querySelectorAll('[data-goto]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.goto)));

function setCount(id, value) {
  const node = $(id); if (!node) return;
  const text = value === null || value === undefined || value === 0 ? '' : String(value);
  node.textContent = text; node.hidden = !text;
}

async function loadChats() {
  const { chats } = await api('/api/chats');
  lastChats = chats;
  setCount('rail-chats', chats.length);
  setCount('sidebar-count', chats.length);
  const root = $('chats'); root.replaceChildren();
  renderOverview();
  if (!chats.length) { root.append(el('p', 'meta', 'No chats yet. Start one here, or send a message in the terminal.')); return; }
  for (const chat of chats) {
    const button = el('button', 'chat');
    button.dataset.id = chat.id;
    button.append(el('strong', '', chat.title || 'Untitled'), el('span', 'meta', `${chat.project} · ${chat.messages} ${chat.messages === 1 ? 'message' : 'messages'}`));
    button.onclick = () => openChat(chat.id).catch((e) => notice(e.message));
    if (currentChat?.id === chat.id) button.classList.add('active');
    root.append(button);
  }
}

async function openChat(id) {
  const chat = await api('/api/chats/' + encodeURIComponent(id));
  currentChat = { id, projectId: lastChats.find((c) => c.id === id)?.projectId };
  $('empty').hidden = true;
  $('chat-title').textContent = chat.title;
  $('chat-meta').textContent = chat.project + ' · ' + chat.messages.length + (chat.messages.length === 1 ? ' message' : ' messages');
  $('share').hidden = false; $('export').hidden = false;
  $('export').href = '/api/chats/' + encodeURIComponent(id) + '/export';
  $('composer').hidden = false;
  $('composer-model').textContent = modelText(sessionInfo?.model, sessionInfo?.effort);
  $('live').hidden = true; $('steps').replaceChildren(); $('stream').textContent = '';
  $('approval').replaceChildren();
  document.querySelectorAll('.chat').forEach((button) => button.classList.toggle('active', button.dataset.id === id));
  $('context-box').hidden = !chat.projection;
  $('context').textContent = chat.projection ? JSON.stringify(chat.projection, null, 2) : '';
  const root = $('messages'); root.replaceChildren();
  for (const message of chat.messages) {
    if (!['user', 'assistant'].includes(message.role)) continue;
    const article = el('article', 'message ' + message.role);
    article.append(el('div', 'role', message.role === 'user' ? 'You' : 'APEX'));
    if (message.role === 'assistant') { const content = el('div', 'content'); content.innerHTML = renderMarkdown(message.content); article.append(content); }
    else article.append(el('div', 'content', message.content));
    if (message.usage) article.append(el('div', 'meta usage', `${message.usage.inputTokens ?? '?'} in / ${message.usage.outputTokens ?? '?'} out`));
    root.append(article);
  }
  $('thread').scrollTop = $('thread').scrollHeight;
  loadShares().catch(() => {});
}

const appendStream = (text) => { $('live').hidden = false; $('stream').append(document.createTextNode(text)); $('thread').scrollTop = $('thread').scrollHeight; };
const appendStep = (text, ok = true) => { $('live').hidden = false; $('steps').append(el('div', 'step ' + (ok ? 'ok' : 'fail'), text)); $('thread').scrollTop = $('thread').scrollHeight; };

$('composer').addEventListener('submit', (event) => { event.preventDefault(); sendMessage().catch((e) => { notice(e.message); finishTurn(); }); });
$('prompt').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('composer').requestSubmit(); } });

async function sendMessage() {
  if (running || !currentChat) return;
  const message = $('prompt').value.trim();
  if (!message) return;
  running = true; $('send').disabled = true; $('stop').hidden = false;
  $('steps').replaceChildren(); $('stream').textContent = ''; $('live').hidden = false; $('approval').replaceChildren(); notice('', false);
  $('prompt').value = '';
  const pending = el('article', 'message user'); pending.append(el('div', 'content', message)); $('messages').append(pending);
  $('thread').scrollTop = $('thread').scrollHeight;
  try {
    const { turnId } = await api('/api/chats/' + encodeURIComponent(currentChat.id) + '/message', { method: 'POST', body: JSON.stringify({ message }) });
    const source = new EventSource('/api/turns/' + turnId);
    turnSource = source;
    source.onmessage = (event) => {
      let data; try { data = JSON.parse(event.data); } catch { return; }
      handleTurn(data, turnId, source);
    };
    source.onerror = () => { if (!running) source.close(); };
  } catch (error) { notice(error.message); finishTurn(); }
}

function handleTurn(event, turnId, source) {
  if (event.type === 'delta' && event.partial) { appendStream(event.text); return; }
  if (event.type === 'tool') {
    const line = event.tool === 'run_shell' ? `Ran command · ${event.command || 'shell'} · exit ${event.exitCode ?? (event.ok ? 'ok' : 'failed')}`
      : ['patch_file', 'write_file'].includes(event.tool) ? `${event.ok ? 'Edited' : 'Edit failed ·'} ${event.path || 'file'}` : null;
    if (line) appendStep(line, Boolean(event.ok));
    return;
  }
  if (event.type === 'approval') return renderApproval(event, turnId);
  if (event.type === 'verification' && (event.checks || event.edits)) return appendStep(event.checks ? 'Checks: ' + event.statement : event.edits + ' edits · checks not run');
  if (event.type === 'error') return appendStep('APEX stopped: ' + event.message, false);
  if (event.type === 'done') {
    source.close(); finishTurn();
    setTimeout(() => { openChat(currentChat.id).catch(() => {}); loadChats().catch(() => {}); }, 150);
    return;
  }
  if (event.type === 'failed') { appendStep('APEX stopped: ' + event.error, false); source.close(); finishTurn(); }
}

function renderApproval(event, turnId) {
  const card = el('div', 'approval');
  card.append(el('strong', '', 'Allow ' + event.tool + '?'), el('pre', '', JSON.stringify(event.args, null, 2)));
  const row = el('div', 'row');
  const allow = el('button', 'btn small', 'Allow'), deny = el('button', 'btn ghost small', 'Deny');
  const answer = async (approved) => {
    allow.disabled = deny.disabled = true;
    try { await api('/api/turns/' + turnId + '/approve', { method: 'POST', body: JSON.stringify({ approvalId: event.id, approved }) }); card.remove(); }
    catch (error) { notice(error.message); }
  };
  allow.onclick = () => answer(true); deny.onclick = () => answer(false);
  row.append(allow, deny); card.append(row); $('approval').append(card);
}

function finishTurn() {
  running = false; $('send').disabled = false; $('stop').hidden = true;
  turnSource?.close(); turnSource = null;
}

$('new-chat').addEventListener('click', async () => {
  try {
    const chat = await api('/api/chats', { method: 'POST', body: JSON.stringify({ title: 'Portal chat' }) });
    await loadChats();
    await openChat(chat.id);
  } catch (error) { notice(error.message); }
});

$('stop').addEventListener('click', async () => {
  if (!turnSource) return;
  try { const id = turnSource.url.split('/').pop(); await api('/api/turns/' + id + '/cancel', { method: 'POST', body: '{}' }); } catch {}
  finishTurn();
});

$('share').addEventListener('click', async () => {
  if (!currentChat) return;
  try {
    const { url, expiresAt } = await api('/api/chats/' + encodeURIComponent(currentChat.id) + '/share', { method: 'POST', body: '{}' });
    const full = location.origin + url;
    await navigator.clipboard?.writeText(full).catch(() => {});
    $('chat-meta').textContent = `Shared link copied · expires ${new Date(expiresAt).toLocaleString()}`;
    notice('Share link created. Anyone with the link can read this chat until it expires.', false);
    await loadShares();
  } catch (e) { notice(e.message); }
});

async function loadShares() {
  if (!currentChat) return;
  const { shares } = await api('/api/shares');
  const mine = shares.filter((s) => s.sessionId === currentChat.id);
  $('shares-box').hidden = !mine.length;
  const root = $('shares'); root.replaceChildren();
  for (const share of mine) {
    const row = el('div', 'share-row');
    const link = location.origin + '/share/' + share.token;
    row.append(el('span', 'meta', `expires ${new Date(share.expiresAt).toLocaleString()}`));
    const copy = el('button', 'btn ghost small', 'Copy'); copy.onclick = () => navigator.clipboard?.writeText(link).catch(() => {});
    const revoke = el('button', 'btn ghost small', 'Revoke'); revoke.onclick = async () => { try { await api('/api/shares/' + share.token, { method: 'DELETE', body: '{}' }); notice('Share revoked.', false); await loadShares(); } catch (e) { notice(e.message); } };
    row.append(copy, revoke); root.append(row);
  }
}

$('logout').addEventListener('click', async () => { try { await api('/auth/logout', { method: 'POST', body: '{}' }); } catch {} location.href = '/'; });
$('invite').addEventListener('click', async () => {
  try {
    const { code, expiresAt } = await api('/api/invites', { method: 'POST', body: '{}' });
    await navigator.clipboard?.writeText(code).catch(() => {});
    notice(`Invite copied · expires ${new Date(expiresAt).toLocaleDateString()} · ${code}`, false);
  } catch (e) { notice(e.message); }
});

async function loadProviders() {
  const { providers } = await api('/api/providers');
  providerCache = providers;
  renderOverview();
  const ready = providers.filter((provider) => provider.configured).length;
  const local = providers.filter((provider) => provider.local).length;
  $('provider-summary').textContent = providers.length
    ? `${ready} ready · ${providers.length - ready} need a key · ${local} local · ${providers.length} in the catalog`
    : 'The provider catalog is empty.';
  const root = $('providers'); root.replaceChildren();
  for (const provider of providers) {
    const row = el('div', 'provider-line');
    const identity = el('div', 'provider-id');
    identity.append(el('strong', '', provider.name));
    if (provider.protocol && provider.protocol !== 'openai-compatible') identity.append(el('span', 'meta', provider.protocol));
    const state = el('span', 'provider-status');
    state.append(el('span', 'dot' + (provider.configured ? ' ready' : '')), el('span', '', provider.local ? 'local' : provider.configured ? provider.source : 'needs key'));
    const actions = el('div', 'provider-actions');
    if (!provider.local && provider.keyEnv) {
      const input = el('input'); input.type = 'password'; input.placeholder = provider.configured ? 'Replace key' : 'Paste key'; input.autocomplete = 'off'; input.setAttribute('aria-label', provider.name + ' API key');
      const save = el('button', 'btn ghost small', 'Save');
      save.onclick = async () => { try { await api('/api/keys', { method: 'POST', body: JSON.stringify({ provider: provider.id, key: input.value }) }); notice('Key saved for ' + provider.name + '.', false); input.value = ''; await loadProviders(); } catch (e) { notice(e.message); } };
      actions.append(input, save);
      if (provider.source === 'saved' || provider.source === 'environment') {
        const remove = el('button', 'btn ghost small', 'Remove');
        remove.onclick = async () => { try { await api('/api/keys', { method: 'DELETE', body: JSON.stringify({ provider: provider.id }) }); notice('Saved key removed for ' + provider.name + '.', false); await loadProviders(); } catch (e) { notice(e.message); } };
        actions.append(remove);
      }
    } else {
      actions.append(el('span', 'meta', provider.local ? 'no key needed' : 'no API key for this provider'));
    }
    row.append(identity, state, actions);
    root.append(row);
  }
}

$('check').addEventListener('click', async () => {
  $('check').disabled = true; notice('Checking configured provider endpoints…', false);
  try {
    const { results } = await api('/api/providers/check', { method: 'POST', body: '{}' });
    const root = $('checks'); root.replaceChildren();
    for (const result of results) root.append(el('code', '', `${result.id}: ${result.status}${result.detail ? ' (' + result.detail + ')' : ''}`));
    notice(results.filter((r) => r.status === 'ok').length + ' of ' + results.length + ' endpoints answered.', false);
  } catch (e) { notice(e.message); }
  finally { $('check').disabled = false; }
});

$('discover').addEventListener('click', async () => {
  $('discover').disabled = true; notice('Asking configured providers for their model lists…', false);
  try {
    const { models } = await api('/api/models', { method: 'POST', body: '{}' });
    const root = $('models'); root.replaceChildren();
    for (const model of models.slice(0, 200)) {
      const row = el('div', 'modelrow');
      row.append(el('code', '', model.id.replace(':', '/')), el('span', 'meta', model.context ? Math.round(model.context / 1000) + 'k context' : ''));
      root.append(row);
    }
    notice(models.length + ' models discovered.', false);
  } catch (e) { notice(e.message); }
  finally { $('discover').disabled = false; }
});

async function loadVaults() {
  const { projects } = await api('/api/vault');
  vaultCache = projects;
  renderOverview();
  const select = $('vault-project'); select.replaceChildren();
  for (const project of projects) { const option = el('option', '', project.name); option.value = project.id; select.append(option); }
  const has = projects.length > 0;
  $('vault-project-row').hidden = !has;
  $('vault-split').hidden = !has;
  $('vault-empty').hidden = has;
  if (has) await loadVaultFiles();
}

async function loadVaultFiles() {
  const project = $('vault-project').value;
  if (!project) return;
  const { files } = await api('/api/vault/files?project=' + encodeURIComponent(project));
  const root = $('vault-files'); root.replaceChildren();
  const open = async (file) => {
    try {
      const data = await api('/api/vault/files?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(file.path));
      $('vault-title').textContent = file.path;
      $('vault-title').dataset.path = file.path;
      $('vault-body').textContent = data.content;
      root.querySelectorAll('.noterow').forEach((node) => node.classList.toggle('active', node.dataset.path === file.path));
    } catch (e) { notice(e.message); }
  };
  for (const file of files) {
    const button = el('button', 'noterow');
    button.dataset.path = file.path;
    const size = file.bytes < 1024 ? file.bytes + ' B' : Math.round(file.bytes / 1024) + ' KB';
    button.append(el('strong', '', file.path), el('span', 'meta', size));
    button.onclick = () => open(file);
    root.append(button);
  }
  if (!files.length) { root.append(el('p', 'meta', 'This vault has no notes yet.')); $('vault-title').textContent = 'No notes yet'; $('vault-body').textContent = ''; }
  else {
    const current = $('vault-title').dataset.path;
    if (!current || !files.some((file) => file.path === current)) await open(files[0]);
    else await open(files.find((file) => file.path === current));
  }
  $('vault-export').hidden = false;
  $('vault-export').href = '/api/vault/export?project=' + encodeURIComponent(project);
}

$('vault-project').addEventListener('change', () => loadVaultFiles().catch((e) => notice(e.message)));
$('vault-import').addEventListener('change', async (event) => {
  const file = event.target.files?.[0]; if (!file || !$('vault-project').value) return;
  try {
    const bundle = JSON.parse(await file.text());
    const result = await api('/api/vault/import', { method: 'POST', body: JSON.stringify({ projectId: $('vault-project').value, bundle }) });
    notice('Imported ' + result.imported + ' notes.', false);
    await loadVaultFiles();
  } catch (e) { notice(e.message); }
});

$('tui-open').addEventListener('click', async () => {
  try {
    const projectId = currentChat?.projectId || lastChats[0]?.projectId;
    if (!projectId) throw Error('Create a chat first so the TUI has a project.');
    const { url } = await api('/api/tui/open', { method: 'POST', body: JSON.stringify({ projectId }) });
    $('tui').src = url; $('tui').hidden = false; $('tui-stop').hidden = false;
    notice('Live TUI opened read-only. It starts a new terminal session.', false);
  } catch (e) { notice(e.message); }
});
$('tui-stop').addEventListener('click', async () => {
  try { await api('/api/tui/stop', { method: 'POST', body: '{}' }); } catch {}
  $('tui').hidden = true; $('tui').src = 'about:blank'; $('tui-stop').hidden = true;
});

function timeAgo(iso) {
  const then = Date.parse(iso || '');
  if (!Number.isFinite(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.round(hours / 24);
  return days < 30 ? days + (days === 1 ? ' day ago' : ' days ago') : new Date(then).toLocaleDateString();
}

function statTile(label, value, note) {
  const tile = el('div', 'metric');
  tile.append(el('span', 'metric-label', label), el('span', 'metric-value', String(value ?? 0)));
  if (note) tile.append(el('span', 'metric-note', note));
  return tile;
}

function renderOverview() {
  const metrics = $('metrics');
  if (!metrics) return;
  const messages = lastChats.reduce((total, chat) => total + (chat.messages || 0), 0);
  const projects = new Set(lastChats.map((chat) => chat.projectId)).size;
  const ready = providerCache.filter((provider) => provider.configured).length;
  metrics.replaceChildren(
    statTile('Chats', lastChats.length, lastChats.length ? 'Updated ' + timeAgo(lastChats[0].updatedAt) : 'None yet'),
    statTile('Messages', messages, lastChats.length ? 'Across ' + lastChats.length + (lastChats.length === 1 ? ' chat' : ' chats') : 'Nothing sent yet'),
    statTile('Projects', projects, projects === 1 ? 'One project' : 'Projects with chats'),
    statTile('Providers ready', ready, providerCache.length ? 'of ' + providerCache.length + ' in the catalog' : 'Checking the catalog')
  );

  const kv = $('session-kv');
  if (kv) kv.replaceChildren();
  if (kv) {
    const rows = [
      ['Model', sessionInfo?.model ? String(sessionInfo.model).replace(':', '/') : 'not set'],
      ['Effort', sessionInfo?.effort || 'auto'],
      ['Mode', sessionInfo?.mode || 'build'],
      ['Account', sessionInfo?.user?.owner ? 'owner' : 'member']
    ];
    for (const [label, value] of rows) {
      const row = el('div', 'kv-row');
      row.append(el('dt', '', label), el('dd', '', value));
      kv.append(row);
    }
  }

  const recent = $('recent');
  if (recent) {
    recent.replaceChildren();
    if (!lastChats.length) {
      const empty = el('div', 'table-empty');
      empty.append(el('p', '', 'No chats yet.'), el('p', 'meta', 'Start one with New chat, or send a message in the terminal. Saved chats appear here. '));
      recent.append(empty);
    } else {
      const head = el('div', 'table-row table-head');
      for (const label of ['Chat', 'Project', 'Messages', 'Updated']) head.append(el('span', '', label));
      recent.append(head);
      for (const chat of lastChats.slice(0, 6)) {
        const row = el('button', 'table-row table-link');
        row.type = 'button';
        row.append(el('span', 'cell-title', chat.title || 'Untitled'), el('span', 'cell-dim', chat.project || ''), el('span', 'cell-num', String(chat.messages || 0)), el('span', 'cell-dim', timeAgo(chat.updatedAt) || 'unknown'));
        row.onclick = () => { setView('chats'); openChat(chat.id).catch((error) => notice(error.message)); };
        recent.append(row);
      }
    }
  }

  const providerList = $('overview-providers');
  if (providerList) {
    providerList.replaceChildren();
    const shown = providerCache.slice(0, 6);
    if (!shown.length) providerList.append(el('li', 'meta', 'Reading the provider catalog…'));
    for (const provider of shown) {
      const item = el('li', 'provider-row');
      const name = el('span', 'provider-name', provider.name);
      const state = el('span', 'provider-state');
      state.append(el('span', 'dot' + (provider.configured ? ' ready' : '')), el('span', '', provider.local ? 'local' : provider.configured ? provider.source : 'needs key'));
      item.append(name, state);
      providerList.append(item);
    }
    if (providerCache.length > shown.length) providerList.append(el('li', 'provider-more', '+' + (providerCache.length - shown.length) + ' more in Providers'));
  }

  const vaultCard = $('overview-vault-card'), vaultNote = $('overview-vault');
  if (vaultCard) vaultCard.hidden = !sessionInfo?.user?.owner;
  if (vaultNote) {
    if (vaultCache === null) vaultNote.textContent = 'Checking for project vaults…';
    else if (!vaultCache.length) vaultNote.textContent = 'No project has a vault yet. Run /vault in the terminal to create one.';
    else vaultNote.textContent = vaultCache.length + (vaultCache.length === 1 ? ' project with a vault · ' : ' projects with vaults · ') + vaultCache.map((project) => project.name).slice(0, 3).join(', ');
  }
}

(async () => {
  try {
    sessionInfo = await api('/api/session');
    csrf = sessionInfo.csrf;
    $('who').textContent = sessionInfo.user.email;
    $('invite').hidden = !sessionInfo.user.owner;
    $('tab-btn-vault').hidden = !sessionInfo.user.owner;
    $('topbar-model').textContent = modelText(sessionInfo.model, sessionInfo.effort);
    renderOverview();
    if (sessionInfo.user.owner) loadVaults().catch(() => {});
    else vaultCache = [];
    await Promise.all([loadChats(), loadProviders()]);
    setView('overview');
  } catch (e) { notice(e.message); }
})();
