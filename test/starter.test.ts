import { describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeFetch, jsonRequest, withHttp } from './helpers.ts';

/** A stand-in Ollama (and, if asked, LM Studio) whose installed models change as they are downloaded. */
function computer(options: { ollama?: string[] | null; lmstudio?: string[] | null; pull?: (model: string) => Response | Promise<Response> } = {}) {
  const installed = options.ollama === undefined ? [] : options.ollama;
  const pulled: string[] = [];
  const fetch = fakeFetch(async (url, init) => {
    if (url.includes(':11434')) {
      if (!installed) throw new TypeError('fetch failed');
      if (url.endsWith('/api/tags')) return Response.json({ models: installed.map((name) => ({ name, details: {} })) });
      if (url.endsWith('/api/pull')) {
        const { model } = JSON.parse(String(init.body)) as { model: string };
        pulled.push(model);
        if (options.pull) return options.pull(model);
        installed.push(`${model}${model.includes(':') ? '' : ':latest'}`);
        return new Response('{"status":"pulling","digest":"a","total":100,"completed":50}\n{"status":"success"}\n');
      }
    }
    if (url.includes(':1234') && options.lmstudio) return Response.json({ data: options.lmstudio.map((id) => ({ id })) });
    throw new TypeError('fetch failed');
  });
  return { fetch, installed, pulled };
}

describe('Bringing your own model', () => {
  it('says plainly that nothing is there, and what would complete the setup', async () => {
    const t = await createTestApp({ fetch: computer({ ollama: null }).fetch });
    try {
      const status = await t.app.starter.status();
      expect(status).toMatchObject({ state: 'absent', server: null, download: null });
      expect(status.offer.map((m) => m.id)).toEqual(['granite4:3b', 'nomic-embed-text']);
      await expect(t.app.starter.start()).rejects.toThrow('Ollama isn’t running yet');
    } finally { await t.close(); }
  });

  it('downloads only the two starter models through Ollama and answers with them', async () => {
    const pc = computer();
    const t = await createTestApp({ fetch: pc.fetch });
    try {
      expect((await t.app.starter.status()).state).toBe('empty');
      const started = await t.app.starter.start();
      expect(started.download).toMatchObject({ running: true, model: 'granite4:3b', percent: 0 });
      await vi.waitFor(async () => expect((await t.app.starter.status()).state).toBe('ready'));
      expect(pc.pulled).toEqual(['granite4:3b', 'nomic-embed-text']);
      const status = await t.app.starter.status();
      expect(status).toMatchObject({ server: { label: 'Ollama', model: 'granite4:3b', location: 'runtime' }, offer: [], download: null });
      const defaults = t.app.connections.defaults();
      expect(defaults.chat).toBe(defaults.embedding);
      expect(t.app.connections.get(defaults.chat!)).toMatchObject({ kind: 'ollama', chatModel: 'granite4:3b', embeddingModel: 'nomic-embed-text:latest' });
    } finally { await t.close(); }
  });

  it('keeps a failed download’s reason, and can be tried again', async () => {
    let broken = true;
    const pc = computer({ pull: () => (broken ? new Response('{"error":"no space left on device"}\n') : new Response('{"status":"success"}\n')) });
    const t = await createTestApp({ fetch: pc.fetch });
    try {
      await t.app.starter.start();
      await vi.waitFor(async () => expect((await t.app.starter.status()).download).toMatchObject({ running: false, error: 'no space left on device' }));
      broken = false;
      pc.installed!.push('granite4:3b');
      expect((await t.app.starter.use()).state).toBe('ready');
    } finally { await t.close(); }
  });

  it('stops a download when asked, leaving nothing connected', async () => {
    const pc = computer({ pull: () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"status":"pulling","digest":"a","total":100,"completed":10}\n')) })) });
    const t = await createTestApp({ fetch: pc.fetch });
    try {
      await t.app.starter.start();
      await vi.waitFor(async () => expect((await t.app.starter.status()).download!.percent).toBeGreaterThan(0));
      t.app.starter.stop();
      expect(await t.app.starter.status()).toMatchObject({ state: 'empty', download: null });
      expect(pc.pulled).toEqual(['granite4:3b']);
    } finally { await t.close(); }
  });

  it('uses a model someone already has, in Ollama or LM Studio, before offering a download', async () => {
    for (const [pc, label, model] of [[computer({ ollama: ['qwen3:4b'] }), 'Ollama', 'qwen3:4b'], [computer({ ollama: null, lmstudio: ['lfm3-1.7b'] }), 'LM Studio', 'lfm3-1.7b']] as const) {
      const t = await createTestApp({ fetch: pc.fetch });
      try {
        expect(await t.app.starter.status(), label).toMatchObject({ state: 'choose', server: { label, model }, offer: [] });
        expect(await t.app.starter.use(), label).toMatchObject({ state: 'ready', server: { label, model } });
        expect(pc.pulled).toEqual([]);
      } finally { await t.close(); }
    }
  });

  it('does not count demo responses as a model', async () => {
    const t = await createTestApp({ fetch: computer({ ollama: null }).fetch, env: { LLM_PROVIDER: 'mock' } });
    try { expect((await t.app.starter.status()).state).toBe('absent'); } finally { await t.close(); }
  });

  it('is for the workspace owner only', async () => {
    const t = await createTestApp({ fetch: computer().fetch });
    t.app.apiKeys.create('Owner', 'admin');
    try {
      await withHttp(t.app, async (base) => {
        const request = jsonRequest(base);
        for (const [path, method] of [['', 'GET'], ['/use', 'POST'], ['/download', 'POST'], ['/download', 'DELETE']] as const) {
          expect((await request(`/api/models/starter${path}`, method, method === 'POST' ? {} : undefined)).status, `${method} ${path}`).toBe(403);
        }
      });
    } finally { await t.close(); }
  });
});
