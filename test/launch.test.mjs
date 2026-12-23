import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { ollamaModels } from '../scripts/launch.mjs';
import { pullModel } from '../src/llm/ollama-pull.ts';

let server;
const serve = (handler) => new Promise((resolve) => { server = createServer(handler).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });
afterEach(() => new Promise((resolve) => (server ? server.close(resolve) : resolve())));

describe('Start Jasmine', () => {
  it('tells a missing Ollama from one without a model that can write', async () => {
    expect(await ollamaModels('http://127.0.0.1:1')).toBe('none');
    const base = await serve((_req, res) => res.end(JSON.stringify({ models: [{ name: 'nomic-embed-text:latest' }] })));
    expect(await ollamaModels(base)).toEqual({ write: [], search: ['nomic-embed-text:latest'] });
  });

  it('follows a download to its end', async () => {
    const base = await serve((_req, res) => {
      res.write('{"status":"pulling","digest":"a","total":100,"completed":40}\n{"status":"pul');
      setTimeout(() => res.end('ling","digest":"a","total":100,"completed":100}\n{"status":"success"}\n'), 10);
    });
    const seen = [];
    await pullModel(base, 'm', (percent) => seen.push(percent));
    expect(seen).toEqual([40, 100]);
  });

  it('does not call a broken download finished', async () => {
    const base = await serve((req, res) => { req.resume(); res.end('{"status":"pulling","digest":"a","total":100,"completed":40}\n'); });
    await expect(pullModel(base, 'm')).rejects.toThrow('stopped before it finished');
  });
});
