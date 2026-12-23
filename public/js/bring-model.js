import { api } from './api.js';
import { blossom, openPetals } from './blossom.js';
import { button, busy, fill, h, toast } from './ui.js';

/* Jasmine has no model of its own: answers come from one that each person brings. This panel says how far along they are
   and does the next step for them. It watches while it is on screen, so installing or opening a model app is enough. */

const WHERE = { runtime: 'on this computer', 'private-network': 'on your network', internet: 'on the internet' };
const size = (gb) => (gb < 1 ? `${Math.round(gb * 1000)} MB` : `${gb.toFixed(1).replace(/\.0$/, '')} GB`);

/** Where the model that answers now runs, in a visitor's words. A hosted runtime is not “this computer”. */
export const placeOfModel = (status) => (status.hosted && status.server?.location === 'runtime' ? 'next to your workspace' : WHERE[status.server?.location] ?? '');

function installSteps() {
  const platform = `${navigator.userAgentData?.platform ?? navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  const linux = /linux/i.test(platform) && !/android/i.test(platform);
  return linux ? 'Install it with the one line on that page. It starts by itself.' : /mac/i.test(platform) ? 'Drag it to Applications and open it.' : 'Run the installer. It starts by itself.';
}

/** What to show for a status: `mark` is the blossom's state, and `actions` are the next steps, most useful first. */
export function describeModel(status) {
  const { state, server, offer, download, hosted } = status;
  const total = offer.reduce((sum, m) => sum + m.gigabytes, 0);
  if (download?.running) {
    return { mark: 'bud', petals: Math.floor(download.percent / 20), title: `Downloading your model, ${download.percent}%`, text: `${download.model} is on its way through Ollama. You can leave this page; the download carries on.`, percent: download.percent, actions: ['stop'] };
  }
  const failed = download?.error ? { problem: `The download stopped: ${download.error}` } : {};
  switch (state) {
    case 'ready': return {
      mark: 'open', title: 'You brought a model.',
      text: `${server.model} runs ${placeOfModel(status)}${server.location === 'internet' ? ', so what you ask is sent there.' : ', so what you ask stays there.'}${offer.length ? ` Add ${offer[0].id} (${size(total)}) and Jasmine also finds passages that say the same thing in other words.` : ''}`,
      actions: offer.length ? ['ask', 'download'] : ['ask'], download: `Add search, ${size(total)}`, ...failed };
    case 'choose': return { mark: 'half', title: 'You already have a model.', text: `Jasmine found ${server.model} in ${server.label}. Use it, and it answers from now on.`, actions: ['use', 'other'], ...failed };
    case 'empty': return {
      mark: 'half', title: 'Ollama is open. It needs a model.',
      text: `Jasmine can fetch ${offer.map((m) => `${m.id} to ${m.does === 'write' ? 'write answers' : 'find passages'}`).join(' and ')}. They are free and stay ${hosted ? 'on the machine that runs your workspace' : 'on this computer'}.`,
      actions: ['download', 'other'], download: `Download, ${size(total)}`, ...failed };
    case 'load': return { mark: 'half', title: 'LM Studio is open. It needs a model.', text: 'Download one there, load it, and press Start Server in the Developer tab. This page notices by itself.', actions: ['other'], watching: true };
    default: return hosted ? {
      mark: 'bud', title: 'Your workspace needs a model it can reach.', text: 'Jasmine’s engine runs on a server, so a model on your laptop is out of its reach. Run one next to it, or connect a provider.', actions: ['connect'] } : {
      mark: 'bud', title: 'Bring your own model.', text: 'Jasmine doesn’t come with an AI model. Yours runs on this computer, it is free, and nobody else sees what you ask it.',
      steps: [['Get Ollama', ' from ollama.com. It’s a free app that runs models.', 'https://ollama.com/download'], [null, installSteps()], [null, `Come back here. Jasmine offers the download, about ${size(total || 2.4)}.`]], actions: ['ollama', 'other'], watching: true };
  }
}

/**
 * The panel. `onChange(status)` runs whenever the state changes, and `connect()` opens the form for other servers.
 * Call `destroy()` when it leaves the page.
 */
export function bringModel({ ask, connect, onChange, heading = 'h2' }) {
  const el = h('section', { class: 'bring', 'aria-label': 'Your model' });
  const live = h('div', { class: 'sr-only', role: 'status' });
  const body = h('div', { class: 'bring-body' });
  const mark = blossom({ size: 132, state: 'bud', className: 'bring-mark' });
  let shown = '';
  let timer = 0;
  let gone = false;
  fill(el, mark, body, live);

  const act = (method, path, message) => (event) => busy(event.currentTarget, async () => {
    try { draw(await (method === 'del' ? api.del(path) : api.post(path, {}))); if (message) toast(message, 'success', 2500); } catch (error) { toast(error.message, 'error'); }
    watch();
  });
  const ACTIONS = {
    ask: () => button('Ask your handbook', { kind: 'primary', size: 'lg', onClick: ask }),
    use: (view) => button(`Use ${view.model}`, { kind: 'primary', size: 'lg', onClick: act('post', '/api/models/starter/use') }),
    download: (view, first) => button(view.download, { kind: first ? 'primary' : undefined, size: 'lg', icon: 'download', onClick: act('post', '/api/models/starter/download') }),
    stop: () => button('Stop the download', { onClick: act('del', '/api/models/starter/download') }),
    ollama: () => h('a', { class: 'btn btn-primary btn-lg', href: 'https://ollama.com/download', target: '_blank', rel: 'noopener' }, 'Get Ollama'),
    other: () => button('Use LM Studio or another server', { kind: 'ghost', onClick: connect }),
    connect: () => button('Connect a model', { kind: 'primary', size: 'lg', onClick: connect }),
  };

  function draw(status) {
    if (gone) return;
    const view = { ...describeModel(status), model: status.server?.model };
    mark.dataset.state = view.mark;
    openPetals(mark, view.petals ?? 0);
    // Only the numbers move during a download, so buttons keep their focus.
    const same = JSON.stringify([status.state, view.actions, view.problem, status.download?.running]);
    if (same === shown && view.percent !== undefined) {
      body.querySelector('.bring-title').textContent = view.title;
      body.querySelector('.bring-text').textContent = view.text;
      body.querySelector('.progress-bar').setAttribute('aria-valuenow', view.percent);
      body.querySelector('.progress-bar > span').style.width = `${view.percent}%`;
    } else if (same !== shown) {
      const first = shown === '';
      shown = same;
      el.dataset.state = status.download?.running ? 'downloading' : status.state;
      fill(body, h(heading, { class: 'bring-title' }, view.title), h('p', { class: 'bring-text' }, view.text),
        view.steps ? h('ol', { class: 'bring-steps' }, view.steps.map(([link, text, href]) => h('li', {}, link ? h('a', { href, target: '_blank', rel: 'noopener' }, link) : null, text))) : null,
        view.percent === undefined ? null : h('div', { class: 'progress-bar', role: 'progressbar', 'aria-label': 'Download', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': view.percent }, h('span', { style: { width: `${view.percent}%` } })),
        view.problem ? h('p', { class: 'bring-problem', role: 'alert' }, view.problem) : null,
        h('div', { class: 'bring-actions' }, view.actions.map((name, i) => ACTIONS[name](view, i === 0))),
        view.watching ? h('p', { class: 'bring-watching' }, 'This page checks by itself while it’s open.') : null);
      if (!first) live.textContent = view.title;
    }
    onChange?.(status);
  }

  async function check() {
    try { const status = await api.get('/api/models/starter'); if (!gone && status?.state) { el.hidden = false; draw(status); return status; } } catch { /* asked again below */ }
    if (!shown) el.hidden = true;
    return null;
  }
  function watch() {
    clearTimeout(timer);
    if (gone) return;
    timer = setTimeout(async () => {
      if (!document.hidden) await check();
      watch();
    }, el.dataset.state === 'downloading' ? 1200 : el.dataset.state === 'ready' ? 15_000 : 3500);
  }
  const back = () => { if (!document.hidden) void check(); };
  document.addEventListener('visibilitychange', back);

  return {
    el,
    /** Resolves with the first status, or null when this workspace can't say. */
    start: async () => { const status = await check(); if (status) watch(); return status; },
    destroy() { gone = true; clearTimeout(timer); document.removeEventListener('visibilitychange', back); },
  };
}
