// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { writeGlb } from '../src/ar/gltf.ts';
import { cutOut } from '../src/ar/image.ts';
import { buildRelief } from '../src/ar/relief.ts';
import { arResultView, findArResult, parseGlb, sameOrigin } from '../public/js/ar-view.js';

const file = (name) => ({ url: `http://127.0.0.1:4500/assets/${name}?token=t`, file: `file:${name}`, name, bytes: 2048 });
const asset = { kind: 'ar-asset', name: 'Lamp', files: { glb: file('lamp.glb'), usdz: file('lamp.usdz'), kit: file('lamp-kit.zip') }, size: { widthCm: 20, heightCm: 18, depthCm: 5 }, triangles: 11900, note: 'The shape is guessed.' };
const check = { kind: 'ar-check', passed: false, platforms: [{ id: 'tiktok', name: 'TikTok', passed: false, checks: [{ label: 'Texture size', limit: 'at most 1,024 px', measured: '2,048 px', status: 'fail', source: 'https://example.com' }] }], notChecked: ['Frame rate'] };

let glb, relief;
beforeAll(() => {
  const width = 64, data = new Uint8ClampedArray(width * width * 4);
  for (let i = 0; i < width * width; i++) data[i * 4 + 3] = Math.hypot((i % width) - 32, Math.floor(i / width) - 32) < 24 ? 255 : 0;
  relief = buildRelief(cutOut({ width, height: width, data }, 'auto'), { budget: 1000, widthMetres: 0.2, roundness: 0.5 });
  glb = writeGlb({ name: 'lamp', relief, texture: new Uint8Array([1, 2, 3]), edge: [255, 0, 0], finish: 'satin' });
});

describe('AR results in Studio', () => {
  it('finds the results wherever the workflow put them, and leaves other results alone', () => {
    expect(findArResult({ a: { b: asset }, list: [check] })).toEqual({ asset, check });
    expect(findArResult(asset)).toEqual({ asset });
    for (const other of [null, 'text', { kind: 'ar-asset' }, { kind: 'constructor' }, { files: [{ url: '/x' }] }]) expect(findArResult(other)).toBeNull();
  });

  it('reads saved files from the address Studio is open at, and nothing else', () => {
    expect(sameOrigin('http://127.0.0.1:4500/assets/abc?token=t')).toBe('/assets/abc?token=t');
    expect(sameOrigin('https://elsewhere.example/evil')).toBeNull();
    expect(sameOrigin('javascript:alert(1)')).toBeNull();
  });

  it('reads the GLB the server writes', () => {
    const model = parseGlb(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength));
    expect(model.parts.map((p) => p.indices.length)).toEqual([relief.front.indices.length, relief.body.indices.length]);
    expect(model.parts.map((p) => p.textured)).toEqual([true, false]);
    expect([...model.parts[0].positions]).toEqual([...relief.front.positions]);
    expect([...model.image.bytes]).toEqual([1, 2, 3]);
  });

  it('still offers the downloads and checks when the preview cannot be drawn', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403 })));
    const el = arResultView({ asset: { ...asset, warning: 'The outline may be wrong.' }, check });
    expect(el.querySelector('.callout-warning').textContent).toBe('The outline may be wrong.');
    document.body.append(el);
    await vi.waitFor(() => expect(el.textContent).toContain('link has expired'));
    expect([...el.querySelectorAll('a[download]')].map((a) => [a.getAttribute('href'), a.getAttribute('download')])[0]).toEqual(['/assets/lamp.glb?token=t', 'lamp.glb']);
    expect(el.textContent).toContain('Texture size: 2,048 px');
    expect(el.textContent).toContain('Over the limit');
    expect(el.textContent).toContain('Not checked: frame rate.');
    vi.unstubAllGlobals();
  });
});
