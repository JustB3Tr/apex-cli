const $ = (id) => document.getElementById(id);
const notice = (text, bad = true) => { $('notice').textContent = text || ''; $('notice').className = bad ? 'error' : 'ok'; };
let csrf = '', currentChat = null, lastChats = [];

async function api(path, options = {}) {
  const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}) };
  if (csrf && options.method && options.method !== 'GET') headers['x-csrf'] = csrf;
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) { location.href = '/'; throw Error('Signed out'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || 'HTTP ' + response.status);
  return data;
}

const esc = (value) => String(value ?? '');
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };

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
  if (!chats.length) { root.append(el('p', 'meta', 'No saved chats yet. Open the terminal and send a message.')); return; }
  for (const chat of chats) {
    const button = el('button', 'chat');
    button.append(el('strong', '', chat.title || 'Untitled'), el('span', 'meta', `${chat.project} · ${chat.messages} messages`));
    button.onclick = () => openChat(chat.id).catch((e) => notice(e.message));
    root.append(button);
  }
}

async function openChat(id) {
  const chat = await api('/api/chats/' + encodeURIComponent(id));
  currentChat = { id, projectId: lastChats.find((c) => c.id === id)?.projectId };
  $('chat-title').textContent = chat.title;
  $('chat-meta').textContent = chat.project + ' · ' + chat.messages.length + ' messages';
  $('share').hidden = false; $('export').hidden = false;
  $('export').href = '/api/chats/' + encodeURIComponent(id) + '/export';
  $('context-box').hidden = !chat.projection;
  $('context').textContent = chat.projection ? JSON.stringify(chat.projection, null, 2) : '';
  const root = $('messages'); root.replaceChildren();
  for (const message of chat.messages) {
    if (!['user', 'assistant'].includes(message.role)) continue;
    const article = el('article', 'message ' + message.role);
    article.append(el('div', 'role', message.role === 'user' ? 'You' : 'APEX'));
    article.append(el('div', 'content', message.content));
    if (message.usage) article.append(el('div', 'meta', `${message.usage.inputTokens ?? '?'} in / ${message.usage.outputTokens ?? '?'} out`));
    root.append(article);
  }
}

$('share').addEventListener('click', async () => {
  if (!currentChat) return;
  try {
    const { url } = await api('/api/chats/' + encodeURIComponent(currentChat.id) + '/share', { method: 'POST', body: '{}' });
    const full = location.origin + url;
    await navigator.clipboard?.writeText(full).catch(() => {});
    $('chat-meta').textContent = 'Shared link copied: ' + full;
    notice('Share link created. Anyone with the link can read this chat.', false);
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
    if (!provider.local) {
      const input = el('input'); input.type = 'password'; input.placeholder = provider.configured ? 'Replace key' : 'Paste key'; input.autocomplete = 'off';
      const save = el('button', 'btn small', 'Save');
      save.onclick = async () => { try { await api('/api/keys', { method: 'POST', body: JSON.stringify({ provider: provider.id, key: input.value }) }); notice('Key saved for ' + provider.name + '.', false); input.value = ''; await loadProviders(); } catch (e) { notice(e.message); } };
      const remove = el('button', 'btn ghost small', 'Remove');
      remove.onclick = async () => { try { await api('/api/keys', { method: 'DELETE', body: JSON.stringify({ provider: provider.id }) }); notice('Saved key removed for ' + provider.name + '.', false); await loadProviders(); } catch (e) { notice(e.message); } };
      row.append(input, save, remove);
    }
    root.append(row);
  }
}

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
  if (projects.length) await loadVaultFiles();
  else $('vault-files').replaceChildren(el('p', 'meta', 'No project has a vault yet. Run /vault in the terminal.'));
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
    notice('Live TUI opened read-only.', false);
  } catch (e) { notice(e.message); }
});
$('tui-stop').addEventListener('click', async () => {
  try { await api('/api/tui/stop', { method: 'POST', body: '{}' }); } catch {}
  $('tui').hidden = true; $('tui').src = 'about:blank'; $('tui-stop').hidden = true;
});

(async () => {
  try {
    const session = await api('/api/session');
    csrf = session.csrf;
    $('who').textContent = session.user.email + ' · ' + session.user.provider;
    await Promise.all([loadChats(), loadProviders()]);
  } catch (e) { notice(e.message); }
})();
