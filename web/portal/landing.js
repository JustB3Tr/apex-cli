/* Landing page behaviour: email sign-in, the hero demo tabs, the mobile menu, one entrance. */
const $ = (id) => document.getElementById(id);

const form = $('emailform');
const error = $('autherror');
if (form && error) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const mode = event.submitter?.dataset.mode || 'login';
    const data = new FormData(form);
    error.textContent = '';
    try {
      const response = await fetch('/auth/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: data.get('email'), password: data.get('password'), invite: data.get('invite') || undefined, mode }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Sign-in failed');
      location.href = '/app';
    } catch (e) { error.textContent = e.message; }
  });
}

/* Hero demo: two tabs over the same conversation, no autoplay. */
const HINTS = {
  chat: 'Answers from your project. Search and approved commands, no file edits.',
  agent: 'Full work. Edits files, runs commands, keeps the receipts.',
};
const tabs = Array.from(document.querySelectorAll('[data-demo-tab]'));
const panels = Array.from(document.querySelectorAll('[data-demo-panel]'));
const hint = $('demo-hint');

function selectDemo(mode, moveFocus) {
  for (const tab of tabs) {
    const on = tab.dataset.demoTab === mode;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    if (on && moveFocus) tab.focus();
  }
  for (const panel of panels) panel.hidden = panel.id !== 'demo-panel-' + mode;
  if (hint && HINTS[mode]) hint.textContent = HINTS[mode];
}

for (const tab of tabs) tab.addEventListener('click', () => selectDemo(tab.dataset.demoTab, false));

const tablist = document.querySelector('.landing .segmented') || document.querySelector('.segmented');
if (tablist) {
  tablist.addEventListener('keydown', (event) => {
    const index = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    if (index < 0) return;
    const last = tabs.length - 1;
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = index >= last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = index <= 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    selectDemo(tabs[next].dataset.demoTab, true);
  });
}

/* Small-screen menu: one control, the same links. */
const menuButton = $('nav-menu');
const navLinks = $('nav-links');
function setMenu(open) {
  if (!menuButton || !navLinks) return;
  navLinks.classList.toggle('is-open', open);
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
}
if (menuButton && navLinks) {
  menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true'));
  navLinks.addEventListener('click', (event) => { if (event.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || menuButton.getAttribute('aria-expanded') !== 'true') return;
    setMenu(false);
    menuButton.focus();
  });
  document.addEventListener('click', (event) => {
    if (menuButton.getAttribute('aria-expanded') !== 'true') return;
    if (!event.target.closest('.site-head')) setMenu(false);
  });
}

/* One entrance: fade and an 8px rise, staggered once when a section first enters. */
const revealed = Array.from(document.querySelectorAll('.reveal'));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (reduceMotion || !('IntersectionObserver' in window)) {
  for (const element of revealed) element.classList.add('is-in');
} else {
  for (const element of revealed) {
    const group = Array.from(element.parentElement.querySelectorAll(':scope > .reveal'));
    const index = group.indexOf(element);
    element.style.transitionDelay = Math.min(index * 80, 160) + 'ms';
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-in');
      observer.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
  for (const element of revealed) observer.observe(element);
}
