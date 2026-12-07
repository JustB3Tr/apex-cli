const $ = (id) => document.getElementById(id);
const notice = (text, bad = true) => { $('notice').textContent = text || ''; $('notice').className = bad ? 'error' : 'ok'; };
let csrf = '', currentChat = null, lastChats = [], sessionInfo = null, turnSource = null, running = false;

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

const tabs = [...document.querySelectorAll('.tab')];
tabs.forEach((tab) => tab.addEventListener('click', () => {
  tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
  for (const panel of document.querySelectorAll('.panel')) panel.hidden = panel.id !== 'tab-' + tab.dataset.tab;
  if (tab.dataset.tab === 'vault') loadVaults().catch((e) => notice(e.message));
}));

async function loadChats() {
  const { chats } = await api('/api/chats');
  lastChats = chats;
  const root = $('chats'); root.replaceChildren();
  if (!chats.length) { root.append(el('p', 'meta', 'No chats yet. Start one here, or send a message in the terminal.')); return; }
  for (const chat of chats) {
    const button = el('button', 'chat');
    button.dataset.id = chat.id;
    button.append(el('strong', '', chat.title || 'Untitled'), el('span', 'meta', `${chat.project} · ${chat.messages} messages`));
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
  $('chat-meta').textContent = chat.project + ' · ' + chat.messages.length + ' messages';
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
  const root = $('providers'); root.replaceChildren();
  for (const provider of providers) {
    const row = el('div', 'keyrow');
    const left = el('div', 'grow');
    left.append(el('strong', '', provider.name), el('span', 'meta', `${provider.local ? 'local' : provider.configured ? 'key ' + provider.source : 'key needed'} · ${provider.protocol}`));
    row.append(left);
    if (!provider.local && provider.keyEnv) {
      const input = el('input'); input.type = 'password'; input.placeholder = provider.configured ? 'Replace key' : 'Paste key'; input.autocomplete = 'off';
      const save = el('button', 'btn small', 'Save');
      save.onclick = async () => { try { await api('/api/keys', { method: 'POST', body: JSON.stringify({ provider: provider.id, key: input.value }) }); notice('Key saved for ' + provider.name + '.', false); input.value = ''; await loadProviders(); } catch (e) { notice(e.message); } };
      const remove = el('button', 'btn ghost small', 'Remove');
      remove.onclick = async () => { try { await api('/api/keys', { method: 'DELETE', body: JSON.stringify({ provider: provider.id }) }); notice('Saved key removed for ' + provider.name + '.', false); await loadProviders(); } catch (e) { notice(e.message); } };
      row.append(input, save, remove);
    } else if (!provider.keyEnv && !provider.local) {
      left.append(el('span', 'meta', 'no API key supported here'));
    }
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
  for (const file of files) {
    const button = el('button', 'chat'); button.append(el('strong', '', file.path), el('span', 'meta', Math.round(file.bytes / 1024) + ' KB'));
    button.onclick = async () => {
      try {
        const data = await api('/api/vault/files?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(file.path));
        $('vault-title').textContent = file.path; $('vault-body').textContent = data.content;
      } catch (e) { notice(e.message); }
    };
    root.append(button);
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

(async () => {
  try {
    sessionInfo = await api('/api/session');
    csrf = sessionInfo.csrf;
    $('who').textContent = sessionInfo.user.email + ' · ' + sessionInfo.user.provider;
    $('invite').hidden = !sessionInfo.user.owner;
    await Promise.all([loadChats(), loadProviders()]);
  } catch (e) { notice(e.message); }
})();
