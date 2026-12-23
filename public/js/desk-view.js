/* Ask a question, read the answer beside the passage it came from. Shared by Studio, the team page and the recorded
   sample; each supplies `ask` and `readDocument`. Document and model text only ever becomes text nodes. */
import { blossom } from './blossom.js';
import { plant, vineCanvas } from './vine.js';
import { button, fill, h, icon, modal, toast } from './ui.js';

const LIST = /^\s*(?:[-*•–]|(\d{1,2})[.)])\s+/;
const looksLikeHeading = (line) => line.split(/\s+/).length <= 6 && /^\p{Lu}/u.test(line) && !/[.?!:;,]["'”’)]?$/.test(line);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A passage as its document lays it out. `ranges` are [start, end) offsets in `text`, shown as highlighter. */
export function renderPassage(text, ranges = []) {
  const out = h('div', { class: 'passage' });
  let offset = 0;
  let list = null;
  const lines = text.split('\n');
  const marked = (line, from) => {
    const nodes = [];
    let at = from;
    const end = from + line.length;
    for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
      const start = Math.max(a, at);
      const stop = Math.min(b, end);
      if (start >= stop) continue;
      if (start > at) nodes.push(text.slice(at, start));
      nodes.push(h('mark', {}, text.slice(start, stop)));
      at = stop;
    }
    if (at < end) nodes.push(text.slice(at, end));
    return nodes;
  };
  lines.forEach((line, i) => {
    const from = offset;
    offset += line.length + 1;
    if (!line.trim()) return;
    const item = LIST.exec(line);
    if (item) {
      const tag = item[1] ? 'ol' : 'ul';
      if (list?.tagName.toLowerCase() !== tag) { list = h(tag, item[1] ? { start: item[1] } : {}); out.append(list); }
      list.append(h('li', {}, marked(line.slice(item[0].length), from + item[0].length)));
      return;
    }
    list = null;
    out.append(h(i === 0 && lines.length > 1 && looksLikeHeading(line.trim()) ? 'h4' : 'p', {}, marked(line, from)));
  });
  return out;
}

const inline = (label) => label?.replace(/^(Page|Slide|Sheet|Row)(?= \d)/, (w) => w.toLowerCase());
export const placeOf = (c) => [c.title, inline(c.location?.label)].filter(Boolean).join(', ');

/** One entry per passage: two quotes from the same place are two highlights on one page, not two pages. */
export function byPassage(citations) {
  const out = new Map();
  for (const c of citations) {
    const seen = out.get(c.passageId);
    if (seen) seen.ranges.push([c.start, c.end]);
    else out.set(c.passageId, { ...c, ranges: [[c.start, c.end]] });
  }
  return [...out.values()];
}

/** Opens the whole document with one passage in view, so a quote can be read in its surroundings. */
export async function openReader(readDocument, documentId, cited, onOpen) {
  const body = h('div', { class: 'reader', tabindex: '0', 'aria-label': 'Document text' }, h('p', { class: 'muted' }, 'Opening the document…'));
  const dialog = modal({ title: cited?.title ?? 'Document', body, wide: true });
  dialog.el.classList.add('reader-dialog');
  try {
    const doc = await readDocument(documentId);
    onOpen?.();
    dialog.el.querySelector('h2').textContent = doc.title;
    let place = null;
    const page = cited?.location?.page;
    fill(body,
      doc.original ? h('p', { class: 'reader-original' }, h('a', { href: `${doc.original}${cited?.location?.unit === 'page' ? `#page=${page}` : ''}`, target: '_blank', rel: 'noopener' }, cited?.location?.unit === 'page' ? `Open the PDF at page ${page}` : 'Open the original file'), ' to compare it with the text Jasmine read below.') : null,
      doc.passages.map((p) => {
        const label = p.location?.label ?? null;
        const heading = label && label !== place ? h('h3', { class: 'reader-place' }, label) : null;
        place = label;
        const here = p.id === cited?.passageId;
        return [heading, h('div', { class: here ? 'reader-here' : undefined }, renderPassage(p.text, here ? cited.ranges ?? [] : []))];
      }));
    (body.querySelector('mark') ?? body.querySelector('.reader-here'))?.scrollIntoView?.({ block: 'center' });
    body.focus({ preventScroll: true });
  } catch (error) {
    fill(body, h('p', { role: 'alert' }, error.message));
  }
}

/** One source, drawn as the page it came from. */
function sheet(c, readDocument, onOpen) {
  return h('article', { class: ['sheet', c.ranges ? '' : 'sheet-plain'] },
    h('header', {}, h('h3', {}, c.title), c.location ? h('span', { class: 'sheet-place' }, c.location.label) : null),
    renderPassage(c.passage ?? c.text, c.ranges ?? []),
    h('footer', {}, button('Read it in the document', { kind: 'ghost', size: 'sm', icon: 'file', onClick: () => void openReader(readDocument, c.documentId, c, onOpen) })));
}

/** The plant on the printed head of an Ask page. */
export function headVine(header) {
  const vine = vineCanvas('desk-vine');
  header.prepend(vine);
  plant(vine, (w, hgt) => (w < 940 ? [] : [
    { d: `M${w * 0.86} ${hgt + 20}C${w * 0.8} ${hgt * 0.8} ${w * 0.97} ${hgt * 0.7} ${w * 0.9} ${hgt * 0.42}S${w * 0.98} ${hgt * 0.12} ${w * 0.93} -24`, width: 4, leaf: 1.15, step: 50, sprays: [{ at: 0.44, side: 1, open: 1, buds: 2, scale: 1.3 }, { at: 0.72, side: -1, open: 2, buds: 1, scale: 1.35 }] },
  ]), { seed: 5, now: true });
}

const STAGES = {
  waiting: () => 'Starting…',
  searching: () => 'Looking through your documents',
  reading: (d) => (d.passages ? `Reading ${plural(d.passages, 'passage')} from ${plural(d.documents, 'document')}` : 'Reading'),
  checking: () => 'Checking the quotes against the documents',
};

export function createDesk({ ask, readDocument, mark = null, suggestions = [], idle = null, runHref, modelNote, placeholder = 'Ask how something is done', emptyHint = '', before = null }) {
  const field = h('textarea', { id: 'desk-question', class: 'desk-input', rows: 1, maxlength: 500, placeholder, enterkeyhint: 'send', autocomplete: 'off' });
  const send = button('Ask', { kind: 'primary', type: 'submit', class: 'desk-send' });
  const hint = h('p', { class: 'desk-hint' }, emptyHint);
  const status = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  // Folded while Jasmine looks, open once the words are found in a document, half open when documents disagree.
  const bloom = blossom({ size: 76, state: 'bud', className: 'desk-bloom' });
  const answer = h('div', { class: 'desk-said' });
  const said = h('section', { class: 'desk-answer', 'aria-label': 'Answer' }, bloom, answer);
  const more = h('div', { class: 'desk-more' });
  const source = h('aside', { class: 'desk-source', 'aria-label': 'Source passages' });
  const chips = h('div', { class: 'desk-suggest' });
  const earlier = h('nav', { class: 'desk-earlier', 'aria-label': 'Earlier questions' });
  const history = [];
  let working = null;

  const grow = () => { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight, 160)}px`; };
  const form = h('form', { class: 'desk-ask', onSubmit: (e) => { e.preventDefault(); void submit(field.value); } },
    h('label', { for: 'desk-question', class: 'sr-only' }, 'Your question'),
    h('div', { class: 'desk-field' }, field, send), hint);
  field.addEventListener('input', grow);
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });

  const el = h('div', { class: 'desk' }, h('div', { class: 'desk-top' }, form, chips), said, source, more, earlier);

  function drawIdle() {
    fill(answer);
    fill(more);
    fill(source, idle);
    el.classList.toggle('desk-idle', true);
    fill(chips, suggestions.length ? [h('p', { id: 'desk-try' }, 'Try one of these'), h('ul', { 'aria-labelledby': 'desk-try' }, suggestions.map((q) => h('li', {}, h('button', { type: 'button', onClick: () => void submit(q) }, q))))] : null);
  }

  function drawEarlier(current) {
    const others = history.filter((x) => x !== current);
    fill(earlier, others.length ? [h('h2', {}, 'Earlier'), h('ul', {}, others.slice(0, 6).map((x) => h('li', {}, h('button', { type: 'button', onClick: () => show(x) }, x.question))))] : null);
  }

  async function submit(raw) {
    const question = raw.trim();
    if (!question) { field.focus(); return; }
    if (working) return;
    if (before && !(await before(question, { answer, retry: () => void submit(question) }))) { el.classList.remove('desk-idle'); fill(source); fill(chips); return; }
    field.value = question;
    grow();
    el.classList.remove('desk-idle');
    const controller = new AbortController();
    working = controller;
    send.disabled = true;
    const label = h('p', { class: 'desk-stage' }, STAGES.waiting());
    const clock = h('span', { class: 'desk-clock' });
    const started = Date.now();
    const tick = setInterval(() => { const s = Math.round((Date.now() - started) / 1000); if (s >= 5) clock.textContent = `${s} seconds. A model on your own computer can need a moment.`; }, 1000);
    fill(chips);
    fill(more);
    bloom.dataset.state = 'working';
    fill(answer, h('h2', { class: 'desk-asked' }, question), h('div', { class: 'desk-working' }, label, clock, button('Stop', { kind: 'ghost', size: 'sm', onClick: () => controller.abort() })));
    fill(source, h('div', { class: 'sheet sheet-waiting', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i')));
    status.textContent = 'Working on it';
    try {
      const result = await ask(question, {
        signal: controller.signal,
        onProgress: (d) => { const text = (STAGES[d.stage] ?? STAGES.reading)(d); label.textContent = text; status.textContent = text; },
      });
      const entry = { question, ...result };
      history.unshift(entry);
      show(entry, true);
    } catch (error) {
      if (controller.signal.aborted) { drawIdle(); status.textContent = 'Stopped'; field.focus(); return; }
      show({ question, outcome: 'failed', message: error.message, passages: [] }, true);
    } finally {
      clearInterval(tick);
      working = null;
      send.disabled = false;
    }
  }

  function show(r, fresh = false) {
    el.classList.remove('desk-idle');
    fill(chips);
    const heading = h('h2', { class: 'desk-asked', tabindex: '-1' }, r.question);
    bloom.dataset.state = { answered: 'open', conflict: 'half' }[r.outcome] ?? 'bud';
    fill(answer, heading, OUTCOMES[r.outcome](r));
    fill(source, sheets(r));
    fill(more, r.outcome === 'failed' || r.outcome === 'unrecorded' ? null : tools(r));
    source.classList.toggle('fresh', fresh);
    drawEarlier(r);
    status.textContent = '';
    if (fresh) {
      heading.focus({ preventScroll: true });
      said.scrollIntoView?.({ block: 'nearest', behavior: matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      field.value = '';
      grow();
    }
  }

  // Counting what helped must never get in the way of reading an answer.
  const note = (r, what) => (mark && r.mark ? mark({ mark: r.mark, ...what }) : Promise.resolve()).catch(() => {});

  function verdict(r) {
    if (!mark || !r.mark || r.outcome !== 'answered') return null;
    const box = h('div', { class: 'answer-verdict', role: 'group', 'aria-label': 'Did this answer your question?' });
    const say = (helped) => { r.helped = helped; void note(r, { helped }); draw(); box.querySelector('p').focus(); };
    const draw = () => fill(box, r.helped === undefined
      ? [h('span', {}, 'Did this answer your question?'), button('Yes', { size: 'sm', onClick: () => say(true) }), button('No', { size: 'sm', onClick: () => say(false) })]
      : h('p', { tabindex: '-1' }, r.helped ? 'Thanks. Noted.' : 'Thanks. It’s on the list of things to fix. Check with a person before you act on this one.'));
    draw();
    return box;
  }

  const sheets = (r) => (r.outcome === 'answered' || r.outcome === 'conflict'
    ? byPassage(r.citations).map((c) => sheet(c, readDocument, () => note(r, { opened: true })))
    : (r.closest ?? r.passages ?? []).length
      ? [h('p', { class: 'source-note' }, r.outcome === 'failed' || r.outcome === 'unrecorded' ? 'These passages share words with your question. No AI chose them.' : 'The nearest reading Jasmine found. It may not answer your question.'),
        ...(r.outcome === 'not_found' ? r.closest.slice(0, 1) : r.closest ?? r.passages).map((p) => sheet({ ...p, passageId: p.id }, readDocument))]
      : null);

  const jump = (c, i) => button(placeOf(c), { kind: 'ghost', size: 'sm', icon: 'file', class: 'cite', title: 'Show this passage', onClick: () => {
    const target = source.querySelectorAll('.sheet')[i];
    target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    target?.classList.remove('nudge');
    void target?.offsetWidth;
    target?.classList.add('nudge');
  } });

  const OUTCOMES = {
    answered: (r) => [
      r.wording === 'source'
        ? h('div', { class: 'answer-source' }, h('p', { class: 'answer-kind' }, r.citations.length > 1 ? 'In the documents’ own words' : 'In the document’s own words'), renderPassage(r.answer))
        : h('p', { class: 'answer-text' }, r.answer),
      h('div', { class: 'cites' }, h('span', {}, 'From'), byPassage(r.citations).map(jump))],
    conflict: (r) => [
      h('p', { class: 'answer-text' }, 'Your documents disagree about this.'),
      h('p', { class: 'answer-more' }, 'Both passages are shown, and Jasmine won’t pick one for you. Ask whoever looks after these documents which is right.'),
      h('div', { class: 'cites' }, h('span', {}, 'Compare'), byPassage(r.citations).map(jump))],
    not_found: (r) => [
      h('p', { class: 'answer-text' }, 'Your documents don’t answer this.'),
      h('p', { class: 'answer-more' }, r.reason === 'unverified' ? 'The model suggested an answer, but Jasmine could not find its words in your documents, so it is not shown.'
          : 'Jasmine looked and found no passage that settles it, so it isn’t guessing. Ask a person, then add the answer to your documents.')],
    unrecorded: () => [
      h('p', { class: 'answer-text' }, 'This question wasn’t recorded.'),
      h('p', { class: 'answer-more' }, 'No model runs on this page, so it can’t answer anything new. Pick one of the questions below, or run Jasmine to ask your own.'),
      h('div', { class: 'answer-tools' }, button('See the recorded questions', { onClick: () => { drawIdle(); field.focus(); } }))],
    failed: (r) => [
      h('p', { class: 'answer-text' }, r.message),
      r.detail && r.detail !== r.message ? h('p', { class: 'answer-more' }, r.detail) : null,
      h('div', { class: 'answer-tools' }, button('Try again', { icon: 'refresh', onClick: () => void submit(r.question) }), r.offline && runHref ? h('a', { class: 'btn btn-ghost', href: '/setup', 'data-link': '' }, 'Set up your model') : null)],
  };

  function tools(r) {
    const read = r.considered?.length ?? 0;
    const documents = new Set((r.considered ?? []).map((p) => p.documentId ?? p.title)).size;
    const quoted = r.citations?.length ?? 0;
    const checks = [
      read ? `Read ${plural(read, 'passage')} from ${plural(documents, 'document')}.` : null,
      quoted ? 'The highlighted words are copied from the document, letter for letter.' : null,
      r.reason === 'different_figures' ? 'Jasmine compared the figures in both passages itself. This did not depend on the model.' : null,
      r.outcome === 'answered' && r.wording === 'model' ? 'The answer above is the model’s summary. It was checked for figures the passage doesn’t contain and for a changed meaning. The passage is what counts.' : null,
      r.outcome === 'answered' && r.wording === 'source' ? 'Jasmine shows the passage itself here because it is a list of steps, or because the model’s summary did not match it.' : null,
      r.rejectedQuotes ? `${plural(r.rejectedQuotes, 'quote')} from the model ${r.rejectedQuotes === 1 ? 'was' : 'were'} not in the documents and ${r.rejectedQuotes === 1 ? 'was' : 'were'} thrown away.` : null,
      modelNote?.(r) ?? null,
    ].filter(Boolean);
    const href = runHref?.(r);
    return [
      h('div', { class: 'answer-tools' }, quoted ? button('Copy with source', { icon: 'copy', onClick: () => void copy(r) }) : null),
      verdict(r),
      h('details', { class: 'answer-check' }, h('summary', {}, 'How this was checked'), h('ul', {}, checks.map((c) => h('li', {}, c))), href ? h('p', {}, h('a', { href, 'data-link': '' }, 'See every step of this run')) : null)];
  }

  async function copy(r) {
    const lines = [r.question, '', r.outcome === 'conflict' ? 'The documents disagree:' : r.answer, '', ...r.citations.map((c) => `${placeOf(c)}: “${c.quote.replace(/\s*\n\s*/g, ' ')}”`)];
    try {
      await copyText(lines.join('\n'));
      toast('Copied with its source', 'success', 2500);
    } catch {
      toast('Your browser blocked copying. Select the text instead.', 'error');
    }
  }

  const shortcut = (e) => {
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') && !document.querySelector('dialog[open]')) { e.preventDefault(); field.focus(); }
    if (e.key === 'Escape' && working) working.abort();
  };
  document.addEventListener('keydown', shortcut);
  drawIdle();
  el.append(status);
  return {
    el, submit, focus: () => field.focus({ preventScroll: true }),
    setIdle(node) { idle = node; if (el.classList.contains('desk-idle')) fill(source, idle); },
    setHint(...text) { fill(hint, ...text); },
    destroy() { working?.abort(); document.removeEventListener('keydown', shortcut); },
  };
}

/** Browsers offer the clipboard only over HTTPS or on this computer. A team link on an office network is neither. */
async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext !== false) return navigator.clipboard.writeText(text);
  const back = document.activeElement;
  const box = h('textarea', { readonly: true, 'aria-hidden': 'true', style: { position: 'fixed', top: '0', opacity: '0' } });
  box.value = text;
  document.body.append(box);
  box.select();
  const copied = document.execCommand('copy');
  box.remove();
  back?.focus?.({ preventScroll: true });
  if (!copied) throw new Error('Copying is blocked');
}

/** Reads a desk event stream (`progress`, then `answer` or `failed`). */
export function askOver(path, body, { stream, signal, onProgress }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const stop = stream(path, body, (event, data) => {
      if (event === 'progress') onProgress(data);
      if (event === 'answer') { settled = true; resolve(data); }
      if (event === 'failed') { settled = true; resolve({ ...data, outcome: 'failed' }); }
    }, (error) => { if (!settled) reject(error ?? new Error('The connection closed before an answer arrived. Try again.')); });
    signal.addEventListener('abort', () => { stop(); reject(new DOMException('Stopped', 'AbortError')); }, { once: true });
  });
}

/** “LFM3-1.7B on this computer”, in the words a newcomer would use. */
export function whereText(model) {
  return model.location === 'this-computer' ? 'on this computer' : model.location === 'your-network' ? 'on your network' : model.location === 'internet' ? `at ${model.host}` : '';
}

export { icon };
