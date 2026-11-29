import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { createTestApp, fakeFetch } from './helpers.ts';

describe('public first-workflow replay', () => {
  it('shows exactly the output and steps of a real model-free template run', async () => {
    const html = await readFile(new URL('../public/first-workflow.html', import.meta.url), 'utf8');
    const browser = new Window();
    const forbidden = fakeFetch(() => { throw new Error('The sample must not use the network'); });
    let t: Awaited<ReturnType<typeof createTestApp>> | undefined;
    try {
      const page = new browser.DOMParser().parseFromString(html, 'text/html');
      expect(page.querySelector('script, form, iframe, input, [onclick]')).toBeNull();
      expect(page.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toContain("default-src 'none'");
      expect(page.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe('/first-workflow.css');
      const parse = (id: string): unknown => JSON.parse(page.getElementById(id)!.textContent);
      t = await createTestApp({ env: {}, fetch: forbidden });
      const template = (await t.app.templates()).find((x) => x.id === 'first-workflow')!;
      await t.app.workspace.save('guest-sample', template.name, template.definition);
      await t.app.deployFlow('guest-sample');
      const run = await t.app.runs.executeWorkflow('guest-sample', parse('recorded-input'));
      expect(run.status).toBe('success');
      expect(run.output).toEqual(parse('recorded-output'));
      expect(page.querySelector('.status')?.textContent).toContain(String(run.statusCode));
      expect(run.usage?.llmCalls).toBe(0);
      expect(run.models).toEqual([]);
      expect(forbidden.calls).toHaveLength(0);
      const steps = Array.from(page.querySelectorAll('ol.trace li'), (node) => ({
        id: node.getAttribute('data-step'),
        name: node.querySelector('h3')?.textContent,
        status: node.getAttribute('data-status'),
      }));
      expect(steps).toEqual(run.nodes?.map((node) => ({
        id: node.nodeId, name: node.nodeName, status: node.status,
      })));
    } finally {
      await t?.close();
      await browser.close();
    }
  });
});
