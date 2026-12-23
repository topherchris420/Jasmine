// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn(), stream: vi.fn(), upload: vi.fn() }));
vi.mock('../public/js/api.js', () => ({ api: mocked }));
const { render } = await import('../public/js/pages/ask.js');
const { createDesk, renderPassage } = await import('../public/js/desk-view.js');

const main = () => document.querySelector('main');
const click = (text) => [...document.querySelectorAll('button')].findLast((b) => b.textContent.includes(text)).click();
const LOCAL = { state: 'ready', connectionId: 'c', name: 'Ollama', model: 'llama3.2', location: 'this-computer', host: '127.0.0.1', error: null };
const doc = (over = {}) => ({ id: 'd1', title: 'Handbook', status: 'ready', error: null, passages: 1, sample: false, unreadablePages: [], fileId: 'f', addedAt: new Date().toISOString(), ...over });
const state = (over = {}) => ({ documents: [doc()], model: LOCAL, hosts: [], search: { by: 'words', name: '' }, workflow: { id: 'sop-answer-desk' }, team: null, accessKey: false, canShare: true, ...over });
const cite = (over = {}) => ({ passageId: 'd1:0', documentId: 'd1', title: 'Handbook', location: { page: 3, unit: 'page', section: null, label: 'Page 3' }, passage: 'Expenses\nClaim within 30 days. Attach the receipt.', quote: 'Claim within 30 days.', start: 9, end: 30, ...over });
const result = (over = {}) => ({ outcome: 'answered', reason: 'supported', answer: 'You have 30 days.', wording: 'model', citations: [cite()], rejectedQuotes: 0, closest: [], considered: [{ id: 'd1:0', documentId: 'd1', title: 'Handbook' }], runId: 'r1', model: 'openai/c::llama3.2', seconds: 4, ...over });

let dispose;
async function open(status, answer, gaps = [], pilot = { weeks: [], open: 0, cleared: 0 }) {
  mocked.get.mockImplementation(async (path) => (path === '/api/desk' ? structuredClone(status) : path === '/api/desk/gaps' ? gaps : path === '/api/desk/pilot' ? pilot : { ...doc(), original: '/api/desk/documents/d1/original', passages: [{ id: 'd1:0', text: cite().passage, location: cite().location }] }));
  mocked.stream.mockImplementation((_path, _body, onEvent) => { queueMicrotask(() => { onEvent('progress', { stage: 'reading', passages: 4, documents: 1 }); if (answer) onEvent(answer.outcome ? 'answer' : 'failed', answer); }); return vi.fn(); });
  dispose = await render(main(), {}, { query: new URLSearchParams() });
}
async function ask(question) {
  const field = document.querySelector('#desk-question');
  field.value = question;
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}
const text = () => main().textContent;

beforeEach(() => { dispose?.(); dispose = undefined; document.body.innerHTML = '<main></main>'; sessionStorage.clear(); vi.clearAllMocks(); });

describe('an answer and its evidence', () => {
  it('shows the answer beside the passage, with only the cited words highlighted', async () => {
    await open(state(), result());
    await ask('How long do I have?');
    await vi.waitFor(() => expect(document.querySelector('.answer-text')?.textContent).toBe('You have 30 days.'));
    expect([...document.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Claim within 30 days.']);
    expect(document.querySelector('.sheet header').textContent).toBe('HandbookPage 3');
    expect(document.querySelector('.cites').textContent).toContain('Handbook, page 3');
    expect(document.activeElement.textContent).toBe('How long do I have?');
    expect([...document.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/logs/r1')).toBe(true);
  });

  it('marks two quotes from one passage on a single page', async () => {
    await open(state(), result({ citations: [cite(), cite({ quote: 'Attach the receipt.', start: 31, end: 50 })] }));
    await ask('How long do I have?');
    await vi.waitFor(() => expect([...document.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Claim within 30 days.', 'Attach the receipt.']));
    expect(document.querySelectorAll('.sheet')).toHaveLength(1);
    expect(document.querySelectorAll('.cite')).toHaveLength(1);
  });

  it('gives both sides of a conflict the same weight and picks neither', async () => {
    await open(state(), result({ outcome: 'conflict', reason: 'different_figures', answer: '', wording: null, citations: [cite(), cite({ passageId: 'd2:0', documentId: 'd2', title: 'Guide', passage: 'Claim within 14 days.', quote: 'Claim within 14 days.', start: 0, end: 21 })] }));
    await ask('How long do I have?');
    await vi.waitFor(() => expect(text()).toContain('Your documents disagree about this.'));
    expect([...document.querySelectorAll('.sheet mark')].map((m) => m.textContent)).toEqual(['Claim within 30 days.', 'Claim within 14 days.']);
    expect(text()).toContain('won’t pick one');
  });

  it('says the documents don’t answer, and never highlights the nearest passage as if they did', async () => {
    await open(state(), result({ outcome: 'not_found', reason: 'not_in_documents', answer: '', wording: null, citations: [], closest: [{ id: 'd1:0', documentId: 'd1', title: 'Handbook', location: cite().location, text: cite().passage }] }));
    await ask('Can I bring my dog?');
    await vi.waitFor(() => expect(text()).toContain('Your documents don’t answer this.'));
    expect(document.querySelectorAll('mark')).toHaveLength(0);
    expect(text()).toContain('It may not answer your question.');
  });

  it('copies on an office network too, where the browser withholds its clipboard', async () => {
    let copied = '';
    vi.stubGlobal('isSecureContext', false);
    document.execCommand = () => { copied = document.activeElement?.value || document.querySelector('body > textarea')?.value; return true; };
    try {
      await open(state(), result());
      await ask('How long do I have?');
      await vi.waitFor(() => expect(document.querySelector('.answer-text')).toBeTruthy());
      click('Copy with source');
      await vi.waitFor(() => expect(copied).toContain('Handbook, page 3: “Claim within 30 days.”'));
      expect(document.querySelector('body > textarea')).toBeNull();
    } finally { delete document.execCommand; vi.unstubAllGlobals(); }
  });

  it('puts hostile document and model text on the page as text', async () => {
    const evil = '<img src=x onerror="window.owned=1"><script>window.owned=1</script>';
    await open(state(), result({ answer: evil, citations: [cite({ title: evil, passage: evil, quote: evil, start: 0, end: evil.length })] }));
    await ask(evil);
    await vi.waitFor(() => expect(document.querySelector('.answer-text')?.textContent).toBe(evil));
    expect(main().querySelector('img, script')).toBeNull();
    expect(document.querySelector('mark').textContent).toBe(evil);
    expect(window.owned).toBeUndefined();
  });

  it('keeps highlight positions exact across lists and line breaks', () => {
    const passage = 'Steps:\n- Lock the door.\n- Set the alarm.';
    const el = renderPassage(passage, [[9, passage.length]]);
    expect([...el.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Lock the door.', 'Set the alarm.']);
    expect(el.querySelectorAll('li')).toHaveLength(2);
  });

  it('opens the whole document at the cited page', async () => {
    await open(state(), result());
    await ask('How long do I have?');
    await vi.waitFor(() => expect(document.querySelector('.sheet mark')).not.toBeNull());
    click('Read it in the document');
    await vi.waitFor(() => expect(document.querySelector('.reader mark')?.textContent).toBe('Claim within 30 days.'));
    expect(document.querySelector('.reader a').getAttribute('href')).toBe('/api/desk/documents/d1/original#page=3');
  });
});

describe('knowing where things stand', () => {
  it('starts with adding a handbook or using the sample, and says where files go', async () => {
    await open(state({ documents: [], workflow: null }));
    expect(text()).toContain('Drop your handbook here');
    expect(text()).toContain('Use the sample handbook');
    expect(text()).toContain('stored in this workspace and nowhere else');
  });

  it('labels the fictional sample', async () => {
    await open(state({ documents: [doc({ sample: true })] }));
    expect(text()).toContain('fictional shop’s handbook');
    expect(document.querySelectorAll('.desk-suggest li').length).toBeGreaterThanOrEqual(3);
  });

  it.each([['none', 'Jasmine needs a model to answer.'], ['demo', 'Demo responses can’t read your documents.'], ['offline', 'Ollama isn’t answering.']])('explains a model that is %s and links to the guided setup', async (status, message) => {
    await open(state({ model: { ...LOCAL, state: status } }));
    expect(text()).toContain(message);
    expect(document.querySelector('.desk-note a.btn').getAttribute('href')).toBe('/setup');
  });

  it('keeps matching passages useful when the model stops, without calling them an answer', async () => {
    await open(state(), { message: 'Ollama isn’t answering.', detail: 'connection refused', offline: true, passages: [{ id: 'd1:0', documentId: 'd1', title: 'Handbook', location: cite().location, text: cite().passage }] });
    await ask('How long do I have?');
    await vi.waitFor(() => expect(text()).toContain('No AI chose them.'));
    expect(document.querySelectorAll('mark')).toHaveLength(0);
    expect(text()).toContain('Try again');
  });

  it('names the host and waits for a click before anything goes to a hosted model', async () => {
    await open(state({ hosts: ['api.example.com'], model: { ...LOCAL, location: 'internet', host: 'api.example.com' } }), result());
    expect(text()).toContain('are sent to api.example.com');
    await ask('How long do I have?');
    await vi.waitFor(() => expect(text()).toContain('This model runs at api.example.com, not on your computer.'));
    expect(mocked.stream).not.toHaveBeenCalled();
    click('Send to api.example.com');
    await vi.waitFor(() => expect(mocked.stream).toHaveBeenCalledOnce());
    expect(mocked.stream.mock.calls[0][1]).toEqual({ question: 'How long do I have?', allow: ['api.example.com'] });
  });

  it('can stop a question that is taking too long', async () => {
    await open(state());
    await ask('How long do I have?');
    await vi.waitFor(() => expect(text()).toContain('Reading 4 passages from 1 document'));
    const stop = mocked.stream.mock.results[0].value;
    click('Stop');
    await vi.waitFor(() => expect(stop).toHaveBeenCalled());
    await vi.waitFor(() => expect(document.querySelector('.desk-send').disabled).toBe(false));
  });

  it('warns about pages it could not read', async () => {
    await open(state({ documents: [doc({ unreadablePages: [2, 5] })] }));
    expect(text()).toContain('pages 2, 5 can’t be read');
  });

  it('turns unanswered questions into a list of what to fix', async () => {
    await open(state(), undefined, [{ outcome: 'not_found', question: 'Where do I park?', asked: 3, last: new Date().toISOString(), runId: 'r9', places: [] }]);
    await vi.waitFor(() => expect(text()).toContain('What to fix in your documents'));
    expect(text()).toContain('Where do I park?');
    expect(text()).toContain('Asked 3 times.');
  });
});

describe('sharing', () => {
  it('says what opens to the network before it does, then gives a link that works there', async () => {
    let now = state();
    await open(now);
    mocked.get.mockImplementation(async (path) => (path === '/api/desk' ? structuredClone(now) : path === '/api/desk/pilot' ? { weeks: [] } : []));
    click('Share with your team');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Studio stays on this computer only'));
    expect(mocked.post).not.toHaveBeenCalled();
    mocked.post.mockResolvedValue({ code: 'aaaa-bbbb-cccc-dddd' });
    now = state({ team: { since: '', code: 'aaaa-bbbb-cccc-dddd', live: true, address: 'http://192.168.1.20:8788' } });
    click('Create the link');
    await vi.waitFor(() => expect(document.querySelector('.team-link input').value).toBe('http://192.168.1.20:8788/desk.html#aaaa-bbbb-cccc-dddd'));
  });
});

describe('what a pilot learns', () => {
  it('asks whether an answer helped, and counts opening its source', async () => {
    mocked.post.mockResolvedValue({ saved: true });
    await open(state(), result({ mark: 'm1' }));
    await ask('How long do I have?');
    await vi.waitFor(() => expect(text()).toContain('Did this answer your question?'));
    click('Read it in the document');
    await vi.waitFor(() => expect(mocked.post).toHaveBeenCalledWith('/api/desk/mark', { mark: 'm1', opened: true }));
    [...document.querySelectorAll('.answer-verdict button')].find((b) => b.textContent === 'No').click();
    expect(mocked.post).toHaveBeenCalledWith('/api/desk/mark', { mark: 'm1', helped: false });
    expect(text()).toContain('Check with a person');
  });

  it('does not ask when there was no answer', async () => {
    await open(state(), result({ outcome: 'not_found', reason: 'nothing', answer: '', wording: null, citations: [], mark: 'm1' }));
    await ask('Where do I park?');
    await vi.waitFor(() => expect(text()).toContain('don’t answer this'));
    expect(document.querySelector('.answer-verdict')).toBeNull();
  });

  it('shows the team’s use by week', async () => {
    await open(state(), undefined, [], { open: 2, cleared: 3, weeks: [{ from: '2026-12-01T09:00:00Z', questions: 9, answered: 6, notFound: 2, conflict: 1, failed: 0, opened: 4, helped: 5, missed: 1 }] });
    await vi.waitFor(() => expect(text()).toContain('How your team uses it'));
    expect([...document.querySelectorAll('.use-table td')].map((c) => c.textContent)).toEqual(['9', '6', '2', '1', '0', '4', '5', '1']);
    expect(text()).toContain('2 things to fix now, 3 cleared so far');
  });
});

describe('the no-account sample', () => {
  const page = readFileSync('public/answer-desk.html', 'utf8');
  const script = readFileSync('public/js/answer-desk.js', 'utf8');
  it('says its answers are recorded and has no way to call a model', () => {
    expect(page).toContain('These are recorded answers.');
    expect(page).toContain('No model runs on this page');
    expect(script).not.toMatch(/api\.js|\/api\/|EventSource|XMLHttpRequest/);
    expect(script.match(/fetch\(/g)).toHaveLength(1);
  });

  it('does not claim the handbook lacks an answer it never looked for', async () => {
    const desk = createDesk({ readDocument: vi.fn(), ask: async () => ({ outcome: 'unrecorded', citations: [], closest: [] }) });
    main().append(desk.el);
    await desk.submit('Can I bring my dog?');
    expect(text()).toContain('This question wasn’t recorded.');
    expect(text()).not.toContain('don’t answer');
    desk.destroy();
  });
});
