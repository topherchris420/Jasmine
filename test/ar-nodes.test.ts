import { createCanvas } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectGlb } from '../src/ar/gltf.ts';
import { readZipEntries } from '../src/vector/zip.ts';
import { createTestApp, fakeFetch, withHttp, type TestApp } from './helpers.ts';

const template = (file: string) => JSON.parse(readFileSync(new URL(`../examples/templates/${file}`, import.meta.url), 'utf8'));
const disc = (colour: string) => {
  const canvas = createCanvas(300, 300), c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 300, 300);
  c.fillStyle = colour;
  c.arc(150, 150, 100, 0, 7);
  c.fill();
  return new Uint8Array(canvas.toBuffer('image/png'));
};
const PAGE = '<title>Acme</title><style>:root{--brand:#0b5d63}</style><script type="application/ld+json">{"@type":"Product","name":"Dome lamp","image":"/lamp.png"}</script>';
let requested: string[] = [];
const web = fakeFetch((url) => {
  requested.push(url);
  if (url.endsWith('.png')) return new Response(disc(url.includes('own') ? '#335577' : '#b3261e'), { headers: { 'content-type': 'image/png' } });
  return new Response(url.includes('bare') ? '<title>Bare</title>' : PAGE, { headers: { 'content-type': 'text/html' } });
});

let t: TestApp | undefined;
afterEach(async () => { await t?.close(); t = undefined; requested = []; });
async function run(definition: unknown, input: Record<string, unknown>) {
  t = await createTestApp({ fetch: web });
  await t.app.deployments.deploy('ar', definition as never);
  return t.app.runs.executeWorkflow('ar', input);
}
const step = (type: string, values: Record<string, unknown>) => ({
  nodes: [
    { id: 'in', type: 'triggerNode', data: { nodeId: 'graphqlNode', trigger: true, values: { advance_schema: {} } } },
    { id: 'step', type: 'dynamicNode', data: { nodeId: type, values } },
    { id: 'out', type: 'dynamicNode', data: { nodeId: 'graphqlResponseNode', values: { outputMapping: { result: '{{step.output}}' } } } },
  ],
  edges: [{ source: 'in', target: 'step' }, { source: 'step', target: 'out' }],
});

describe('brand to AR asset', () => {
  it('goes from a web address to downloadable, checked files with no model', async () => {
    const r = await run(template('16-brand-to-ar.json'), { websiteUrl: 'acme.example' });
    expect(r.error).toBeUndefined();
    const out = r.output as any;
    expect(out.brand).toMatchObject({ kind: 'brand-kit', name: 'Acme', primaryColour: '#0b5d63' });
    expect(out.asset).toMatchObject({ kind: 'ar-asset', name: 'Dome lamp', cutOut: 'background colour', depthSource: 'outline', texturePx: 1024, size: { widthCm: 20 } });
    expect(out.asset.note).toMatch(/guessed/);
    expect(out.check).toMatchObject({ kind: 'ar-check', passed: true, facts: { triangles: out.asset.triangles } });
    await withHttp(t!.app, async (base) => {
      const get = async (f: { url: string }) => {
        const u = new URL(f.url), res = await fetch(base + u.pathname + u.search);
        return { type: res.headers.get('content-type'), bytes: new Uint8Array(await res.arrayBuffer()) };
      };
      const [glb, usdz, kit] = await Promise.all([get(out.asset.files.glb), get(out.asset.files.usdz), get(out.asset.files.kit)]);
      expect([glb.type, usdz.type, kit.type]).toEqual(['model/gltf-binary', 'model/vnd.usdz+zip', 'application/zip']);
      expect(inspectGlb(glb.bytes).triangles).toBe(out.asset.triangles);
      expect([...readZipEntries(kit.bytes, () => true).keys()].sort()).toEqual(['README.txt', 'depth.png', 'dome-lamp.bin', 'dome-lamp.gltf', 'dome-lamp.jpg', 'dome-lamp.mtlx']);
    });
  });

  it('uses your own image before the page’s, and does not give it the page’s product name', async () => {
    const r = await run(template('16-brand-to-ar.json'), { websiteUrl: 'https://acme.example', productImageUrl: 'https://acme.example/own.png' });
    expect((r.output as any).asset.name).toBe('Acme');
    expect(requested).toContain('https://acme.example/own.png');
    expect(requested).not.toContain('https://acme.example/lamp.png');
  });

  it('says what is missing when the page has no product image', async () => {
    const r = await run(template('16-brand-to-ar.json'), { websiteUrl: 'https://bare.example' });
    expect(r).toMatchObject({ status: 'failed', error: { code: 'BAD_PAYLOAD', message: expect.stringMatching(/no product image/) } });
  });

  it('accepts a depth map, and its own exported one', async () => {
    const data = `data:image/png;base64,${Buffer.from(disc('#222')).toString('base64')}`;
    const r = await run(step('arAssetNode', { imageUrl: data, depthMapUrl: data, nearIsDark: true, detail: 'light', edgeColour: '#fff' }), {});
    expect((r.output as any).result).toMatchObject({ depthSource: 'depth map', name: 'Product', note: expect.stringMatching(/your depth map/) });
    expect((r.output as any).result.triangles).toBeLessThanOrEqual(4000);
  });

  it.each([
    [{ edgeColour: 'reddish' }, /not a colour/], [{ widthCm: 0 }, /widthCm/], [{ finish: 'velvet' }, /finish must be/], [{ textureSize: '4096' }, /textureSize/],
  ])('refuses %j', async (values, message) => {
    const r = await run(step('arAssetNode', { imageUrl: 'https://acme.example/lamp.png', ...values }), {});
    expect(r).toMatchObject({ status: 'failed', error: { code: 'BAD_PAYLOAD', message: expect.stringMatching(message) } });
  });

  it('does not read addresses the outbound policy refuses', async () => {
    t = await createTestApp();
    await t.app.deployments.deploy('ar', step('brandKitNode', { url: 'http://169.254.169.254/latest/meta-data' }) as never);
    expect(await t.app.runs.executeWorkflow('ar', {})).toMatchObject({ status: 'failed', error: { message: expect.stringMatching(/169\.254|not allowed|refus|block/i) } });
  });

  it('asks the model for ideas only in the concepts template', async () => {
    const r = await run(template('17-ar-effect-concepts.json'), { websiteUrl: 'acme.example', goal: 'Launch the lamp' });
    expect(r.status).toBe('success');
    expect((r.output as any).content).toBeTruthy();
  });
});
