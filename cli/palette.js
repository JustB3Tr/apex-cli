// One searchable front door: settings, guides, quick actions, then every command.
import { GUIDES } from './guides.js';
const SETTINGS = [
  { id: 'model', label: 'Model', description: 'Choose the AI model and provider' },
  { id: 'permissions', label: 'Permissions', description: 'Ask, auto, read-only or bypass' },
  { id: 'effort', label: 'Reasoning effort', description: 'auto, low, medium, high, xhigh, max' },
  { id: 'budget', label: 'Spending limit', description: 'Per-turn USD cap; 0 means no limit' },
  { id: 'context', label: 'Context window', description: 'Safe default or optional wide window' },
  { id: 'motion', label: 'Animation', description: 'full, reduced or off' },
  { id: 'cache', label: 'Cache timer', description: 'Show or hide the cache countdown' },
  { id: 'execution', label: 'Execution boundary', description: 'Host commands or a confined Docker copy' },
];

const QUICK = [
  ['/setup', 'First-time setup'],
  ['/doctor', 'Check my setup (doctor)'],
  ['/new', 'New chat'],
  ['/sessions', 'Resume a saved chat'],
  ['/history', 'Print this chat'],
  ['/usage', 'Tokens, cost and context'],
  ['/handoff', 'Next actions and evidence'],
  ['/attention', 'Review parked questions'],
];

const item = (value, label, description = '') => ({ value, label, description });

const settingItem = (s) => item('set:' + s.id, 'Settings · ' + s.label, s.description);
const commandItem = (command, label, description = '') => item('cmd:' + command, label, description);

const byValue = new Map([
  ...SETTINGS.map((s) => [settingItem(s).value, settingItem(s)]),
  ...GUIDES.map((g) => ['guide:' + g.id, item('guide:' + g.id, 'Guide · ' + g.label, g.description)]),
  ...QUICK.map(([command]) => ['cmd:' + command, commandItem(command, 'Run · ' + command)]),
]);

export function paletteItems({ commands = [], recent = [], aliases = {} } = {}) {
  const seen = new Set(), rows = [];
  const push = (row) => { if (row && !seen.has(row.value)) { seen.add(row.value); rows.push(row); } };

  for (const value of recent) {
    const row = byValue.get(value);
    if (row) push({ ...row, label: 'Recent · ' + row.label.replace(/^\w+ · /, '') });
  }
  for (const s of SETTINGS) push(settingItem(s));
  for (const g of GUIDES) push(item('guide:' + g.id, 'Guide · ' + g.label, g.description));

  const available = new Map(commands.filter((c) => c?.command).map((c) => [c.command, c]));
  for (const [command, label] of QUICK) {
    if (available.has(command)) push(commandItem(command, 'Run · ' + command, label));
  }
  for (const c of [...available.values()].sort((a, b) => a.command.localeCompare(b.command))) {
    push(commandItem(c.command, c.command, c.description || ''));
  }
  for (const [name, target] of Object.entries(aliases || {})) {
    push(commandItem(name, name, 'Your alias · runs ' + target));
  }
  return rows;
}

export function paletteTarget(selection) {
  const value = String(selection || '');
  if (value.startsWith('cmd:') && value.length > 4) return { kind: 'command', command: value.slice(4) };
  if (value.startsWith('set:') && value.length > 4) return { kind: 'setting', id: value.slice(4) };
  if (value.startsWith('guide:') && value.length > 6) return { kind: 'guide', id: value.slice(6) };
  return null;
}

export function settingChoices(id) {
  switch (id) {
    case 'permissions':
      return { title: 'Permissions', items: [item('ask', 'Build · ask', 'Ask before writes and execution'), item('auto', 'Build · auto', 'Bounded writes auto-approved'), item('read-only', 'Plan · read-only', 'No edits or execution'), item('bypass', 'Build · bypass', 'No approval prompts; runtime bounds still apply')] };
    case 'effort':
      return { title: 'Reasoning effort', items: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'].map((v) => item(v, v)) };
    case 'context':
      return { title: 'Context window policy', items: [item('safe', 'Safe', '40 messages, 500 KB ceiling (default)'), item('wide', 'Wide (opt-in)', 'Up to 2,000 messages and the model window; charges can grow')] };
    case 'motion':
      return { title: 'Animation', items: [item('full', 'Full'), item('reduced', 'Reduced'), item('off', 'Off')] };
    case 'cache':
      return { title: 'Cache timer', items: [item('on', 'Show countdown'), item('off', 'Hide countdown')] };
    case 'budget':
      return { title: 'Spending limit', items: [item('0', 'No limit'), item('custom', 'Set USD per turn')] };
    default:
      return null;
  }
}
