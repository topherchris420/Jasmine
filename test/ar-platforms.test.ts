import { describe, expect, it } from 'vitest';
import type { GlbFacts } from '../src/ar/gltf.ts';
import { checkPlatforms } from '../src/ar/platforms.ts';

const facts = (over: Partial<GlbFacts> = {}, texture = {}): GlbFacts => ({ bytes: 600_000, triangles: 12_000, vertices: 7_000, joints: 0, textures: [{ width: 1024, height: 1024, bytes: 200_000, mime: 'image/jpeg', ...texture }], ...over });
const missed = (f: GlbFacts) => checkPlatforms(f, ['tiktok', 'snapchat']).platforms.map((p) => p.checks.filter((c) => c.status !== 'pass').map((c) => `${c.status} ${c.label}`));

describe('platform limits', () => {
  it('passes an ordinary asset and lists what a file cannot show', () => {
    const report = checkPlatforms(facts(), ['tiktok']);
    expect(report).toMatchObject({ passed: true, platforms: [{ id: 'tiktok', passed: true }] });
    expect(report.notChecked.join(' ')).toMatch(/Memory.*frame rate.*content review/);
    expect(report.platforms[0]!.checks.every((c) => c.source.startsWith('https://effecthouse.tiktok.com/'))).toBe(true);
  });
  it.each<[string, GlbFacts, string[][]]>([
    ['a heavy file', facts({ bytes: 8 * 1024 * 1024 + 1 }), [['fail File size'], ['fail File size']]],
    ['a 2,048 px texture', facts({}, { width: 2048, height: 2048 }), [['fail Texture size'], []]],
    ['a 4,096 px texture', facts({}, { width: 4096, height: 4096 }), [['fail Texture size'], ['fail Texture size']]],
    ['a heavy texture', facts({}, { bytes: 1_100_000 }), [['fail Texture file'], []]],
    ['an oblong texture', facts({}, { height: 600 }), [['warn Texture shape'], []]],
    ['many triangles', facts({ triangles: 30_000 }), [['warn Triangles, recommended'], []]],
    ['too many triangles', facts({ triangles: 250_000 }), [['fail Triangles', 'warn Triangles, recommended'], ['fail Triangles']]],
    ['a jointed model', facts({ triangles: 70_000, joints: 4 }), [['warn Triangles, recommended'], ['fail Triangles']]],
    ['an unreadable texture', facts({}, { width: 0, height: 0 }), [['fail Texture size', 'warn Texture shape'], ['fail Texture size']]],
    ['no texture', facts({ textures: [] }), [[], []]],
  ])('reports %s', (_, f, expected) => expect(missed(f)).toEqual(expected));
});
