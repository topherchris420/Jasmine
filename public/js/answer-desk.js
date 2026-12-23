import { createDesk, headVine, openReader } from './desk-view.js';
import { button, fill, h } from './ui.js';

/* The no-account sample. It replays answers recorded from a real run; nothing here calls a model or a runtime. */

const mount = document.getElementById('desk');
const key = (text) => text.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const COMMON = new Set('a an and any are as at be by can do does for from get have how i if im in is it its may me much must my not of on or should so that the there this to up was we what when where which who will with you your work long many'.split(' '));

async function start() {
  const { recorded, documents, answers } = await fetch('/sample/desk.json').then((r) => { if (!r.ok) throw new Error('The sample could not load. Reload the page to try again.'); return r.json(); });
  const passages = new Map(documents.flatMap((d) => d.passages.map((p) => [p.id, { ...p, title: d.title, documentId: d.id }])));
  const date = new Date(`${recorded.date}T12:00:00`).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' });
  document.getElementById('recorded').append(` They came from ${recorded.model}, running on an ordinary computer on ${date}.`);
  const full = (a) => ({ ...a, citations: a.citations.map((c) => ({ ...c, passage: passages.get(c.passageId).text })), closest: a.closest.map((id) => passages.get(id)), considered: a.considered.map((id) => passages.get(id)) });

  /** Passages sharing the most uncommon words with a question nobody recorded. */
  const nearest = (question) => {
    const words = new Set(key(question).split(' ').filter((w) => w.length > 2 && !COMMON.has(w)).map((w) => w.replace(/(ing|ed|s)$/, '')));
    return [...passages.values()].map((p) => ({ p, score: [...words].filter((w) => key(`${p.location?.section ?? ''} ${p.text}`).split(' ').some((t) => t === w || (w.length > 3 && t.startsWith(w)))).length }))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 2).map((x) => x.p);
  };

  const readDocument = async (id) => documents.find((d) => d.id === id);
  const idle = h('div', { class: 'docs' }, h('h2', {}, 'What’s in the sample'), h('ul', { class: 'docs-list' }, documents.map((d) => h('li', {}, h('div', { class: 'grow' }, h('button', { type: 'button', onClick: () => void openReader(readDocument, d.id, { title: d.title }) }, d.title), h('small', {}, d.original.endsWith('.pdf') ? 'PDF, 4 pages' : 'Text'))))));
  const desk = createDesk({
    suggestions: answers.map((a) => a.question), idle, readDocument, placeholder: 'Pick one below, or type your own',
    ask: async (question) => {
      const found = answers.find((a) => key(a.question) === key(question));
      if (found) return full(found);
      return { outcome: 'unrecorded', citations: [], closest: nearest(question), considered: [] };
    },
    modelNote: (r) => (r.seconds ? `Recorded from ${recorded.model} on ${date}. It took ${Math.round(r.seconds)} seconds on a computer without a graphics card.` : null),
  });
  fill(mount, desk.el);
  const wanted = new URLSearchParams(location.search).get('q');
  if (wanted) void desk.submit(wanted);
}

headVine(document.querySelector('.desk-head'));
start().catch((error) => fill(mount, h('p', { role: 'alert' }, error.message), button('Reload', { onClick: () => location.reload() })));

// Served by a running workspace rather than the public site: point straight at it.
if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) document.getElementById('here').hidden = false;
