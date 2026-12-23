import { api, ApiError, onAuthRequired, setKey } from './api.js';
import { blossom } from './blossom.js';
import { button, fill, h, icon, modal, toast } from './ui.js';
import { plant, vineCanvas } from './vine.js';
import { openCreate } from './pages/flows.js';

const NAV = [
  { path: '/', label: 'Home', icon: 'home', main: true },
  { path: '/ask', label: 'Ask', icon: 'ask', main: true },
  { path: '/flows', label: 'Workflows', icon: 'flows', main: true },
  { path: '/context', label: 'Knowledge', icon: 'context', main: true },
  { path: '/models', label: 'Models', icon: 'models', main: true },
  { path: '/logs', label: 'Runs', icon: 'logs', main: true },
  { path: '/templates', label: 'Templates', icon: 'compass' },
  { path: '/deployments', label: 'Deployments', icon: 'deploy' },
  { path: '/integrations', label: 'Integrations', icon: 'integrations' },
  { path: '/reports', label: 'Reports', icon: 'reports' },
  { path: '/prompts', label: 'Prompts', icon: 'prompts' },
  { path: '/alerts', label: 'Alerts', icon: 'alert' },
  { path: '/playground', label: 'Playground', icon: 'playground', title: 'API Playground' },
  { path: '/hosting', label: 'Hosting', icon: 'globe' },
  { path: '/docs', label: 'API docs', icon: 'docs' },
  { path: '/setup', label: 'Set up', icon: 'check', title: 'Getting started' },
  { path: '/settings', label: 'Settings', icon: 'settings' },
  { path: '/jasmine', label: 'About', icon: 'eye', title: 'About Jasmine' },
];

const ROUTES = [
  { pattern: /^\/studio(\/.*)?$/, redirect: '/flows' },
  { pattern: /^\/home$/, redirect: '/' },
  { pattern: /^\/$/, load: () => import('./pages/overview.js') },
  { pattern: /^\/ask$/, load: () => import('./pages/ask.js') },
  { pattern: /^\/setup$/, load: () => import('./pages/setup.js') },
  { pattern: /^\/jasmine$/, load: () => import('./pages/jasmine.js') },
  { pattern: /^\/templates$/, load: () => import('./pages/templates.js') },
  { pattern: /^\/hosting$/, load: () => import('./pages/hosting.js') },
  { pattern: /^\/flows$/, load: () => import('./pages/flows.js') },
  { pattern: /^\/flows\/([^/]+)$/, load: () => import('./pages/builder.js'), keys: ['id'], fullBleed: true },
  { pattern: /^\/context$/, load: () => import('./pages/context.js') },
  { pattern: /^\/context\/([^/]+)$/, load: () => import('./pages/collection.js'), keys: ['name'] },
  { pattern: /^\/models$/, load: () => import('./pages/models.js') },
  { pattern: /^\/integrations$/, load: () => import('./pages/integrations.js') },
  { pattern: /^\/prompts$/, load: () => import('./pages/prompts.js') },
  { pattern: /^\/deployments$/, load: () => import('./pages/deployments.js') },
  { pattern: /^\/deployments\/([^/]+)$/, load: () => import('./pages/deployment.js'), keys: ['id'] },
  { pattern: /^\/playground$/, load: () => import('./pages/playground.js') },
  { pattern: /^\/logs$/, load: () => import('./pages/logs.js') },
  { pattern: /^\/logs\/([^/]+)$/, load: () => import('./pages/run.js'), keys: ['id'] },
  { pattern: /^\/reports$/, load: () => import('./pages/reports.js') },
  { pattern: /^\/alerts$/, load: () => import('./pages/alerts.js') },
  { pattern: /^\/settings$/, load: () => import('./pages/settings.js') },
  { pattern: /^\/docs$/, load: () => import('./pages/docs.js') },
];

const root = document.getElementById('app');
let cleanup = null;
let renderToken = 0;

export function navigate(path, { replace = false } = {}) {
  if (path === location.pathname + location.search) return;
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  render();
}

/* ---------- theme ---------- */

function applyTheme(theme) {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}
function storedTheme() {
  try {
    return localStorage.getItem('jasmine.theme');
  } catch {
    return null;
  }
}
applyTheme(storedTheme());

function toggleTheme() {
  const dark = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  const next = dark ? 'light' : 'dark';
  applyTheme(next);
  try {
    localStorage.setItem('jasmine.theme', next);
  } catch {
    /* ignore */
  }
}

/* ---------- auth ---------- */

let authPrompt = null;
onAuthRequired(() => {
  authPrompt ??= new Promise((resolve, reject) => {
    const input = h('input', { class: 'input mono', type: 'password', placeholder: 'jsm_a_…', autocomplete: 'off' });
    let done = false;
    const submit = async (close) => {
      if (!input.value.trim()) return;
      try {
        await api.post('/api/auth/session', { apiKey: input.value.trim() });
        input.value = '';
        setKey('');
        done = true;
        close();
        resolve();
      } catch (error) { toast(error.message, 'error'); }
    };
    const m = modal({
      title: 'Sign in to your workspace',
      body: h('div', {}, h('p', {}, 'Enter your workspace access key. Ask the workspace owner for an admin key if you do not have one.'), input),
      actions: [{ label: 'Cancel', onClick: (close) => close() }, { label: 'Sign in', kind: 'primary', icon: 'lock', onClick: submit }],
      onClose: () => {
        if (!done) reject(new ApiError('Access Denied', 403, null));
      },
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(m.close); });
    input.focus();
  }).finally(() => {
    authPrompt = null;
  });
  return authPrompt;
});

/* ---------- shell ---------- */

let authRequired = false;
const shell = {
  sidebar: h('aside', { class: 'sidebar', 'aria-label': 'Main navigation' }),
  main: h('main', { class: 'main', id: 'main' }),
  project: { name: 'Jasmine' },
};

const isCurrent = (path) => location.pathname === path || (path !== '/' && location.pathname.startsWith(`${path}/`));

function renderSidebar() {
  const link = (item) => h('a', { href: item.path, 'data-link': '', class: item.main ? 'nav-item nav-main' : 'nav-item', title: item.title },
    item.main ? blossom({ size: 25, state: 'bud' }) : null, icon(item.icon, 17), h('span', {}, item.label));
  fill(shell.sidebar, h('div', { class: 'side-scroll' },
    h('a', { class: 'brand', href: '/', 'data-link': '' }, blossom({ size: 34 }), h('span', { class: 'brand-name' }, 'Jasmine')),
    shell.project.name === 'Jasmine' ? null : h('div', { class: 'project-chip truncate', title: 'Workspace' }, shell.project.name),
    h('div', { class: 'side-actions' },
      button('New workflow', { kind: 'primary', icon: 'plus', class: 'nav-cta', title: 'Describe it, start from a template, or start blank', onClick: () => openCreate(navigate, 'describe') }),
      h('button', { type: 'button', class: 'btn btn-icon', onClick: commandPalette, 'aria-keyshortcuts': 'Control+K Meta+K', 'aria-label': 'Search', title: `Search (${navigator.platform?.startsWith('Mac') ? '⌘K' : 'Ctrl K'})` }, icon('search', 17))),
    h('nav', { class: 'nav', 'aria-label': 'Main' }, NAV.filter((x) => x.main).map(link)),
    h('nav', { class: 'nav nav-more', 'aria-label': 'More' }, NAV.filter((x) => !x.main).map(link)),
    h('div', { class: 'sidebar-tools' },
      button('', { icon: 'moon', kind: 'ghost', title: 'Toggle dark mode', onClick: toggleTheme }),
      authRequired ? button('Sign out', { icon: 'logout', kind: 'ghost', onClick: signOut }) : null)));
  markCurrent();
}

/** Opens the blossom beside the page you're on. The links stay put, so the change can be seen. */
function markCurrent() {
  for (const a of shell.sidebar.querySelectorAll('.nav-item')) {
    const on = isCurrent(a.getAttribute('href'));
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
    const mark = a.querySelector('.blossom');
    if (mark) mark.dataset.state = on ? 'open' : 'bud';
  }
}

/** Lets the public front page send people who have a workspace here straight to it. */
function remember(open) {
  try {
    if (open) localStorage.setItem('jasmine.workspace', 'open');
    else localStorage.removeItem('jasmine.workspace');
  } catch { /* private mode */ }
}

async function signOut() {
  await api.del('/api/auth/session');
  setKey('');
  remember(false);
  location.reload();
}

async function render() {
  const token = ++renderToken;
  if (cleanup) {
    try {
      cleanup();
    } catch {
      /* ignore */
    }
    cleanup = null;
  }
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const route = ROUTES.find((r) => r.pattern.test(path));
  if (route?.redirect) {
    history.replaceState(null, '', route.redirect);
    return render();
  }
  // A navigation from inside a dialog (for example a setup link) closes it.
  for (const dialog of document.querySelectorAll('dialog.modal')) dialog.dispatchEvent(new Event('cancel'));
  document.body.classList.toggle('full-bleed', !!route?.fullBleed);
  document.body.classList.remove('nav-open');
  markCurrent();
  fill(shell.main, h('div', { class: 'page-loading' }, h('span', { class: 'spinner' })));
  if (!route) {
    document.title = 'Page not found · Jasmine';
    fill(shell.main, h('div', { class: 'page' }, h('div', { class: 'empty' }, blossom({ size: 84, state: 'bud', className: 'empty-mark' }),
      h('h1', {}, 'This page doesn’t exist'), h('p', {}, `Nothing lives at ${path}. Check the address, or start again from Home.`),
      h('div', { class: 'row row-wrap', style: { justifyContent: 'center', marginTop: '8px' } },
        h('a', { class: 'btn btn-primary', href: '/', 'data-link': '' }, 'Go to Home'),
        h('a', { class: 'btn', href: '/flows', 'data-link': '' }, 'Your workflows')))));
    return;
  }
  const match = route.pattern.exec(path);
  const params = Object.fromEntries((route.keys ?? []).map((k, i) => [k, decodeURIComponent(match[i + 1])]));
  try {
    const mod = await route.load();
    if (token !== renderToken) return;
    const container = h('div', { class: 'view' });
    fill(shell.main, container);
    const result = await mod.render(container, params, { navigate, query: new URLSearchParams(location.search) });
    if (token !== renderToken) {
      if (typeof result === 'function') result();
      return;
    }
    cleanup = typeof result === 'function' ? result : null;
    const title = container.querySelector('h1')?.textContent ?? container.querySelector('[data-page-title]')?.dataset.pageTitle;
    document.title = title ? `${title} · Jasmine` : 'Jasmine';
  } catch (e) {
    if (token !== renderToken) return;
    console.error(e);
    fill(shell.main, h('div', { class: 'page' }, h('div', { class: 'callout callout-danger' }, icon('alert'), h('div', {}, h('strong', {}, e.status === 403 ? 'Access denied' : 'Something went wrong'), h('p', {}, e.message)))));
  }
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', render);

const mobileBar = h('header', { class: 'mobile-bar' },
  button('', { icon: 'menu', kind: 'ghost', title: 'Open navigation', onClick: () => document.body.classList.toggle('nav-open') }),
  h('a', { href: '/', 'data-link': '', class: 'brand' }, blossom({ size: 28 }), h('span', { class: 'brand-name' }, 'Jasmine')),
  h('span', { class: 'grow' }),
  button('', { icon: 'search', kind: 'ghost', title: 'Search', onClick: () => void commandPalette() }));
document.addEventListener('click', (e) => { if (document.body.classList.contains('nav-open') && !e.target.closest('.sidebar, .mobile-bar')) document.body.classList.remove('nav-open'); });
/** A full-page print for the moments before a workspace opens. */
function entry(...slip) {
  const vine = vineCanvas('entry-vine');
  fill(root, h('main', { class: 'entry-screen print', id: 'main' }, vine,
    h('div', { class: 'entry-brand' }, blossom({ size: 40 }), h('span', { class: 'display' }, 'Jasmine')),
    h('section', { class: 'entry-card' }, slip)));
  plant(vine, (w, hgt) => (w < 860 ? [] : [
    { d: `M${w * 0.66} ${hgt + 30}C${w * 0.6} ${hgt * 0.74} ${w * 0.86} ${hgt * 0.62} ${w * 0.78} ${hgt * 0.36}S${w * 0.86} ${hgt * 0.06} ${w * 0.96} -30`, width: 5, leaf: 1.5, step: 58, sprays: [{ at: 0.3, side: 1, open: 2, buds: 2, scale: 1.5 }, { at: 0.56, side: -1, open: 3, buds: 1, scale: 1.8 }, { at: 0.8, side: 1, open: 2, buds: 2, scale: 1.4 }] },
    { d: `M${w * 0.7} ${hgt * 0.8}C${w * 0.82} ${hgt * 0.76} ${w * 0.9} ${hgt * 0.8} ${w * 1.02} ${hgt * 0.66}`, width: 3, leaf: 1.15, step: 50, sprays: [{ at: 0.62, side: 1, open: 2, buds: 1, scale: 1.3 }], delay: 0.24, span: 0.5 },
  ]), { seed: 31, now: true });
}

async function start() {
  fill(root, h('div', { class: 'page-loading' }, h('span', { class: 'spinner' })));
  try {
    const status = await api.get('/api/status');
    authRequired = status.authRequired;
    shell.project.name = status.project?.name ?? 'Jasmine';
    // Exchange older browser-stored keys once, then remove them permanently.
    let oldKey = '';
    try { oldKey = localStorage.getItem('jasmine.adminKey') ?? ''; localStorage.removeItem('jasmine.adminKey'); } catch { /* optional */ }
    if (oldKey) await api.post('/api/auth/session', { apiKey: oldKey }).catch(() => {});
    const session = await api.get('/api/auth/session');
    if (authRequired && !session.authenticated) return signIn();
    const setup = await api.get('/api/setup');
    if (location.pathname === '/home') history.replaceState(null, '', `/${location.search}`);
    if (!setup.complete && location.pathname === '/') history.replaceState(null, '', '/setup');
    remember(true);
    renderSidebar();
    fill(root, mobileBar, shell.sidebar, shell.main);
    render();
  } catch (error) {
    entry(h('h1', { class: 'display' }, 'This workspace is asleep'),
      h('p', {}, 'It runs on its owner’s own computer, and that computer isn’t answering right now.'),
      h('div', { class: 'row row-wrap' }, button('Try again', { kind: 'primary', size: 'lg', onClick: start }), h('a', { href: '/answer-desk.html', class: 'btn btn-lg' }, 'Ask a sample handbook')),
      h('details', { class: 'entry-owner' }, h('summary', {}, 'Is it yours?'),
        h('p', {}, 'Start Jasmine on the computer that runs it, then try again. If it is running, check the connection in the ',
          h('a', { href: 'https://github.com/topherchris420/Jasmine/blob/master/docs/VERCEL.md', target: '_blank', rel: 'noopener' }, 'hosting guide'), '.'),
        h('p', { class: 'mono' }, error.message)),
      ownOne());
  }
}

/** For someone who arrived at a workspace that isn't theirs. */
const ownOne = () => h('p', {}, 'Want your own? Jasmine runs on your computer, with your own local model. ', h('a', { href: '/welcome.html#model' }, 'Get Jasmine'));

function signIn() {
  const key = h('input', { class: 'input', type: 'password', required: true, autocomplete: 'current-password', id: 'workspace-key', 'aria-describedby': 'workspace-key-help' });
  const message = h('p', { role: 'alert', class: 'login-error' });
  const submit = h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, 'Open workspace');
  const form = h('form', { class: 'stack', onSubmit: async event => {
    event.preventDefault(); submit.disabled = true; message.textContent = '';
    try { await api.post('/api/auth/session', { apiKey: key.value.trim() }); key.value = ''; await start(); }
    catch (error) { message.textContent = error.message; }
    finally { submit.disabled = false; }
  } }, h('label', { for: 'workspace-key', class: 'field-label' }, 'Access key'), key,
  h('p', { class: 'field-help', id: 'workspace-key-help' }, 'The workspace owner has it. This browser keeps a secure session, not the key.'), message, submit);
  entry(h('h1', { class: 'display' }, 'Open your workspace'), form, h('p', {}, 'Just looking? ', h('a', { href: '/answer-desk.html' }, 'Ask a sample handbook'), ' without signing in.'), ownOne());
  key.focus();
}

async function commandPalette() {
  if (!root.contains(shell.sidebar)) return;
  let close = () => {};
  let active = 0;
  const results = h('div', { class: 'command-results', role: 'listbox', id: 'command-results', 'aria-label': 'Results' });
  const actions = [
    { group: 'Actions', label: 'Ask your handbook a question', icon: 'ask', run: () => navigate('/ask') },
    { group: 'Actions', label: 'Describe a new workflow', icon: 'wand', run: () => openCreate(navigate, 'describe') },
    { group: 'Actions', label: 'Set up your model', icon: 'models', run: () => navigate('/setup') },
    { group: 'Actions', label: 'Start from a template', icon: 'compass', run: () => navigate('/templates') },
    { group: 'Actions', label: 'Upload documents for knowledge', icon: 'upload', run: () => navigate('/context') },
    { group: 'Actions', label: 'Create an API key', icon: 'key', run: () => navigate('/settings') },
  ];
  const pages = NAV.map((item) => ({ group: 'Pages', label: item.title ?? item.label, icon: item.icon, run: () => navigate(item.path) }));
  const flows = [];
  let matches = [];
  const draw = (query) => {
    const q = query.toLowerCase().trim();
    matches = [...actions, ...pages, ...flows].filter((item) => !q || item.label.toLowerCase().includes(q)).slice(0, 24);
    active = Math.min(active, Math.max(matches.length - 1, 0));
    const items = [];
    let group = '';
    matches.forEach((item, i) => {
      if (item.group !== group) { group = item.group; items.push(h('div', { class: 'command-group', role: 'presentation' }, group)); }
      items.push(h('button', { type: 'button', role: 'option', id: `cmd-${i}`, class: ['btn', 'btn-ghost', i === active ? 'active' : ''], 'aria-selected': i === active ? 'true' : 'false', onClick: () => { close(); item.run(); } }, icon(item.icon, 15), h('span', {}, item.label)));
    });
    fill(results, items.length ? items : h('p', { class: 'muted', style: { padding: '8px' } }, 'Nothing matches. Try another word.'));
    search.setAttribute('aria-activedescendant', matches.length ? `cmd-${active}` : '');
    results.querySelector('.active')?.scrollIntoView?.({ block: 'nearest' });
  };
  const search = h('input', { class: 'input', placeholder: 'Search actions, pages and workflows…', 'aria-label': 'Search workspace', role: 'combobox', 'aria-controls': 'command-results', 'aria-expanded': 'true', autocomplete: 'off',
    onInput: (e) => { active = 0; draw(e.target.value); },
    onKeydown: (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, matches.length - 1); draw(search.value); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); draw(search.value); }
      else if (e.key === 'Enter' && matches[active]) { e.preventDefault(); close(); matches[active].run(); }
    } });
  const dialog = modal({ title: 'Go anywhere', body: h('div', { class: 'stack' }, search, results) });
  close = dialog.close; draw(''); search.focus();
  try { for (const flow of await api.get('/api/flows')) flows.push({ group: 'Workflows', label: flow.name, icon: 'flows', run: () => navigate(`/flows/${encodeURIComponent(flow.id)}`) }); draw(search.value); } catch { /* page links still work */ }
}
document.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); void commandPalette(); } });

/* ---------- connectivity ---------- */
let netBanner = null;
let netTimer = null;
const showOffline = () => {
  if (netBanner) return;
  netBanner = h('div', { class: 'net-banner', role: 'status', 'aria-live': 'polite' }, icon('wifiOff', 16), h('span', {}, 'Can’t reach the Jasmine runtime. Your edits stay in this browser until it is back.'));
  document.body.append(netBanner);
  clearInterval(netTimer);
  netTimer = setInterval(() => { void api.get('/api/status').catch(() => {}); }, 5000);
};
const showOnline = () => {
  if (!netBanner) return;
  netBanner.remove();
  netBanner = null;
  clearInterval(netTimer);
  toast('Connected to the runtime again', 'success', 2500);
};
window.addEventListener('jasmine:connectivity', (e) => (e.detail.online ? showOnline() : showOffline()));
// Pages that rename the workspace without importing this module (Getting started) announce it.
window.addEventListener('jasmine:project', (e) => setProjectName(e.detail.name));
window.addEventListener('offline', showOffline);
window.addEventListener('online', () => { void api.get('/api/status').then(showOnline, () => {}); });
void start();

export function setProjectName(name) {
  shell.project.name = name;
  renderSidebar();
}
