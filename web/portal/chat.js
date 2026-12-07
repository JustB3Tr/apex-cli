'use strict';

/* APEX chat app: one column, two capabilities, receipts for the work. */

(() => {
  const $ = (id) => document.getElementById(id);

  const els = {
    root: $('chat-app'),
    sidebar: $('sidebar'),
    scrim: $('scrim'),
    menu: $('menu'),
    convList: $('conv-list'),
    newChat: $('new-chat'),
    accountEmail: $('account-email'),
    signout: $('signout'),
    title: $('conv-title'),
    pill: $('model-pill'),
    signin: $('signin'),
    signinForm: $('signin-form'),
    signinEmail: $('signin-email'),
    signinPassword: $('signin-password'),
    signinError: $('signin-error'),
    signinSubmit: $('signin-submit'),
    signinCreate: $('signin-create'),
    pane: $('pane'),
    thread: $('thread'),
    empty: $('empty'),
    emptyKicker: $('empty-kicker'),
    emptyTitle: $('empty-title'),
    suggestions: $('suggestions'),
    turns: $('turns'),
    notice: $('notice'),
    tabChat: $('tab-chat'),
    tabAgent: $('tab-agent'),
    hint: $('hint'),
    compose: $('compose'),
    composer: $('composer'),
    status: $('status'),
    stop: $('stop'),
    send: $('send'),
  };

  const HINTS = {
    chat: 'Answers from your project. Search and approved commands, no file edits.',
    agent: 'Full work. Edits files, runs commands, keeps the receipts.',
  };

  const SUGGESTIONS = {
    chat: [
      'What does this project do',
      'Where does the portal serve the chat app',
      'How do I run the test suite',
      'Which npm scripts exist',
    ],
    agent: [
      'Add a test for the newest portal route',
      'Fix the failing test and run it',
      'Update the docs to match the code',
      'Remove an unused helper in this module',
    ],
  };

  const state = {
    session: null,
    chats: [],
    chat: null,
    mode: 'chat',
    running: false,
    pendingApprovals: 0,
    turn: null,
    source: null,
  };

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }

  /* ---------- small helpers ---------- */

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const compact = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  const formatNumber = (value) => new Intl.NumberFormat('en-US').format(value);

  function money(value) {
    if (!Number.isFinite(value)) return '';
    if (value === 0) return '$0';
    if (value > 0 && value < 0.0001) return '<$0.0001';
    const digits = value >= 1 ? 2 : 4;
    return '$' + value.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
  }

  function duration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    if (ms < 1000) return Math.round(ms) + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + 's';
    return (ms / 60000).toFixed(1) + 'm';
  }

  function plural(count, word) {
    return count + ' ' + word + (count === 1 ? '' : 's');
  }

  function parseJson(text) {
    if (typeof text !== 'string') return null;
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  /* ---------- api ---------- */

  async function api(path, { method = 'GET', body, signal } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && state.session && state.session.csrf) headers['x-csrf'] = state.session.csrf;
    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        credentials: 'same-origin',
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      throw new ApiError('The portal did not answer. Is it still running', 0);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) showSignin();
      throw new ApiError(data.error || 'HTTP ' + response.status, response.status);
    }
    return data;
  }

  /* ---------- notices and composer state ---------- */

  function setNotice(text, isError = true) {
    els.notice.textContent = text || '';
    els.notice.hidden = !text;
    els.notice.classList.toggle('is-error', Boolean(text) && Boolean(isError));
    if (text) scrollToBottom();
  }

  const showError = (error) => setNotice((error && error.message) || String(error), true);

  function syncComposer() {
    els.send.disabled = state.running || state.pendingApprovals > 0;
    els.stop.hidden = !state.running;
    els.status.textContent = state.pendingApprovals > 0 ? 'Waiting for your approval' : '';
    els.composer.setAttribute('aria-busy', state.running ? 'true' : 'false');
  }

  function growComposer() {
    const field = els.composer;
    field.style.height = 'auto';
    const max = parseFloat(window.getComputedStyle(field).maxHeight);
    const limit = Number.isFinite(max) ? max : 176;
    field.style.height = Math.min(field.scrollHeight, limit) + 'px';
    field.style.overflowY = field.scrollHeight > limit ? 'auto' : 'hidden';
  }

  function scrollToBottom(force = false) {
    const box = els.thread;
    if (force || box.scrollHeight - box.scrollTop - box.clientHeight < 96) box.scrollTop = box.scrollHeight;
  }

  /* ---------- rendering: text ---------- */

  function appendInline(target, text) {
    for (const [index, chunk] of text.split(/`([^`\n]+)`/).entries()) {
      if (!chunk) continue;
      if (index % 2 === 1) {
        const code = el('code', '', chunk);
        target.append(code);
      } else {
        target.append(document.createTextNode(chunk));
      }
    }
  }

  function renderRich(target, text) {
    const parts = String(text == null ? '' : text).split('```');
    parts.forEach((part, index) => {
      if (index % 2 === 1) {
        const body = part.replace(/^[A-Za-z0-9_+#.-]*\r?\n/, '').replace(/\s+$/, '');
        const pre = el('pre');
        pre.append(el('code', '', body));
        target.append(pre);
        return;
      }
      if (!part.trim()) return;
      let prose = part;
      if (index > 0) prose = prose.replace(/^[ \t]*(\r?\n)+/, '');
      if (index < parts.length - 1) prose = prose.replace(/(\r?\n)+[ \t]*$/, '');
      if (!prose.trim()) return;
      const paragraph = el('div', 'prose');
      appendInline(paragraph, prose);
      target.append(paragraph);
    });
  }

  /* ---------- rendering: turns ---------- */

  function userTurn(text) {
    const article = el('article', 'turn turn-user');
    article.append(el('div', 'bubble', text));
    return article;
  }

  function assistantTurn() {
    const article = el('article', 'turn turn-assistant');
    const answer = el('div', 'answer');
    const ledger = el('div', 'ledger');
    const activity = el('p', 'activity');
    const verify = el('p', 'verify');
    const usage = el('p', 'turn-usage');
    ledger.hidden = true;
    activity.hidden = true;
    verify.hidden = true;
    usage.hidden = true;
    article.append(answer, ledger, activity, verify, usage);
    return { article, answer, ledger, activity, verify, usage };
  }

  function receipt(info) {
    const row = el('div', 'receipt');
    row.append(el('span', 'receipt-tool', info.tool || 'tool'));
    const argument = info.command || info.path;
    if (argument) {
      const node = el('span', 'receipt-arg', compact(argument));
      node.title = compact(argument);
      row.append(node);
    }
    if (Number.isFinite(info.exitCode)) {
      row.append(el('span', 'receipt-exit' + (info.exitCode === 0 ? '' : ' is-error'), 'exit ' + info.exitCode));
    } else if (info.ok === false) {
      row.append(el('span', 'receipt-exit is-error', 'failed'));
    }
    const time = duration(info.durationMs);
    if (time) row.append(el('span', 'receipt-dur', time));
    return row;
  }

  function errorStrip(message, retry) {
    const card = el('div', 'strip is-error');
    card.append(el('p', 'strip-message', message));
    if (retry) {
      const row = el('div', 'strip-actions');
      const button = el('button', 'btn ghost', 'Retry');
      button.type = 'button';
      button.addEventListener('click', () => {
        card.remove();
        retry();
      });
      row.append(button);
      card.append(row);
    }
    return card;
  }

  function usageText(usage) {
    if (!usage || !usage.seen) return '';
    const parts = [];
    if (Number.isFinite(usage.input)) parts.push(formatNumber(usage.input) + ' in');
    if (Number.isFinite(usage.output)) parts.push(formatNumber(usage.output) + ' out');
    if (usage.costKnown && Number.isFinite(usage.cost)) {
      const cost = money(usage.cost);
      if (cost) parts.push(cost);
    }
    return parts.join(' · ');
  }

  function emptyUsage() {
    return { seen: 0, input: 0, output: 0, cost: 0, costKnown: true };
  }

  function addUsage(usage, event) {
    usage.seen += 1;
    if (Number.isFinite(event.inputTokens)) usage.input += event.inputTokens;
    if (Number.isFinite(event.outputTokens)) usage.output += event.outputTokens;
    if (Number.isFinite(event.cost)) usage.cost += event.cost;
    else if (event.cost === null) usage.costKnown = false;
    return usage;
  }

  function setUsageLine(turn, usage) {
    const text = usageText(usage);
    turn.usage.textContent = text;
    turn.usage.hidden = !text;
    turn.article.append(turn.usage);
  }

  function isRuntimeNotice(text) {
    return typeof text === 'string' && /^\[APEX [^\]]*notice\]/i.test(text.trim());
  }

  function historyReceipt(content) {
    const parsed = parseJson(content);
    if (!parsed) return null;
    const exitCode = Number.isFinite(parsed.exitCode) ? parsed.exitCode : null;
    if (exitCode === null && !parsed.error && !parsed.tool) return null;
    return receipt({
      tool: typeof parsed.tool === 'string' ? parsed.tool : 'tool result',
      command: typeof parsed.command === 'string' ? parsed.command : null,
      path: typeof parsed.path === 'string' ? parsed.path : null,
      exitCode,
      ok: parsed.error ? false : undefined,
      durationMs: Number.isFinite(parsed.durationMs) ? parsed.durationMs : null,
    });
  }

  function renderHistory(messages) {
    els.turns.replaceChildren();
    let lastAssistant = null;
    for (const message of messages || []) {
      if (!message || typeof message !== 'object') continue;
      if (message.role === 'user') {
        if (isRuntimeNotice(message.content)) continue;
        lastAssistant = null;
        els.turns.append(userTurn(message.content || ''));
        continue;
      }
      if (message.role === 'assistant') {
        const content = typeof message.content === 'string' ? message.content : '';
        if (message.error) {
          els.turns.append(errorStrip(content || 'The turn failed'));
          lastAssistant = null;
        } else if (content.trim()) {
          lastAssistant = assistantTurn();
          renderRich(lastAssistant.answer, content);
          els.turns.append(lastAssistant.article);
          if (message.usage) {
            const usage = emptyUsage();
            addUsage(usage, message.usage);
            setUsageLine(lastAssistant, usage);
          }
        }
        continue;
      }
      if (message.role === 'tool' && lastAssistant) {
        const line = historyReceipt(message.content);
        if (line) {
          lastAssistant.ledger.hidden = false;
          lastAssistant.ledger.append(line);
        }
      }
    }
    refreshEmpty();
  }

  /* ---------- empty state ---------- */

  function refreshEmpty() {
    els.empty.hidden = els.turns.childElementCount > 0;
    const project = (state.chat && state.chat.project) || (state.chats[0] && state.chats[0].project) || null;
    els.emptyKicker.textContent = project ? 'project · ' + project : 'no project yet';
    els.emptyTitle.textContent = state.mode === 'agent' ? 'Start a task in this project' : 'Ask about this project';
  }

  function renderSuggestions() {
    els.suggestions.replaceChildren();
    for (const text of SUGGESTIONS[state.mode]) {
      const item = document.createElement('li');
      const button = el('button', 'suggestion');
      button.type = 'button';
      button.append(el('span', 'text', text));
      button.addEventListener('click', () => {
        els.composer.value = text;
        growComposer();
        els.composer.focus();
      });
      item.append(button);
      els.suggestions.append(item);
    }
  }

  /* ---------- mode ---------- */

  const modeKey = (id) => 'apex.chat.mode:' + id;

  function saveMode(id, mode) {
    try {
      window.localStorage.setItem(modeKey(id), mode);
    } catch {
      /* storage can be unavailable; the tab still works for this page */
    }
  }

  function readMode(id) {
    try {
      return window.localStorage.getItem(modeKey(id)) === 'agent' ? 'agent' : 'chat';
    } catch {
      return 'chat';
    }
  }

  function setMode(mode, { persist = true } = {}) {
    state.mode = mode === 'agent' ? 'agent' : 'chat';
    const agent = state.mode === 'agent';
    els.tabChat.setAttribute('aria-selected', String(!agent));
    els.tabAgent.setAttribute('aria-selected', String(agent));
    els.tabChat.tabIndex = agent ? -1 : 0;
    els.tabAgent.tabIndex = agent ? 0 : -1;
    document.documentElement.dataset.tab = state.mode;
    els.hint.textContent = HINTS[state.mode];
    els.composer.placeholder = agent ? 'Describe the task' : 'Ask about the project';
    renderSuggestions();
    refreshEmpty();
    if (persist && state.chat) saveMode(state.chat.id, state.mode);
  }

  /* ---------- sidebar ---------- */

  function renderSidebar() {
    els.convList.replaceChildren();
    if (!state.chats.length) {
      els.convList.append(el('p', 'conv-empty', 'No conversations yet. Chats from the terminal appear here too.'));
      return;
    }
    const groups = new Map();
    for (const chat of state.chats) {
      const key = chat.project || 'This project';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(chat);
    }
    for (const [project, chats] of groups) {
      const group = el('div', 'conv-group');
      group.append(el('p', 'conv-group-label', project));
      for (const chat of chats) {
        const title = chat.title || 'Untitled';
        const row = el('button', 'conv-row');
        row.type = 'button';
        row.title = title;
        row.append(el('span', 'label', title));
        if (state.chat && state.chat.id === chat.id) row.setAttribute('aria-current', 'true');
        row.addEventListener('click', () => {
          closeDrawer();
          openChat(chat.id).catch(showError);
        });
        group.append(row);
      }
      els.convList.append(group);
    }
  }

  async function loadChats() {
    const data = await api('/api/chats');
    state.chats = Array.isArray(data.chats) ? data.chats : [];
    renderSidebar();
    refreshEmpty();
  }

  /* ---------- conversations ---------- */

  function titleFrom(text) {
    const line = String(text || '').split('\n').map((part) => part.trim()).find(Boolean);
    return (line || 'New chat').slice(0, 72);
  }

  async function ensureChat(firstMessage, mode) {
    if (state.chat) return state.chat;
    const projects = state.chats.filter((chat) => chat.projectId);
    const projectId = projects.length ? projects[0].projectId : undefined;
    const body = { title: titleFrom(firstMessage) };
    if (projectId) body.projectId = projectId;
    const created = await api('/api/chats', { method: 'POST', body });
    state.chat = {
      id: created.id,
      title: created.title,
      project: created.project,
      projectId: created.projectId,
    };
    els.title.textContent = created.title || 'New chat';
    saveMode(created.id, mode === 'agent' ? 'agent' : 'chat');
    await loadChats().catch(() => {});
    refreshEmpty();
    return state.chat;
  }

  async function openChat(id) {
    if (state.running) {
      setNotice('Stop the running turn before opening another conversation');
      return;
    }
    const chat = await api('/api/chats/' + encodeURIComponent(id));
    const known = state.chats.find((row) => row.id === id);
    state.chat = {
      id,
      title: chat.title,
      project: chat.project,
      projectId: known ? known.projectId : undefined,
    };
    els.title.textContent = chat.title || 'Chat';
    setNotice('');
    renderSidebar();
    renderHistory(chat.messages || []);
    setMode(readMode(id), { persist: false });
    refreshEmpty();
    els.composer.focus();
    scrollToBottom(true);
  }

  async function newChat() {
    if (state.running) {
      setNotice('Stop the running turn before starting another conversation');
      return;
    }
    // A conversation is created with its first message, so the sidebar row carries
    // a real title: POST /api/chats only accepts a title, there is no rename route.
    state.chat = null;
    els.title.textContent = 'New chat';
    setNotice('');
    els.turns.replaceChildren();
    setMode('chat', { persist: false });
    refreshEmpty();
    renderSidebar();
    els.composer.focus();
  }

  /* ---------- sending ---------- */

  async function sendText(rawText, mode) {
    const message = String(rawText == null ? '' : rawText).trim();
    if (!message || state.running || state.pendingApprovals > 0) return;
    setNotice('');
    els.composer.value = '';
    growComposer();

    const user = userTurn(message);
    els.turns.append(user);
    refreshEmpty();
    state.running = true;
    syncComposer();
    scrollToBottom(true);

    try {
      const chat = await ensureChat(message, mode);
      const created = await api('/api/chats/' + encodeURIComponent(chat.id) + '/message', {
        method: 'POST',
        body: { message, mode },
      });
      if (!created || !created.turnId) throw new ApiError('The portal did not return a turn id', 0);
      const turn = assistantTurn();
      els.turns.append(turn.article);
      const context = {
        turnId: created.turnId,
        chatId: chat.id,
        text: message,
        mode,
        turn,
        source: null,
        closed: false,
        opens: 0,
        errors: 0,
        replaying: false,
        messageIds: new Set(),
        answered: new Set(),
        cards: [],
        usage: emptyUsage(),
      };
      state.turn = context;
      scrollToBottom(true);
      openStream(context);
    } catch (error) {
      user.remove();
      els.composer.value = message;
      growComposer();
      els.composer.focus();
      setNotice((error && error.message) || String(error), true);
      state.running = false;
      syncComposer();
      refreshEmpty();
    }
  }

  function submitComposer() {
    if (state.running || state.pendingApprovals > 0) return;
    const text = els.composer.value.trim();
    if (!text) return;
    sendText(text, state.mode);
  }

  function openStream(context) {
    let source;
    try {
      source = new EventSource('/api/turns/' + encodeURIComponent(context.turnId));
    } catch (error) {
      finishStream(context, (error && error.message) || 'The stream did not open');
      return;
    }
    context.source = source;
    state.source = source;
    source.onopen = () => {
      context.opens += 1;
      if (context.opens > 1) context.replaying = true;
    };
    source.onmessage = (packet) => {
      let event;
      try {
        event = JSON.parse(packet.data);
      } catch {
        return;
      }
      if (!event || typeof event.type !== 'string') return;
      if (context.replaying && event.type !== 'done' && event.type !== 'failed') return;
      handleEvent(event, context);
    };
    source.onerror = () => {
      if (context.closed) return;
      context.errors += 1;
      if (context.errors > 6) finishStream(context, 'The stream stopped');
    };
  }

  function finishStream(context, message) {
    if (context.closed) return;
    context.turn.article.append(errorStrip(message, () => sendText(context.text, context.mode)));
    finalize(context);
  }

  function handleEvent(event, context) {
    switch (event.type) {
      case 'message':
        return onMessage(event, context);
      case 'activity':
        return onActivity(event, context);
      case 'tool':
        return onTool(event, context);
      case 'approval':
        return onApproval(event, context);
      case 'usage':
        return onUsage(event, context);
      case 'verification':
        return onVerification(event, context);
      case 'error':
        return onRuntimeError(event, context);
      case 'done':
        return onDone(event, context);
      case 'failed':
        return onFailed(event, context);
      default:
        return undefined;
    }
  }

  function onMessage(event, context) {
    const message = event.message;
    if (!message || message.role !== 'assistant') return;
    if (typeof message.id === 'string') {
      if (context.messageIds.has(message.id)) return;
      context.messageIds.add(message.id);
    }
    const content = typeof message.content === 'string' ? message.content : '';
    if (!content.trim()) return;
    renderRich(context.turn.answer, content);
    scrollToBottom();
  }

  function onActivity(event, context) {
    context.turn.activity.textContent = String(event.label || 'Working');
    context.turn.activity.hidden = false;
    context.turn.article.append(context.turn.activity);
    scrollToBottom();
  }

  function onTool(event, context) {
    context.turn.ledger.hidden = false;
    context.turn.ledger.append(receipt({
      tool: event.tool,
      command: event.command,
      path: event.path,
      exitCode: Number.isFinite(event.exitCode) ? event.exitCode : null,
      ok: event.ok,
      durationMs: Number.isFinite(event.durationMs) ? event.durationMs : null,
    }));
    scrollToBottom();
  }

  function onUsage(event, context) {
    addUsage(context.usage, event);
  }

  function onVerification(event, context) {
    const parts = [];
    if (Number.isFinite(event.checks)) parts.push(plural(event.checks, 'check'));
    if (Number.isFinite(event.edits)) parts.push(plural(event.edits, 'edit'));
    if (!parts.length) return;
    context.turn.verify.textContent = parts.join(' · ');
    if (typeof event.statement === 'string') context.turn.verify.title = event.statement;
    context.turn.verify.hidden = false;
    context.turn.article.append(context.turn.verify);
    scrollToBottom();
  }

  function onApproval(event, context) {
    if (context.answered.has(event.id)) return;
    context.turn.activity.hidden = true;
    const card = el('div', 'approval');
    const head = el('div', 'approval-head');
    head.append(el('span', 'approval-tool', event.tool || 'tool'), el('span', 'approval-note', 'needs your approval'));
    const args = el('pre');
    const source = event.args === undefined ? {} : event.args;
    args.textContent = typeof source === 'string' ? source : JSON.stringify(source, null, 2);
    const actions = el('div', 'approval-actions');
    const allow = el('button', 'btn primary', 'Allow');
    const deny = el('button', 'btn ghost', 'Deny');
    allow.type = 'button';
    deny.type = 'button';
    actions.append(allow, deny);
    card.append(head, args, actions);

    const entry = { settled: false };
    entry.settle = (label) => {
      entry.settled = true;
      allow.disabled = true;
      deny.disabled = true;
      card.replaceChildren(head, args, el('p', 'approval-outcome', label));
      state.pendingApprovals = Math.max(0, state.pendingApprovals - 1);
      syncComposer();
    };
    context.cards.push(entry);

    const respond = async (approved) => {
      allow.disabled = true;
      deny.disabled = true;
      try {
        await api('/api/turns/' + encodeURIComponent(context.turnId) + '/approve', {
          method: 'POST',
          body: { approvalId: event.id, approved },
        });
        context.answered.add(event.id);
        entry.settle(approved ? 'Allowed' : 'Denied');
      } catch (error) {
        allow.disabled = false;
        deny.disabled = false;
        setNotice((error && error.message) || String(error), true);
      }
    };
    allow.addEventListener('click', () => respond(true));
    deny.addEventListener('click', () => respond(false));

    context.turn.article.append(card);
    state.pendingApprovals += 1;
    syncComposer();
    scrollToBottom();
  }

  function onRuntimeError(event, context) {
    context.turn.article.append(errorStrip(String(event.message || 'The turn stopped'), () => sendText(context.text, context.mode)));
    scrollToBottom();
  }

  function onDone(event, context) {
    if (!context.turn.answer.childElementCount && typeof event.content === 'string' && event.content.trim()) {
      renderRich(context.turn.answer, event.content);
    }
    if (event.usage) {
      const reported = event.usage;
      if (Number.isFinite(reported.inputTokens) || Number.isFinite(reported.outputTokens) || Number.isFinite(reported.cost)) {
        context.usage.seen = 1;
        context.usage.input = Number.isFinite(reported.inputTokens) ? reported.inputTokens : context.usage.input;
        context.usage.output = Number.isFinite(reported.outputTokens) ? reported.outputTokens : context.usage.output;
        if (Number.isFinite(reported.cost)) {
          context.usage.cost = reported.cost;
          context.usage.costKnown = context.usage.costKnown !== false;
        } else {
          context.usage.costKnown = false;
        }
      }
    }
    finalize(context);
  }

  function onFailed(event, context) {
    context.turn.article.append(errorStrip(String(event.error || 'The turn failed'), () => sendText(context.text, context.mode)));
    finalize(context);
    scrollToBottom();
  }

  function finalize(context) {
    context.closed = true;
    const source = context.source;
    if (source) {
      try {
        source.close();
      } catch {
        /* already closed */
      }
      context.source = null;
    }
    if (state.source === source) state.source = null;
    if (state.turn === context) state.turn = null;
    context.turn.activity.hidden = true;
    context.turn.activity.textContent = '';
    setUsageLine(context.turn, context.usage);
    for (const entry of context.cards) if (!entry.settled) entry.settle('Not answered');
    state.pendingApprovals = 0;
    state.running = false;
    syncComposer();
    loadChats().catch(() => {});
    scrollToBottom();
  }

  async function cancel() {
    const context = state.turn;
    if (!context || !state.running) return;
    els.stop.disabled = true;
    try {
      await api('/api/turns/' + encodeURIComponent(context.turnId) + '/cancel', { method: 'POST', body: {} });
    } catch (error) {
      setNotice((error && error.message) || String(error), true);
    } finally {
      els.stop.disabled = false;
    }
  }

  /* ---------- drawer ---------- */

  const narrow = () => window.matchMedia('(max-width: 860px)').matches;

  function openDrawer() {
    els.root.classList.add('is-drawer-open');
    els.scrim.hidden = false;
    els.sidebar.inert = false;
    els.menu.setAttribute('aria-expanded', 'true');
    const active = els.convList.querySelector('[aria-current="true"]');
    (active || els.newChat).focus();
  }

  function closeDrawer() {
    els.root.classList.remove('is-drawer-open');
    els.scrim.hidden = true;
    els.menu.setAttribute('aria-expanded', 'false');
    if (narrow()) els.sidebar.inert = true;
  }

  function syncDrawer() {
    if (narrow()) {
      if (!els.root.classList.contains('is-drawer-open')) els.sidebar.inert = true;
    } else {
      closeDrawer();
      els.sidebar.inert = false;
    }
  }

  /* ---------- auth ---------- */

  function showSignin() {
    if (state.source) {
      try {
        state.source.close();
      } catch {
        /* already closed */
      }
    }
    state.session = null;
    state.chat = null;
    state.chats = [];
    state.running = false;
    state.pendingApprovals = 0;
    state.turn = null;
    state.source = null;
    els.root.classList.add('is-signed-out');
    els.root.dataset.loading = 'false';
    els.pane.hidden = true;
    els.signin.hidden = false;
    els.accountEmail.textContent = '';
    els.pill.hidden = true;
    els.title.textContent = 'APEX chat';
    els.signinPassword.value = '';
    els.signinError.textContent = '';
    els.send.disabled = true;
    closeDrawer();
    els.signinEmail.focus();
  }

  async function enterApp() {
    els.root.classList.remove('is-signed-out');
    els.root.dataset.loading = 'false';
    els.signin.hidden = true;
    els.pane.hidden = false;
    els.accountEmail.textContent = (state.session.user && state.session.user.email) || '';
    const model = state.session.model;
    els.pill.textContent = model
      ? String(model).replace(':', '/') + (state.session.effort && state.session.effort !== 'auto' ? ' · ' + state.session.effort : '')
      : 'No model set';
    els.pill.hidden = false;
    els.title.textContent = 'New chat';
    setMode('chat', { persist: false });
    syncDrawer();
    await loadChats();
    syncComposer();
  }

  let authBusy = false;

  async function submitAuth(mode) {
    if (authBusy) return;
    const email = els.signinEmail.value.trim();
    const password = els.signinPassword.value;
    els.signinError.textContent = '';
    if (!email) {
      els.signinError.textContent = 'Enter the email for this account';
      els.signinEmail.focus();
      return;
    }
    if (!password) {
      els.signinError.textContent = 'Enter your password';
      els.signinPassword.focus();
      return;
    }
    authBusy = true;
    els.signinSubmit.disabled = true;
    els.signinCreate.disabled = true;
    try {
      const response = await fetch('/auth/email', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, mode }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new ApiError(data.error || 'Sign in failed', response.status);
      state.session = null;
      state.session = await api('/api/session');
      await enterApp();
    } catch (error) {
      const message = (error && error.message) || 'Sign in failed';
      els.signinError.textContent = message;
      if (/invite/i.test(message)) {
        const link = el('a', 'quiet', 'Enter it on the landing page');
        link.href = '/?signin=1';
        els.signinError.append(' · ', link);
      }
    } finally {
      authBusy = false;
      els.signinSubmit.disabled = false;
      els.signinCreate.disabled = false;
    }
  }

  /* ---------- wiring ---------- */

  els.tabChat.addEventListener('click', () => setMode('chat'));
  els.tabAgent.addEventListener('click', () => setMode('agent'));
  for (const tab of [els.tabChat, els.tabAgent]) {
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = tab === els.tabChat ? els.tabAgent : els.tabChat;
      setMode(next === els.tabAgent ? 'agent' : 'chat');
      next.focus();
    });
  }

  els.compose.addEventListener('submit', (event) => {
    event.preventDefault();
    submitComposer();
  });
  els.composer.addEventListener('input', growComposer);
  els.composer.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!els.send.disabled) submitComposer();
  });
  els.stop.addEventListener('click', () => cancel());
  els.newChat.addEventListener('click', () => {
    closeDrawer();
    newChat().catch(showError);
  });
  els.signinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitAuth('login');
  });
  els.signinCreate.addEventListener('click', () => submitAuth('signup'));
  els.signout.addEventListener('click', async () => {
    try {
      await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      /* the local session ends on the next request either way */
    }
    showSignin();
  });
  els.menu.addEventListener('click', () => {
    if (els.root.classList.contains('is-drawer-open')) closeDrawer();
    else openDrawer();
  });
  els.scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (els.root.classList.contains('is-drawer-open')) {
      closeDrawer();
      els.menu.focus();
      return;
    }
    if (state.running) cancel();
  });
  window.addEventListener('resize', syncDrawer);

  /* ---------- start ---------- */

  (async () => {
    els.root.dataset.loading = 'true';
    setMode('chat', { persist: false });
    syncComposer();
    try {
      state.session = await api('/api/session');
    } catch (error) {
      if (error.status !== 401) setNotice((error && error.message) || String(error), true);
      showSignin();
      return;
    }
    try {
      await enterApp();
    } catch (error) {
      setNotice((error && error.message) || String(error), true);
    }
  })();
})();
