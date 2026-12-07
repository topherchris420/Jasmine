// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({ post: vi.fn(), catalog: vi.fn() }));
vi.mock('../public/js/api.js', () => ({ api: mocked, catalog: mocked.catalog }));
const { composer, EXAMPLES } = await import('../public/js/planner.js');

const A = 'Build a private assistant that answers questions from my PDFs.';
const B = 'Summarize my research notes without using a model.';
const STORE = 'jasmine.lastPlan';
const catalog = { byType: new Map() };
const result = (description, name, requested = false) => ({
  description, name, definition: { name }, summary: description,
  intent: { id: 'demo', label: 'Demo', confidence: 'high' },
  readiness: { requirements: [{ kind: 'model', status: 'ready' }], missing: 0 },
  validation: { diagnostics: [] }, tailoring: { requested, note: 'Synthetic fixture' },
  trigger: { label: 'Manual', howToUse: 'Open the workflow' },
  steps: [], alternatives: [{ id: 'other', label: 'Alternative' }],
});
const button = (text) => Array.from(document.querySelectorAll('button'))
  .find((el) => el.textContent.trim() === text);
const area = () => document.querySelector('textarea');
const input = (value) => {
  area().value = value;
  area().dispatchEvent(new Event('input', { bubbles: true }));
};
const mount = (opts = {}) => document.body.append(composer({ navigate: vi.fn(), ...opts }));
const preview = (name) => vi.waitFor(() => expect(document.querySelector('.plan-name')?.value).toBe(name));
const deferred = () => Promise.withResolvers();
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

beforeEach(() => {
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.resetAllMocks();
  mocked.catalog.mockResolvedValue(catalog);
});

it('retires an edited preview and block detached Create, Tailor and alternative controls', async () => {
  mocked.post.mockResolvedValueOnce(result(A, 'Draft A')).mockResolvedValueOnce(result(B, 'Draft B')).mockResolvedValueOnce({ id: 'b' });
  const navigate = vi.fn();
  mount({ navigate });
  input(A);
  button('Plan my workflow').click();
  await preview('Draft A');
  const stale = ['Create workflow', 'Tailor the wording with my model', 'Alternative', 'Start over'].map(button);
  button('Edit description').click();
  expect(document.activeElement).toBe(area());
  input(B);
  for (const action of stale) action.click();
  expect(area().value).toBe(B);
  expect(mocked.post).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem(STORE)).toBeNull();
  expect(document.querySelector('.plan-name')).toBeNull();
  expect(document.body.textContent).toContain('Description changed. Plan again');
  button('Plan my workflow').click();
  await preview('Draft B');
  button('Create workflow').click();
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/flows/b?from=plan'));
  expect(mocked.post.mock.calls[2]).toEqual(['/api/flows', { name: 'Draft B', definition: { name: 'Draft B' } }]);
});

it.each(['success', 'error'])('ignore late %s from a superseded plan', async (outcome) => {
  const old = deferred();
  mocked.post.mockReturnValueOnce(old.promise).mockResolvedValueOnce(result(EXAMPLES[1], 'Draft B'));
  mount();
  input(A);
  button('Plan my workflow').click();
  expect(button('Plan my workflow').disabled).toBe(true);
  button(EXAMPLES[1]).click();
  await preview('Draft B');
  if (outcome === 'success') old.resolve(result(A, 'Draft A'));
  else old.reject(new Error('obsolete'));
  await settle();
  expect(document.querySelector('.plan-name').value).toBe('Draft B');
  expect(JSON.parse(sessionStorage.getItem(STORE)).description).toBe(EXAMPLES[1]);
  expect(button('Plan my workflow').disabled).toBe(false);
  expect(document.body.textContent).not.toContain('obsolete');
});

it('ignore an old restored preview waiting for the catalog', async () => {
  const oldCatalog = deferred();
  sessionStorage.setItem(STORE, JSON.stringify({ description: A, plan: result(A, 'Draft A') }));
  mocked.catalog.mockReturnValueOnce(oldCatalog.promise);
  mocked.post.mockResolvedValueOnce(result(B, 'Draft B'));
  mount();
  input(B);
  button('Plan my workflow').click();
  await preview('Draft B');
  oldCatalog.resolve(catalog);
  await settle();
  expect(document.querySelector('.plan-name').value).toBe('Draft B');
  expect(JSON.parse(sessionStorage.getItem(STORE)).description).toBe(B);
});

it('allow explicit model tailoring and alternatives for the current brief', async () => {
  mocked.post.mockResolvedValueOnce(result(A, 'Draft A')).mockResolvedValueOnce(result(A, 'Tailored', true))
    .mockResolvedValueOnce(result(A, 'Alternative'));
  mount();
  input(A);
  button('Plan my workflow').click();
  await preview('Draft A');
  button('Tailor the wording with my model').click();
  await preview('Tailored');
  button('Alternative').click();
  await preview('Alternative');
  expect(mocked.post.mock.calls.map((call) => call[1])).toEqual([
    { description: A }, { description: A, intent: 'demo', refine: true }, { description: A, intent: 'other' },
  ]);
});

it('let an approved save finish without reopening over a newer brief', async () => {
  const create = deferred();
  mocked.post.mockResolvedValueOnce(result(A, 'Draft A')).mockReturnValueOnce(create.promise);
  const navigate = vi.fn();
  mount({ navigate });
  input(A);
  button('Plan my workflow').click();
  await preview('Draft A');
  button('Create workflow').click();
  input(B);
  create.resolve({ id: 'a' });
  await settle();
  expect(area().value).toBe(B);
  expect(navigate).not.toHaveBeenCalled();
  expect(mocked.post.mock.calls[1]).toEqual(['/api/flows', { name: 'Draft A', definition: { name: 'Draft A' } }]);
});

it.each(['success', 'error'])('stop waiting without replacing the brief or showing late %s', async (outcome) => {
  const old = deferred();
  const fresh = deferred();
  mocked.post.mockResolvedValueOnce(result(A, 'Original')).mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(fresh.promise);
  const navigate = vi.fn();
  mount({ navigate });
  input(A);
  button('Plan my workflow').click();
  await preview('Original');
  button('Tailor the wording with my model').click();
  const stop = button('Stop waiting');
  expect(stop).toBeDefined();
  stop.focus();
  stop.click();
  expect(document.activeElement).toBe(area());
  expect(area().value).toBe(A);
  expect(button('Plan my workflow').disabled).toBe(false);
  expect(button('Create workflow')).toBeUndefined();
  expect(sessionStorage.getItem(STORE)).toBeNull();
  expect(document.body.textContent).toContain('request may still finish on the server');
  expect(navigate).not.toHaveBeenCalled();

  button('Plan my workflow').click();
  // Even a detached stop button must not cancel the pending replacement.
  stop.click();
  expect(button('Plan my workflow').disabled).toBe(true);
  expect(button('Stop waiting')).not.toBe(stop);
  fresh.resolve(result(A, 'Fresh'));
  await preview('Fresh');
  if (outcome === 'success') old.resolve(result(A, 'Obsolete'));
  else old.reject(new Error('Obsolete'));
  await settle();
  expect(document.querySelector('.plan-name').value).toBe('Fresh');
  expect(JSON.parse(sessionStorage.getItem(STORE)).plan.name).toBe('Fresh');
  expect(document.body.textContent).not.toContain('Obsolete');
  expect(mocked.post.mock.calls.map(([path]) => path)).toEqual(['/api/plan', '/api/plan', '/api/plan']);
});
