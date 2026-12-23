import { blossom } from './blossom.js';
import { byPassage, openReader, placeOf, renderPassage } from './desk-view.js';
import { button, fill, h } from './ui.js';
import { plant, trainVine } from './vine.js';

/* The public front page. It replays answers recorded from a real run and turns one 3D file; it never calls a model, a
   runtime or another site. */

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
$('brand-mark').append(blossom({ size: 34 }));

/* ---------- plants ---------- */

/** Curves are written for a 1440 × 900 poster and stretched to fit. */
const fit = (w, h, bw = 1440, bh = 900) => (d) => { let i = 0; return d.replace(/-?\d+(\.\d+)?/g, (n) => Math.round(Number(n) * (i++ % 2 ? h / bh : w / bw) * 10) / 10); };

plant($('poster-vine'), (w, h) => {
  const wide = w / h > 1;
  const p = wide ? fit(w, h) : fit(w, h, 390, 844);
  const s = wide ? Math.min(1.25, Math.max(0.8, w / 1440)) : 0.72;
  return wide ? [
    { d: p('M1500 960C1390 820 1330 716 1210 650C1040 560 976 520 960 400C940 262 1040 142 1180 118C1300 96 1390 60 1470 -30'), width: 4.6, step: 104 * s, leaf: 1.3 * s, sprays: [{ at: 0.24, side: -1, open: 4, buds: 4, scale: 1.35 * s }, { at: 0.49, side: -1, open: 4, buds: 5, scale: 1.55 * s, lean: 60 }, { at: 0.76, side: 1, open: 4, buds: 5, scale: 1.4 * s }] },
    { d: p('M1210 650C1150 690 1090 730 1056 790C1034 830 1026 880 1030 960'), width: 3, step: 92 * s, leaf: 0.94 * s, from: 0.2, delay: 0.45, span: 0.5, sprays: [{ at: 0.62, side: -1, open: 2, buds: 4, scale: 0.95 * s, lean: 30 }] },
  ] : [
    { d: p('M430 400C400 372 392 330 366 288C338 240 270 226 206 214C126 198 96 150 40 122C16 110 -10 106 -40 112'), width: 3.4, step: 72, leaf: s * 0.94, sprays: [{ at: 0.36, side: 1, open: 4, buds: 4, scale: 0.92, lean: 10 }, { at: 0.7, side: 1, open: 3, buds: 4, scale: 0.8 }] },
  ];
}, { seed: 7, front: $('poster-front'), now: true });

plant($('studio-vine'), (w, h) => { const p = fit(w, h); if (w < 700) return []; return [{ d: p('M-40 520C70 500 176 440 196 340C214 250 150 190 84 130C40 90 20 40 30 -40'), width: 3.6, step: 96, leaf: 1.05, sprays: [{ at: 0.3, side: 1, open: 3, buds: 4, scale: 1 }, { at: 0.72, side: -1, open: 2, buds: 3, scale: .95 }] }]; }, { seed: 21 });
plant($('closing-vine'), (w, h) => { const p = fit(w, h, 1440, 700); const s = Math.max(0.62, Math.min(1.2, w / 1440)); return [{ d: p('M1480 200C1300 160 1180 260 1040 236C860 206 760 110 560 150C380 186 220 130 -40 210'), width: 4, step: 100 * s, leaf: 1.15 * s, sprays: [{ at: 0.16, side: 1, open: 4, buds: 5, scale: 1.25 * s }, { at: 0.44, side: -1, open: 3, buds: 5, scale: 1.1 * s }, { at: 0.72, side: 1, open: 4, buds: 4, scale: 1.2 * s }] }]; }, { seed: 40 });

/* ---------- the garden of questions ---------- */

const plain = (text) => text.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const buttons = [...document.querySelectorAll('#questions button')];
const marks = new Map(buttons.map((b) => { const mark = blossom({ size: 74, state: 'bud' }); b.prepend(mark); return [b, mark]; }));
let sample = null;
const load = () => (sample ??= fetch('/sample/desk.json').then((r) => { if (!r.ok) throw new Error(); return r.json(); }).catch(() => { sample = null; throw new Error('The recorded answers could not load. Check your connection and touch the bud again.'); }));

function slip(citation, passages, readDocument) {
  const passage = passages.get(citation.passageId ?? citation.id);
  return h('article', { class: ['slip', citation.ranges ? '' : 'slip-faint'] },
    h('header', {}, h('strong', {}, citation.title), citation.location ? h('span', {}, citation.location.label) : null),
    renderPassage(passage.text, citation.ranges ?? []),
    h('footer', {}, button('Read the whole document', { kind: 'ghost', size: 'sm', onClick: () => void openReader(readDocument, citation.documentId, { ...citation, passageId: citation.passageId ?? citation.id }) })));
}

const SAYS = {
  answered: (a) => [h('p', { class: 'garden-says' }, a.wording === 'source' ? 'It’s in the documents, so here are their own words.' : a.answer), h('p', { class: 'garden-state' }, 'It opened. The highlighted words settle the question.')],
  conflict: () => [h('p', { class: 'garden-says' }, 'Your documents disagree about this.'), h('p', { class: 'garden-state' }, 'Half open. Jasmine shows both passages and won’t pick one for you.')],
  not_found: () => [h('p', { class: 'garden-says' }, 'Your documents don’t answer this.'), h('p', { class: 'garden-state' }, 'Still a bud. Jasmine isn’t guessing; this is only the nearest passage.')],
};
const STATE = { answered: 'open', conflict: 'half', not_found: 'bud' };
let turn = 0;

async function touch(chosen, { scroll = true } = {}) {
  const mine = ++turn;
  for (const b of buttons) b.setAttribute('aria-current', b === chosen ? 'true' : 'false');
  const mark = marks.get(chosen);
  if (mark.dataset.state === 'bud') mark.dataset.state = 'working';
  try {
    const [{ recorded, documents, answers }] = await Promise.all([load(), new Promise((r) => setTimeout(r, calm ? 0 : 650))]);
    if (mine !== turn) { if (mark.dataset.state === 'working') mark.dataset.state = 'bud'; return; }
    const found = answers.find((a) => plain(a.question) === plain(chosen.textContent));
    const passages = new Map(documents.flatMap((d) => d.passages.map((p) => [p.id, { ...p, title: d.title, documentId: d.id }])));
    const readDocument = async (id) => documents.find((d) => d.id === id);
    mark.dataset.state = STATE[found.outcome];
    const slips = found.citations.length ? byPassage(found.citations) : found.closest.map((id) => passages.get(id)).slice(0, 1);
    fill($('answer'), h('h3', {}, found.question), SAYS[found.outcome](found),
      h('div', { class: ['slips', 'fresh', slips.length > 1 ? 'slips-pair' : ''] }, slips.map((c) => slip(c, passages, readDocument))),
      h('p', { class: 'garden-took' }, `${recorded.model} took ${Math.round(found.seconds)} seconds to answer this on a computer without a graphics card.`));
    if (scroll && $('answer').getBoundingClientRect().top > innerHeight * 0.55) $('answer').scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  } catch (error) {
    if (mark.dataset.state === 'working') mark.dataset.state = 'bud';
    if (mine === turn) fill($('answer'), h('p', { class: 'garden-says', role: 'alert' }, error.message));
  }
}
for (const b of buttons) b.addEventListener('click', () => void touch(b));

trainVine($('questions'), $('garden-vine'));
const first = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { first.disconnect(); if (!turn) void touch(buttons[0], { scroll: false }); } }, { threshold: 0.35 });
first.observe($('questions'));

/* ---------- five petals, five checks ---------- */

const petals = [...document.querySelectorAll('[data-petal]')];
const checks = [...document.querySelectorAll('#checks li')];
const light = (i) => { petals.forEach((p, n) => p.classList.toggle('lit', n === i)); checks.forEach((c, n) => c.classList.toggle('lit', n === i)); };
checks.forEach((c, i) => { c.addEventListener('pointerenter', () => light(i)); petals[i].addEventListener('pointerenter', () => light(i)); });
const opened = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { opened.disconnect(); document.querySelector('.petals').classList.add('opened'); } }, { threshold: 0.3 });
opened.observe(document.querySelector('.petals-flower'));

/* ---------- which computer ---------- */

const choices = [...document.querySelectorAll('[data-os]')];
function choose(os) {
  for (const c of choices) c.setAttribute('aria-pressed', String(c.dataset.os === os));
  for (const step of document.querySelectorAll('[data-for]')) step.hidden = step.dataset.for !== os;
}
for (const c of choices) c.addEventListener('click', () => choose(c.dataset.os));
const agent = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent}`;
const phone = /iPhone|iPad|Android/i.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
if (/Win/i.test(agent)) choose('windows');
else if (/Linux|X11|CrOS/i.test(agent) && !phone) choose('linux');
if (phone) $('download').parentElement.append(h('span', { class: 'plant-phone' }, 'Jasmine runs on a computer. Open this page there to download it.'));

/* ---------- the blossom you can turn ---------- */

const lift = new IntersectionObserver(async (entries) => {
  if (!entries.some((e) => e.isIntersecting)) return;
  lift.disconnect();
  try {
    const { turntable } = await import('./ar-view.js');
    const canvas = await turntable('/sample/blossom.glb', 'the jasmine blossom', { drift: !calm });
    $('lift').append(canvas);
    $('lift').classList.add('solid');
    $('lift-hint').hidden = false;
  } catch { /* the flat picture stays */ }
}, { rootMargin: '200px' });
lift.observe($('lift'));
if (document.createElement('a').relList?.supports?.('ar')) $('lift-ar').hidden = false;
