import { api } from '../api.js';
import { askOver, createDesk, headVine, openReader, placeOf, whereText } from '../desk-view.js';
import { busy, button, confirmDialog, field, fill, h, icon, input, modal, timeAgo, toast } from '../ui.js';

/* Ask your handbook: add documents, ask, and read the answer beside its source. */

const ACCEPT = '.pdf,.docx,.pptx,.xlsx,.txt,.md,.markdown,.html,.htm,.csv';
const SAMPLE_QUESTIONS = ['I’m sick and I’m on shift tomorrow morning. What do I do?', 'How long do I have to submit an expense claim?', 'How much parental leave do I get?', 'What do I do when I close the shop?'];
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

export async function render(container, _params, { query }) {
  let state = await api.get('/api/desk');
  let desk = null;
  let timer = 0;
  let disposed = false;
  const page = h('div', { class: 'desk-page' });
  const chips = h('div', { class: 'desk-status' });
  const notes = h('div', { class: 'stack-sm' });
  const body = h('div');
  const gaps = h('section', { class: 'gaps hidden', 'aria-labelledby': 'gaps-title' });
  const use = h('section', { class: 'gaps hidden', 'aria-labelledby': 'use-title' });
  const live = h('div', { class: 'sr-only', role: 'status' });
  const read = (id) => api.get(`/api/desk/documents/${encodeURIComponent(id)}`);
  fill(page, h('header', { class: 'desk-head print print-brushed-bottom' },
    h('div', {}, h('h1', { class: 'display' }, 'Ask your handbook'), h('p', {}, 'Ask in plain English. Jasmine answers from your documents and shows you where it says so.')), chips, notes), body, gaps, use, live);
  container.append(page);
  headVine(page.querySelector('.desk-head'));

  /* ---------- status ---------- */

  const own = () => state.documents.filter((d) => !d.sample);
  const ready = () => state.documents.filter((d) => d.status === 'ready');
  const sample = () => state.documents.length > 0 && !own().length;

  function chip(kind, label, attrs) {
    return h(attrs.href ? 'a' : 'button', { class: 'desk-chip', 'data-state': kind, ...(attrs.href ? { 'data-link': '' } : { type: 'button' }), ...attrs }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', {}, label));
  }

  function drawStatus() {
    const { model } = state;
    const waiting = state.documents.filter((d) => d.status === 'processing').length;
    const failed = state.documents.filter((d) => d.status === 'failed').length;
    fill(chips,
      state.documents.length ? chip(waiting ? 'busy' : failed ? 'warn' : 'ok', waiting ? `Reading ${plural(waiting, 'document')}…` : failed ? `${plural(failed, 'document')} couldn’t be read` : sample() ? 'Sample handbook' : plural(state.documents.length, 'document'), { onClick: openDocuments }) : null,
      model.state === 'ready' ? chip('ok', `${model.model ?? model.name} ${whereText(model)}`.trim(), { href: '/models', title: 'Model settings' })
        : model.state === 'offline' ? chip('warn', `${model.name} isn’t answering`, { href: `/models?diagnose=${encodeURIComponent(model.connectionId)}` })
          : chip('warn', model.state === 'demo' ? 'Demo responses only' : 'No model yet', { href: '/setup' }),
      own().length ? button(state.team ? 'Shared with your team' : 'Share with your team', { icon: 'pointer', onClick: openTeam }) : null);

    const list = [];
    if (sample()) list.push(h('div', { class: 'desk-note' }, h('p', {}, h('strong', {}, 'You’re asking a fictional shop’s handbook.'), ' Its rules aren’t real. The sample is removed when you add a document of your own.'), button('Add your documents', { size: 'sm', onClick: openDocuments })));
    if (state.documents.length && model.state === 'none') list.push(h('div', { class: 'desk-note' }, h('p', {}, h('strong', {}, 'Jasmine needs a model to answer.'), ' It’s yours, and it runs on your computer. She can help you set up a free one.', sample() ? [' Until then, you can ', h('a', { href: '/answer-desk.html' }, 'read recorded answers'), ' about this sample.'] : null), h('a', { class: 'btn btn-primary btn-sm', href: '/setup', 'data-link': '' }, 'Set up your model')));
    if (state.documents.length && model.state === 'demo') list.push(h('div', { class: 'desk-note' }, h('p', {}, h('strong', {}, 'Demo responses can’t read your documents.'), ' They return fixed text, so Jasmine won’t show them as answers here.'), h('a', { class: 'btn btn-primary btn-sm', href: '/setup', 'data-link': '' }, 'Set up your model')));
    if (state.documents.length && model.state === 'offline') list.push(h('div', { class: 'desk-note' }, h('p', {}, h('strong', {}, `${model.name} isn’t answering.`), ' Start it and this page will notice. Until then you can read the documents and find passages that share your words.'), h('div', { class: 'row' }, h('a', { class: 'btn btn-primary btn-sm', href: '/setup', 'data-link': '' }, 'Set up your model'), button('Check again', { size: 'sm', icon: 'refresh', onClick: (e) => busy(e.currentTarget, refresh) }))));
    const scans = state.documents.filter((d) => d.unreadablePages.length);
    for (const d of scans) list.push(h('div', { class: 'desk-note' }, h('p', {}, h('strong', {}, `${d.title}: ${d.unreadablePages.length === 1 ? 'page' : 'pages'} ${d.unreadablePages.join(', ')} can’t be read.`), ' They have no text, so they may be scans. Jasmine can’t answer from them.')));
    fill(notes, list);
    desk?.setHint(...hint());
  }

  function hint() {
    if (state.hosts.length) return [`Your question and the passages it needs are sent to ${state.hosts.join(' and ')}.`];
    if (state.model.state === 'ready' || state.model.state === 'offline') return [state.model.location === 'your-network' ? 'Questions and documents stay on your network.' : 'Questions and documents stay on this computer.'];
    return [];
  }

  async function refresh() {
    clearTimeout(timer);
    const before = state;
    const next = await api.get('/api/desk').catch(() => null);
    if (disposed) return;
    if (next) {
      state = next;
      const finished = state.documents.filter((d) => d.status !== 'processing' && before.documents.some((b) => b.id === d.id && b.status === 'processing'));
      if (finished.length) live.textContent = finished.map((d) => (d.status === 'ready' ? `${d.title} is ready` : `${d.title} could not be read`)).join('. ');
      drawStatus();
      drawBody();
      for (const redraw of panels) redraw();
    }
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    if (disposed) return;
    const busyNow = state.documents.some((d) => d.status === 'processing');
    // A model someone is starting right now should turn up here without a reload.
    if (busyNow || (state.model.state === 'offline' && state.documents.length)) timer = setTimeout(() => void refresh(), busyNow ? 1200 : 8000);
  }

  /* ---------- sending text to a hosted model ---------- */

  const remembered = () => { try { return JSON.parse(sessionStorage.getItem('jasmine.desk.hosts') ?? '[]'); } catch { return []; } };
  const allowed = new Set(remembered());
  const allow = () => { for (const host of state.hosts) allowed.add(host); try { sessionStorage.setItem('jasmine.desk.hosts', JSON.stringify([...allowed])); } catch { /* asked again next time */ } };
  const unconfirmed = () => state.hosts.filter((host) => !allowed.has(host));

  /** Resolves true when the question may go ahead; otherwise shows what would leave and waits for a click. */
  async function before(_question, { answer, retry }) {
    const hosts = unconfirmed();
    if (!hosts.length) return true;
    const yes = button(`Send to ${hosts.join(' and ')}`, { kind: 'primary', onClick: () => { allow(); retry(); } });
    fill(answer, h('h2', { class: 'desk-asked', tabindex: '-1' }, 'Before Jasmine asks'),
      h('p', { class: 'answer-text' }, `This model runs at ${hosts.join(' and ')}, not on your computer.`),
      h('p', { class: 'answer-more' }, 'Your question and passages from your documents will be sent there, under that provider’s terms. Jasmine asks once per browser session.'),
      h('div', { class: 'answer-tools' }, yes, h('a', { class: 'btn', href: '/setup?path=connect', 'data-link': '' }, 'Use a model on this computer instead')));
    yes.focus();
    return false;
  }

  /* ---------- documents ---------- */

  const panels = new Set();

  async function post(payload) {
    try {
      return await api.post('/api/desk/documents', { ...payload, allow: [...allowed] });
    } catch (error) {
      if (error.status !== 403 || !unconfirmed().length) throw error;
      if (!(await confirmDialog(`Searching these documents uses a model at ${unconfirmed().join(' and ')}. Their text will be sent there.`, { title: 'Send document text?', confirmLabel: 'Send and add' }))) return null;
      allow();
      return api.post('/api/desk/documents', { ...payload, allow: [...allowed] });
    }
  }

  async function addFiles(files) {
    let added = 0;
    for (const file of files) {
      try {
        const stored = await api.upload(file);
        if (await post({ fileId: stored.id })) added++;
      } catch (error) { toast(error.message, 'error'); }
    }
    if (added) await refresh();
  }

  function dropZone(small = false) {
    const picker = h('input', { type: 'file', multiple: true, class: 'hidden', accept: ACCEPT, tabindex: '-1', onChange: (e) => { const files = [...e.target.files]; e.target.value = ''; void busy(choose, () => addFiles(files)); } });
    const choose = button(small ? 'Add documents' : 'Choose files', { kind: 'primary', icon: small ? 'plus' : 'upload', size: small ? undefined : 'lg', onClick: () => picker.click() });
    const zone = h('div', { class: ['drop', small ? 'drop-small' : ''] },
      small ? null : h('h2', {}, 'Drop your handbook here'),
      h('p', {}, small ? 'Or drop files here. A file with the same name replaces the earlier version.' : 'PDF, Word, PowerPoint, Excel, web pages or plain text. Checklists and one-page guides work too.'),
      h('div', { class: 'row' }, choose, button('Paste text', { kind: 'ghost', onClick: pasteText })), picker);
    const over = (on) => (e) => { e.preventDefault(); zone.classList.toggle('over', on); };
    zone.addEventListener('dragover', over(true));
    zone.addEventListener('dragleave', over(false));
    zone.addEventListener('drop', (e) => { over(false)(e); if (e.dataTransfer?.files.length) void busy(choose, () => addFiles([...e.dataTransfer.files])); });
    return zone;
  }

  function pasteText() {
    let title = '';
    let text = '';
    modal({
      title: 'Paste text',
      body: [field('Title', input('', (v) => (title = v), { placeholder: 'Opening checklist', maxlength: 200 }), 'Answers cite this name.'), field('Text', h('textarea', { class: 'input', rows: 10, onInput: (e) => (text = e.target.value) }), 'Start a line with ## to mark a section. Answers can then name it.')],
      actions: [{ label: 'Cancel', onClick: (close) => close() }, { label: 'Add', kind: 'primary', onClick: async (close) => {
        if (!title.trim() || !text.trim()) return toast('Add a title and some text', 'error');
        try { if (await post({ text, title })) { close(); await refresh(); } } catch (error) { toast(error.message, 'error'); }
      } }],
    });
  }

  function documentsPanel(manage = false) {
    const list = h('ul', { class: 'docs-list' });
    const draw = () => fill(list, state.documents.map((d) => h('li', {},
      h('div', { class: 'grow' },
        d.status === 'ready' ? h('button', { type: 'button', title: 'Read this document', onClick: () => void openReader(read, d.id, { title: d.title }) }, d.title) : h('span', {}, d.title),
        d.status === 'failed' ? h('small', { class: 'bad' }, d.error)
          : h('small', { class: d.unreadablePages.length ? 'warn' : undefined }, d.status === 'processing' ? 'Reading…' : d.unreadablePages.length ? `Ready, except ${d.unreadablePages.length === 1 ? 'page' : 'pages'} ${d.unreadablePages.join(', ')}` : `Ready, ${d.sample ? 'fictional sample' : `added ${timeAgo(d.addedAt)}`}`)),
      manage || d.status === 'failed' ? button('', { icon: 'trash', kind: 'ghost', title: `Remove ${d.title}`, onClick: async () => {
        if (d.status === 'ready' && !d.sample && !(await confirmDialog(`Jasmine will forget “${d.title}” and delete its copy of the file.`, { title: 'Remove this document?', confirmLabel: 'Remove', danger: true }))) return;
        try { await api.del(`/api/desk/documents/${encodeURIComponent(d.id)}`); await refresh(); } catch (error) { toast(error.message, 'error'); }
      } }) : null)));
    panels.add(draw);
    draw();
    return { el: h('div', { class: 'docs' }, manage ? null : h('h2', {}, sample() ? 'The sample documents' : 'Your documents'), list, manage ? dropZone(true) : button('Add or remove documents', { kind: 'ghost', icon: 'folder', onClick: openDocuments })), dispose: () => panels.delete(draw) };
  }

  function openDocuments() {
    const panel = documentsPanel(true);
    modal({ title: 'Documents', body: panel.el, onClose: panel.dispose });
  }

  /* ---------- sharing ---------- */

  function openTeam() {
    const box = h('div', { class: 'stack' });
    const dialog = modal({ title: 'Share with your team', body: box });
    const draw = () => {
      if (!state.canShare) {
        return fill(box, h('p', {}, 'Right now this workspace has no access key, so it answers only on this computer. To let teammates open it, restart Jasmine with a key on an address they can reach:'),
          h('pre', { class: 'mono', style: { overflowX: 'auto' } }, 'JASMINE_API_KEY=choose-a-long-secret HOST=0.0.0.0 npm start'),
          h('p', { class: 'muted' }, 'You sign in with that key. Teammates never need it; they get a separate link that can only ask questions.'),
          h('p', {}, h('a', { href: 'https://github.com/topherchris420/Jasmine/blob/master/docs/ANSWER_DESK.md#share-it-with-one-team', target: '_blank', rel: 'noopener' }, 'Read the sharing guide')));
      }
      if (!state.team) {
        const hosts = state.hosts;
        return fill(box, h('p', {}, 'Teammates get a link to a page that can ask questions and read these documents. It can’t open Studio, change documents or run anything else.'),
          state.accessKey ? null : h('p', {}, 'The page opens to people on the same network as this computer, while Jasmine is running. Studio stays on this computer only.'),
          h('p', {}, 'Anyone with the link can use it. Their questions are kept in Runs, so you can see what your documents don’t cover. The page tells them so.'),
          hosts.length ? h('div', { class: 'callout callout-warning' }, icon('globe'), h('p', {}, `Their questions and passages from these documents will be sent to ${hosts.join(' and ')}.`)) : null,
          h('div', {}, button(hosts.length ? `Share and allow ${hosts.join(' and ')}` : 'Create the link', { kind: 'primary', onClick: (e) => busy(e.currentTarget, async () => { try { await api.post('/api/desk/team', { allow: hosts }); await refresh(); draw(); } catch (error) { toast(error.message, 'error'); } }) })));
      }
      const link = `${state.team.address ?? location.origin}/desk.html#${state.team.code}`;
      const box2 = h('input', { class: 'input', readonly: true, value: link, 'aria-label': 'Team link', onFocus: (e) => e.target.select() });
      return fill(box, h('p', {}, 'Send this link to your team. New documents show up for them as soon as they’re ready here.'),
        h('div', { class: 'team-link' }, box2, button('Copy', { kind: 'primary', icon: 'copy', onClick: async () => { try { await navigator.clipboard.writeText(link); toast('Link copied', 'success'); } catch { box2.focus(); toast('Press Ctrl+C or ⌘C to copy', 'info'); } } })),
        state.team.address ? h('p', { class: 'muted' }, 'It works on phones and computers on this network. If your computer asks whether Jasmine (Node.js) may accept connections, allow it. The address can change when this computer joins another network; copy the link again from here.')
          : /^(localhost|127\.|\[::1\])/.test(location.hostname) ? h('p', { class: 'muted' }, 'You opened Jasmine on this computer’s own address. Replace that part of the link with an address your team can reach.') : null,
        h('div', { class: 'row row-wrap' },
          button('Make a new link', { icon: 'refresh', onClick: async () => { if (await confirmDialog('The current link stops working for everyone who has it.', { title: 'Make a new link?', confirmLabel: 'Make a new link' })) { try { await api.post('/api/desk/team', { allow: state.hosts }); await refresh(); draw(); } catch (error) { toast(error.message, 'error'); } } } }),
          button('Stop sharing', { onClick: async () => { try { await api.del('/api/desk/team'); await refresh(); dialog.close(); toast('The team link no longer works', 'success'); } catch (error) { toast(error.message, 'error'); } } })));
    };
    draw();
  }

  /* ---------- what to fix ---------- */

  async function drawGaps() {
    if (!own().length) return gaps.classList.add('hidden');
    const list = await api.get('/api/desk/gaps').catch(() => []);
    if (disposed) return undefined;
    gaps.classList.toggle('hidden', !list.length);
    return fill(gaps, h('h2', { id: 'gaps-title' }, 'What to fix in your documents'),
      h('p', {}, 'Questions your documents couldn’t answer, places where they disagree, and answers that didn’t help. Update the document, and the entry goes away once the question is asked again.'),
      h('ul', {}, list.map((g) => h('li', {},
        h('div', {}, h('strong', {}, g.question), h('p', {}, g.outcome === 'conflict' ? `${g.places.map(placeOf).join(' and ')} say different things.` : g.outcome === 'missed' ? `Someone said the answer from ${g.places.map(placeOf).join(' and ')} didn’t help.` : 'No answer in your documents.', g.asked > 1 ? ` Asked ${g.asked} times.` : '')),
        h('a', { href: `/logs/${encodeURIComponent(g.runId)}`, 'data-link': '' }, timeAgo(g.last))))));
  }

  /* ---------- how the team uses it ---------- */

  const COLUMNS = [['questions', 'Questions'], ['answered', 'Answered'], ['notFound', 'No answer'], ['conflict', 'Disagreed'], ['failed', 'Failed'], ['opened', 'Source opened'], ['helped', 'Helped'], ['missed', 'Didn’t help']];

  async function drawUse() {
    const report = own().length ? await api.get('/api/desk/pilot').catch(() => null) : null;
    if (disposed) return undefined;
    const weeks = report?.weeks ?? [];
    use.classList.toggle('hidden', !weeks.length);
    if (!weeks.length) return undefined;
    const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const copy = async () => {
      const lines = [['Week of', ...COLUMNS.map(([, label]) => label)], ...weeks.map((w) => [day(w.from), ...COLUMNS.map(([key]) => w[key])])].map((row) => row.join('\t'));
      try { await navigator.clipboard.writeText([...lines, '', `To fix now: ${report.open}`, `Cleared so far: ${report.cleared}`].join('\n')); toast('Copied. It pastes into a spreadsheet.', 'success'); } catch { toast('Your browser blocked copying. Select the table instead.', 'error'); }
    };
    return fill(use, h('h2', { id: 'use-title' }, 'How your team uses it'),
      h('p', {}, `Questions asked from the team link. Yours aren’t counted, and nobody is named. ${plural(report.open, 'thing')} to fix now, ${report.cleared} cleared so far.`),
      h('div', { class: 'use-table', tabindex: '0', role: 'region', 'aria-labelledby': 'use-title' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Week of'), COLUMNS.map(([, label]) => h('th', { scope: 'col' }, label)))),
        h('tbody', {}, weeks.map((w) => h('tr', {}, h('th', { scope: 'row' }, day(w.from)), COLUMNS.map(([key]) => h('td', {}, String(w[key])))))))),
      button('Copy the numbers', { icon: 'copy', size: 'sm', onClick: () => void copy() }));
  }

  /* ---------- body ---------- */

  let shape = '';
  let idlePanel = null;
  function drawBody() {
    const next = !state.documents.length ? 'start' : `desk-${sample()}`;
    if (next === shape) return;
    shape = next;
    idlePanel?.dispose();
    desk?.destroy();
    desk = null;
    if (next === 'start') {
      fill(body, h('div', { class: 'start' }, dropZone(),
        h('div', { class: 'start-side' },
          h('div', {}, h('h2', {}, 'Just looking?'), h('p', {}, 'Load a fictional shop’s handbook, checklist and purchasing guide. Two of them disagree on purpose.'),
            button('Use the sample handbook', { icon: 'file', onClick: (e) => busy(e.currentTarget, async () => { try { await api.post('/api/desk/documents', { sample: true }); await refresh(); desk?.focus(); } catch (error) { toast(error.message, 'error'); } }) })),
          h('div', {}, h('h2', {}, 'Where your files go'), h('p', {}, state.hosts.length ? `Files are stored in this workspace. To answer, passages from them are sent to ${state.hosts.join(' and ')}. Jasmine asks you first.` : 'Files are stored in this workspace and nowhere else. If you connect a hosted model, Jasmine tells you what it would send and asks first.')))));
      return;
    }
    idlePanel = documentsPanel();
    desk = createDesk({
      suggestions: sample() ? SAMPLE_QUESTIONS : [], idle: idlePanel.el, readDocument: read, before,
      mark: async (body) => { await api.post('/api/desk/mark', body); if (body.helped === false) void drawGaps(); },
      ask: async (question, opts) => {
        const result = await askOver('/api/desk/ask', { question, allow: [...allowed] }, { ...opts, stream: api.stream });
        void drawGaps();
        if (result.offline) void refresh();
        return result;
      },
      runHref: (r) => (r.runId ? `/logs/${encodeURIComponent(r.runId)}` : null),
      modelNote: (r) => (r.model ? `Answered by ${r.model.split('::').at(-1).split('/').slice(1).join('/') || r.model} ${whereText(state.model)}${r.seconds ? ` in ${Math.max(1, Math.round(r.seconds))} seconds` : ''}.` : null),
      placeholder: sample() ? 'Ask the sample handbook' : 'What do you need to know?',
    });
    desk.setHint(...hint());
    fill(body, desk.el);
  }

  drawStatus();
  drawBody();
  void drawGaps();
  void drawUse();
  schedule();
  const awake = () => { if (document.visibilityState === 'visible') void refresh(); };
  document.addEventListener('visibilitychange', awake);
  if (state.documents.length && matchMedia?.('(pointer: fine)').matches) desk?.focus();
  const first = query?.get('q');
  if (first && ready().length) void desk?.submit(first);
  return () => { disposed = true; clearTimeout(timer); document.removeEventListener('visibilitychange', awake); desk?.destroy(); };
}
