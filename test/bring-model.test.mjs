// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocked = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), del: vi.fn() }));
vi.mock('../public/js/api.js', () => ({ api: mocked }));
const { bringModel, describeModel } = await import('../public/js/bring-model.js');

const WRITER = { id: 'granite4:3b', does: 'write', gigabytes: 2.1 };
const SEARCHER = { id: 'nomic-embed-text', does: 'search', gigabytes: 0.27 };
const status = (over = {}) => ({ state: 'absent', hosted: false, server: null, offer: [WRITER, SEARCHER], download: null, ...over });
const ollama = (over = {}) => ({ label: 'Ollama', model: 'granite4:3b', location: 'runtime', ...over });
let panel;
async function show(first, props = {}) {
  mocked.get.mockResolvedValue(first);
  panel = bringModel({ ask: vi.fn(), connect: vi.fn(), ...props });
  document.body.append(panel.el);
  return panel.start();
}
const buttons = () => [...panel.el.querySelectorAll('.bring-actions button, .bring-actions a')].map((b) => b.textContent.trim());
const press = (label) => [...panel.el.querySelectorAll('button')].find((b) => b.textContent.includes(label)).click();
const open = () => panel.el.querySelectorAll('.bring-mark g.out').length;

beforeEach(() => { document.body.innerHTML = ''; vi.clearAllMocks(); });
afterEach(() => { panel?.destroy(); vi.useRealTimers(); });

describe('Bringing your own model', () => {
  it('says plainly that Jasmine comes without a model, and how to get one', async () => {
    await show(status());
    expect(panel.el.textContent).toContain('Jasmine doesn’t come with an AI model.');
    expect(panel.el.querySelectorAll('.bring-steps li')).toHaveLength(3);
    expect(panel.el.querySelector('.bring-steps a').href).toBe('https://ollama.com/download');
    expect(buttons()).toEqual(['Get Ollama', 'Use LM Studio or another server']);
    expect(panel.el.querySelector('.bring-mark').dataset.state).toBe('bud');
  });

  it('notices by itself when the model app opens, then downloads and opens a petal for each fifth', async () => {
    vi.useFakeTimers();
    const changed = vi.fn();
    await show(status(), { onChange: changed });
    mocked.get.mockResolvedValue(status({ state: 'empty', server: ollama({ model: null }) }));
    await vi.advanceTimersByTimeAsync(4000);
    expect(panel.el.textContent).toContain('Ollama is open. It needs a model.');
    expect(buttons()[0]).toBe('Download, 2.4 GB');
    const at = (percent) => status({ state: 'empty', server: ollama({ model: null }), download: { running: true, model: 'granite4:3b', percent, error: null } });
    mocked.post.mockResolvedValue(at(0));
    press('Download');
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.post).toHaveBeenCalledWith('/api/models/starter/download', {});
    expect(open()).toBe(0);
    const stop = panel.el.querySelector('.bring-actions button');
    mocked.get.mockResolvedValue(at(64));
    await vi.advanceTimersByTimeAsync(1300);
    expect(panel.el.querySelector('[role=progressbar]').getAttribute('aria-valuenow')).toBe('64');
    expect(open()).toBe(3);
    // The button under someone's finger or focus is never replaced while numbers move.
    expect(panel.el.querySelector('.bring-actions button')).toBe(stop);
    mocked.get.mockResolvedValue(status({ state: 'ready', server: ollama(), offer: [] }));
    await vi.advanceTimersByTimeAsync(1300);
    expect(panel.el.textContent).toContain('You brought a model.');
    expect(panel.el.querySelector('.bring-mark').dataset.state).toBe('open');
    expect(panel.el.querySelector('[role=status]').textContent).toBe('You brought a model.');
    expect(changed.mock.lastCall[0].state).toBe('ready');
  });

  it('offers a model that is already installed instead of a download', async () => {
    await show(status({ state: 'choose', server: { label: 'LM Studio', model: 'qwen3-4b', location: 'runtime' }, offer: [] }));
    expect(buttons()[0]).toBe('Use qwen3-4b');
    mocked.post.mockResolvedValue(status({ state: 'ready', server: { label: 'LM Studio', model: 'qwen3-4b', location: 'runtime' }, offer: [] }));
    press('Use qwen3-4b');
    await vi.waitFor(() => expect(panel.el.dataset.state).toBe('ready'));
    expect(mocked.post).toHaveBeenCalledWith('/api/models/starter/use', {});
  });

  it('explains a download that stopped and lets people try it again', async () => {
    await show(status({ state: 'empty', server: ollama({ model: null }), download: { running: false, model: 'granite4:3b', percent: 40, error: 'The disk is full.' } }));
    expect(panel.el.querySelector('[role=alert]').textContent).toBe('The download stopped: The disk is full.');
    expect(buttons()[0]).toBe('Download, 2.4 GB');
  });

  it('never says a question stays home when the model is somewhere else', () => {
    const says = (server, hosted = false) => describeModel(status({ state: 'ready', server, hosted, offer: [] })).text;
    expect(says(ollama())).toBe('granite4:3b runs on this computer, so what you ask stays there.');
    expect(says(ollama({ location: 'internet' }))).toBe('granite4:3b runs on the internet, so what you ask is sent there.');
    expect(says(ollama(), true)).toContain('next to your workspace');
    // On a hosted workspace, installing something on this computer would not help.
    expect(describeModel(status({ hosted: true })).actions).toEqual(['connect']);
  });

  it('stays out of the way when the workspace cannot say, and stops asking once it leaves the page', async () => {
    vi.useFakeTimers();
    mocked.get.mockRejectedValue(new Error('not found'));
    panel = bringModel({ ask: vi.fn(), connect: vi.fn() });
    expect(await panel.start()).toBeNull();
    expect(panel.el.hidden).toBe(true);
    panel.destroy();
    await show(status());
    panel.destroy();
    const calls = mocked.get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocked.get.mock.calls.length).toBe(calls);
  });
});
