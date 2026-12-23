import { api } from './api.js';
import { askOver, createDesk, headVine, openReader, whereText } from './desk-view.js';
import { button, fill, h } from './ui.js';

/* The page behind a team link: ask, and read the sources. The code stays in the address fragment, which browsers do not
   send to servers, and travels only in request bodies. */

const main = document.getElementById('main');
const code = decodeURIComponent(location.hash.slice(1));

async function start() {
  let info;
  try {
    info = await api.post('/api/desk/team/open', { code });
  } catch (error) {
    return fill(main, h('header', { class: 'desk-head print print-brushed-bottom' }, h('div', {}, h('h1', { class: 'display' }, error.status === 403 ? 'This link doesn’t work' : 'Can’t reach the handbook'), h('p', {}, error.status === 403 ? 'It may have been replaced or turned off. Ask the person who shared it for a new one.' : 'The computer that runs it may be off or on another network.'))), h('div', {}, button('Try again', { icon: 'refresh', kind: 'primary', onClick: start })));
  }
  const readDocument = (document) => api.post('/api/desk/team/document', { code, document });
  const idle = h('div', { class: 'docs' }, h('h2', {}, 'What you can ask about'), h('ul', { class: 'docs-list' }, info.documents.map((d) => h('li', {}, h('div', { class: 'grow' }, h('button', { type: 'button', onClick: () => void openReader(readDocument, d.id, { title: d.title }) }, d.title))))));
  const desk = createDesk({
    mark: (body) => api.post('/api/desk/team/mark', { code, ...body }),
    readDocument, idle, placeholder: 'What do you need to know?',
    ask: (question, opts) => askOver('/api/desk/team/ask', { code, question }, { ...opts, stream: api.stream }),
    modelNote: (r) => (r.model ? `Answered by ${info.model.model ?? 'the model'}${info.model.location === 'internet' ? ` ${whereText(info.model)}` : ', which runs for your team'}${r.seconds ? ` in ${Math.max(1, Math.round(r.seconds))} seconds` : ''}.` : null),
  });
  const notes = [
    !info.approved ? 'The model behind this page has changed. The person who shared it needs to share it again before it can answer.' : null,
    info.approved && info.model.state === 'offline' ? 'The model isn’t running right now. You can still read the documents, and asking will find passages that share your words.' : null,
  ].filter(Boolean);
  desk.setHint(`${info.hosts.length ? `Questions and passages are sent to ${info.hosts.join(' and ')}. ` : ''}Questions are saved without your name, so whoever runs this can see what the documents don’t cover and which answers helped.`);
  document.title = `Ask the handbook · ${info.name}`;
  fill(main, h('header', { class: 'desk-head print print-brushed-bottom' }, h('div', {}, h('h1', { class: 'display' }, 'Ask the handbook'), h('p', {}, 'Ask in plain English. You get a short answer and the passage it came from.')),
    notes.map((n) => h('div', { class: 'desk-note' }, h('p', {}, n)))), desk.el);
  headVine(main.querySelector('.desk-head'));
  if (matchMedia('(pointer: fine)').matches) desk.focus();
}
window.addEventListener('hashchange', () => location.reload());
void start();
