import { describe, expect, it } from 'vitest';
import { createTestApp, withHttp } from './helpers.ts';

describe('files a browser asks Jasmine for', () => {
  it('serves Studio at /home, and pictures, 3D models and the manifest with their own types', async () => {
    const t = await createTestApp({ env: {} });
    try {
      await withHttp(t.app, async (base) => {
        expect(await (await fetch(`${base}/home`)).text()).toContain('<div id="app" class="app"></div>');
        for (const [file, type] of [['/print/wash.webp', 'image/webp'], ['/share.jpg', 'image/jpeg'], ['/sample/blossom.glb', 'model/gltf-binary'], ['/sample/blossom.usdz', 'model/vnd.usdz+zip'], ['/site.webmanifest', 'application/manifest+json']] as const) {
          const res = await fetch(`${base}${file}`);
          expect([file, res.status, res.headers.get('content-type')]).toEqual([file, 200, type]);
        }
      });
    } finally {
      await t.close();
    }
  });
});
