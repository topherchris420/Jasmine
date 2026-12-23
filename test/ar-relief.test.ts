import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { beforeAll, describe, expect, it } from 'vitest';
import { bakeTexture, cutOut, decodeImage, imageSize, type CutOut, type Raster } from '../src/ar/image.ts';
import { buildRelief, type Mesh, type Relief } from '../src/ar/relief.ts';

const picture = (w: number, h: number, paint: (c: SKRSContext2D) => void, format: 'png' | 'jpeg' = 'png') => {
  const canvas = createCanvas(w, h);
  paint(canvas.getContext('2d'));
  return new Uint8Array(format === 'png' ? canvas.toBuffer('image/png') : canvas.toBuffer('image/jpeg', 90));
};
const disc = (c: SKRSContext2D, x: number, y: number, r: number, fill: string) => {
  c.fillStyle = fill;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
};
const onWhite = (paint: (c: SKRSContext2D) => void, format: 'png' | 'jpeg' = 'png') => picture(400, 300, (c) => {
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 400, 300);
  paint(c);
}, format);
const alphaAt = (cut: CutOut, x: number, y: number) => cut.alpha[y * cut.width + x]!;

describe('cutting a product out of its background', () => {
  it('removes a plain background, even a shaded one in a JPEG, and keeps white areas inside the product', async () => {
    const photo = picture(400, 300, (c) => {
      const g = c.createLinearGradient(0, 0, 0, 300);
      g.addColorStop(0, '#fdfdfd');
      g.addColorStop(1, '#dcdcdc');
      c.fillStyle = g;
      c.fillRect(0, 0, 400, 300);
      disc(c, 200, 150, 90, '#b3261e');
      disc(c, 200, 150, 30, '#fafafa');
    }, 'jpeg');
    const cut = cutOut(await decodeImage(photo, 1024), 'auto');
    expect(cut.method).toBe('background colour');
    expect([alphaAt(cut, 5, 5), alphaAt(cut, 200, 290), alphaAt(cut, 150, 150), alphaAt(cut, 200, 150)]).toEqual([0, 0, 255, 255]);
    expect(cut.box.width).toBeGreaterThan(174);
    expect(cut.box.width).toBeLessThan(186);
  });

  it('uses the picture’s own transparency when it has any', async () => {
    const cut = cutOut(await decodeImage(picture(200, 200, (c) => disc(c, 100, 100, 50, '#fff')), 1024), 'auto');
    expect(cut).toMatchObject({ method: 'transparency', box: { x: 50, y: 50, width: 100, height: 100 } });
  });

  it('drops specks but keeps a second item', async () => {
    const cut = cutOut(await decodeImage(onWhite((c) => { disc(c, 100, 150, 60, '#0b5d63'); disc(c, 300, 150, 40, '#0b5d63'); disc(c, 200, 20, 4, '#000'); }), 1024), 'auto');
    expect([alphaAt(cut, 100, 150), alphaAt(cut, 300, 150), alphaAt(cut, 200, 20)]).toEqual([255, 255, 0]);
  });

  it('keeps an off-white product on a pure white background, and says that its edge is a close call', async () => {
    const table = await decodeImage(onWhite((c) => { c.fillStyle = '#faf9f4'; c.fillRect(100, 60, 200, 100); c.fillStyle = '#d8d7d0'; c.fillRect(100, 160, 200, 60); c.fillStyle = '#fff'; c.fillRect(180, 157, 5, 3); }, 'jpeg'), 1024);
    const cut = cutOut(table, 'auto');
    expect(alphaAt(cut, 182, 158)).toBe(255);
    expect([alphaAt(cut, 200, 100), alphaAt(cut, 200, 190), alphaAt(cut, 50, 100), cut.uncertain]).toEqual([255, 255, 0, true]);
    expect(cutOut(await decodeImage(onWhite((c) => disc(c, 200, 150, 90, '#b3261e'), 'jpeg'), 1024), 'auto').uncertain).toBe(false);
  });

  it('explains what to do about a busy background or a product that matches it', async () => {
    const busy = picture(300, 300, (c) => { for (let x = 0; x < 300; x += 20) for (let y = 0; y < 300; y += 20) { c.fillStyle = `hsl(${(x * 7 + y * 13) % 360} 80% 50%)`; c.fillRect(x, y, 20, 20); } });
    const image = await decodeImage(busy, 1024);
    expect(() => cutOut(image, 'auto')).toThrow(expect.objectContaining({ code: 'BAD_PAYLOAD', message: expect.stringMatching(/plain background.*Keep the whole picture/s) }));
    expect(cutOut(image, 'keep')).toMatchObject({ method: 'none', box: { x: 0, y: 0, width: 300, height: 300 } });
    const invisible = await decodeImage(onWhite((c) => disc(c, 200, 150, 80, '#fefefe')), 1024);
    expect(() => cutOut(invisible, 'auto')).toThrow(expect.objectContaining({ code: 'BAD_PAYLOAD', message: expect.stringMatching(/same colour/) }));
  });

  it('reads sizes from the header and refuses oversized and unknown files before decoding them', async () => {
    expect(imageSize(onWhite(() => {}))).toEqual({ width: 400, height: 300, mime: 'image/png' });
    expect(imageSize(onWhite(() => {}, 'jpeg'))).toEqual({ width: 400, height: 300, mime: 'image/jpeg' });
    const canvas = createCanvas(37, 21);
    expect(imageSize(new Uint8Array(await canvas.encode('webp', 80)))).toMatchObject({ width: 37, height: 21, mime: 'image/webp' });
    expect(imageSize(new Uint8Array(await canvas.encode('avif')))).toMatchObject({ width: 37, height: 21, mime: 'image/avif' });
    const huge = onWhite(() => {});
    new DataView(huge.buffer, huge.byteOffset).setUint32(16, 60_000);
    await expect(decodeImage(huge, 1024)).rejects.toMatchObject({ code: 'BAD_PAYLOAD', message: expect.stringMatching(/16 million/) });
    await expect(decodeImage(new TextEncoder().encode('%PDF-1.7'), 1024)).rejects.toMatchObject({ code: 'BAD_PAYLOAD' });
    await expect(decodeImage(onWhite(() => {}).subarray(0, 60), 1024)).rejects.toMatchObject({ code: 'BAD_PAYLOAD' });
  });

  it('reads an SVG logo', async () => {
    const svg = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><circle cx="20" cy="10" r="9" fill="red"/></svg>');
    const image = await decodeImage(svg, 512);
    expect([image.width, image.height]).toEqual([512, 256]);
    expect(cutOut(image, 'auto').method).toBe('transparency');
  });
});

describe('the texture', () => {
  it('is square, small enough, and carries the product colour past its edge so no background shows', async () => {
    const image = await decodeImage(onWhite((c) => disc(c, 200, 150, 90, '#b3261e')), 1024);
    const t = await bakeTexture(image, cutOut(image, 'auto'), 512);
    expect(imageSize(t.jpeg)).toEqual({ width: 512, height: 512, mime: 'image/jpeg' });
    expect(t.jpeg.byteLength).toBeLessThan(1_000_000);
    expect(t.average[0]).toBeGreaterThan(170);
    const back = await decodeImage(t.jpeg, 512);
    expect(back.data[1]).toBeLessThan(60); // The corner, outside the disc, is red rather than white.
  });
});

/** Undirected edges of front and body together, matched by position. */
function edgeUse(r: Relief): Map<string, number> {
  const use = new Map<string, number>();
  for (const m of [r.front, r.body]) {
    const key = (i: number) => [0, 1, 2].map((k) => Math.round(m.positions[i * 3 + k]! * 1e6)).join(',');
    for (let t = 0; t < m.indices.length; t += 3) {
      const [a, b, c] = [key(m.indices[t]!), key(m.indices[t + 1]!), key(m.indices[t + 2]!)];
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) use.set(p < q ? `${p}|${q}` : `${q}|${p}`, (use.get(p < q ? `${p}|${q}` : `${q}|${p}`) ?? 0) + 1);
    }
  }
  return use;
}
/** Signed volume: positive when every face points outwards. */
function volume(r: Relief): number {
  let v = 0;
  for (const m of [r.front, r.body]) {
    for (let t = 0; t < m.indices.length; t += 3) {
      const p = [0, 1, 2].map((k) => [...m.positions.subarray(m.indices[t + k]! * 3, m.indices[t + k]! * 3 + 3)]) as [number[], number[], number[]];
      v += (p[0][0]! * (p[1][1]! * p[2][2]! - p[1][2]! * p[2][1]!) - p[0][1]! * (p[1][0]! * p[2][2]! - p[1][2]! * p[2][0]!) + p[0][2]! * (p[1][0]! * p[2][1]! - p[1][1]! * p[2][0]!)) / 6;
    }
  }
  return v;
}
const depthAt = (m: Mesh, x: number, y: number) => {
  let best = Infinity, z = 0;
  for (let i = 0; i < m.positions.length; i += 3) {
    const d = Math.hypot(m.positions[i]! - x, m.positions[i + 1]! - y);
    if (d < best) [best, z] = [d, m.positions[i + 2]!];
  }
  return z;
};

describe('the relief', () => {
  let cut: CutOut;
  beforeAll(async () => { cut = cutOut(await decodeImage(onWhite((c) => disc(c, 200, 150, 90, '#b3261e')), 1024), 'auto'); });
  const relief = (o: Partial<Parameters<typeof buildRelief>[1]> = {}, from = cut) => buildRelief(from, { budget: 12_000, widthMetres: 0.2, roundness: 0.5, ...o });

  it('stands on the ground at the asked width and is highest in the middle', () => {
    const r = relief();
    expect(r.depthSource).toBe('outline');
    expect(r.size[0]).toBeCloseTo(0.2, 5);
    expect(r.size[1]).toBeCloseTo(0.2, 2);
    const ys = r.front.positions.filter((_, i) => i % 3 === 1);
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
    // Half round: a disc 20 cm across rises about 5 cm.
    expect(depthAt(r.front, 0, 0.1) - depthAt(r.front, 0.0995, 0.1)).toBeCloseTo(0.05, 2);
    expect(depthAt(r.front, 0.05, 0.1)).toBeGreaterThan(depthAt(r.front, 0.09, 0.1));
  });

  it('is closed all round with every face pointing outwards, including for awkward outlines', async () => {
    const shapes = [cut];
    shapes.push(cutOut(await decodeImage(picture(300, 300, (c) => { c.fillStyle = '#333'; c.fillRect(0, 0, 150, 150); c.fillRect(150, 150, 150, 150); c.fillRect(20, 200, 90, 6); }), 1024), 'auto'));
    shapes.push(cutOut(await decodeImage(picture(300, 200, (c) => { c.lineWidth = 24; c.beginPath(); c.arc(150, 100, 70, 0, 7); c.stroke(); }), 1024), 'auto'));
    for (const s of shapes) {
      const r = relief({}, s);
      expect([...edgeUse(r).values()].every((n) => n === 2)).toBe(true);
      expect(volume(r)).toBeGreaterThan(0);
      for (const m of [r.front, r.body]) for (let i = 0; i < m.normals.length; i += 3) expect(Math.hypot(m.normals[i]!, m.normals[i + 1]!, m.normals[i + 2]!)).toBeCloseTo(1, 4);
    }
  });

  it.each([4_000, 12_000, 19_000])('uses most of a %i triangle budget and never more', (budget) => {
    const { triangles, front, body } = relief({ budget });
    expect(triangles).toBe((front.indices.length + body.indices.length) / 3);
    expect(triangles).toBeLessThanOrEqual(budget);
    expect(triangles).toBeGreaterThan(budget * 0.7);
  });

  it('follows a depth map, in either direction, and refuses one of a different shape', async () => {
    const ramp = (flip: boolean): Promise<Raster> => decodeImage(picture(400, 300, (c) => {
      const g = c.createLinearGradient(110, 0, 290, 0);
      g.addColorStop(flip ? 1 : 0, '#000');
      g.addColorStop(flip ? 0 : 1, '#fff');
      c.fillStyle = g;
      c.fillRect(0, 0, 400, 300);
    }), 1024);
    const lean = (r: Relief) => depthAt(r.front, 0.05, 0.1) - depthAt(r.front, -0.05, 0.1);
    const right = relief({ depthMap: await ramp(false) });
    expect(right.depthSource).toBe('depth map');
    expect(lean(right)).toBeGreaterThan(0.01);
    expect(lean(relief({ depthMap: await ramp(true) }))).toBeLessThan(-0.01);
    expect(lean(relief({ depthMap: await ramp(false), nearIsDark: true }))).toBeLessThan(-0.01);
    const square = await decodeImage(picture(200, 200, () => {}), 1024);
    expect(() => relief({ depthMap: square })).toThrow(expect.objectContaining({ code: 'BAD_PAYLOAD', message: expect.stringMatching(/same shape/) }));
  });

  it('gives the same model for the same picture', () => expect(relief()).toEqual(relief()));
});
