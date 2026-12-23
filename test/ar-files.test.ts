import { createCanvas } from '@napi-rs/canvas';
import { crc32 } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { identifier, inspectGlb, safeName, writeGlb, writeGltf, type AssetParts } from '../src/ar/gltf.ts';
import { bakeTexture, cutOut, decodeImage, imageSize } from '../src/ar/image.ts';
import { writeMaterialX } from '../src/ar/materialx.ts';
import { buildRelief } from '../src/ar/relief.ts';
import { writeUsdz } from '../src/ar/usdz.ts';
import { storeZip } from '../src/ar/zip.ts';

/** Reads stored entries straight from their local headers. */
function entries(zip: Uint8Array) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out: { name: string; start: number; method: number; crc: number; bytes: Uint8Array }[] = [];
  for (let at = 0; v.getUint32(at, true) === 0x04034b50;) {
    const size = v.getUint32(at + 22, true), name = v.getUint16(at + 26, true), start = at + 30 + name + v.getUint16(at + 28, true);
    out.push({ name: Buffer.from(zip.subarray(at + 30, at + 30 + name)).toString(), start, method: v.getUint16(at + 8, true), crc: v.getUint32(at + 14, true), bytes: zip.subarray(start, start + size) });
    at = start + size;
  }
  return out;
}

let parts: AssetParts;
beforeAll(async () => {
  const canvas = createCanvas(200, 200), c = canvas.getContext('2d');
  c.fillStyle = '#b3261e';
  c.arc(100, 100, 80, 0, 7);
  c.fill();
  const image = await decodeImage(new Uint8Array(canvas.toBuffer('image/png')), 1024), cut = cutOut(image, 'auto');
  const relief = buildRelief(cut, { budget: 4000, widthMetres: 0.2, roundness: 0.5 });
  parts = { name: 'dome-lamp', relief, texture: (await bakeTexture(image, cut, 512)).jpeg, edge: [255, 0, 0], finish: 'metal' };
});

describe('3D files', () => {
  it('writes a GLB whose measured facts match the model', () => {
    const glb = writeGlb(parts);
    expect(inspectGlb(glb)).toEqual({
      bytes: glb.byteLength, triangles: parts.relief.triangles, joints: 0,
      vertices: (parts.relief.front.positions.length + parts.relief.body.positions.length) / 3,
      textures: [{ width: 512, height: 512, bytes: parts.texture.byteLength, mime: 'image/jpeg' }],
    });
    expect(writeGlb(parts)).toEqual(glb);
  });

  it('writes glTF with its data and picture as named neighbours', () => {
    const { json, bin } = writeGltf(parts), doc = JSON.parse(json);
    expect(doc.buffers).toEqual([{ byteLength: bin.byteLength, uri: 'dome-lamp.bin' }]);
    expect(doc.images[0].uri).toBe('dome-lamp.jpg');
    expect(doc.materials[1].pbrMetallicRoughness).toMatchObject({ baseColorFactor: [1, 0, 0, 1], metallicFactor: 1 });
  });

  it('writes a USDZ that iPhones accept: scene first, nothing compressed, contents on 64-byte boundaries', () => {
    const files = entries(writeUsdz(parts));
    expect(files.map((f) => f.name)).toEqual(['dome-lamp.usda', 'textures/front.jpg']);
    for (const f of files) {
      expect([f.method, f.start % 64]).toEqual([0, 0]);
      expect(f.crc).toBe(crc32(f.bytes));
    }
    expect(imageSize(files[1]!.bytes)?.width).toBe(512);
    expect(Buffer.from(files[0]!.bytes).toString()).toContain('def Xform "dome_lamp"');
  });

  it('pads correctly whatever the name length', () => {
    for (let n = 1; n < 70; n++) for (const f of entries(storeZip([{ name: 'x'.repeat(n), bytes: new Uint8Array(n) }, { name: 'y', bytes: new Uint8Array(3) }], 64))) expect(f.start % 64).toBe(0);
  });

  it('writes the shader graph with the same finish', () => {
    expect(writeMaterialX(parts)).toMatch(/<input name="metalness" type="float" value="1" \/>[\s\S]*value="1, 0, 0"/);
  });

  it('makes safe names from anything', () => {
    expect([safeName('Café “Dôme” / Lamp <3'), safeName('ランプ'), safeName('../../etc/passwd')]).toEqual(['cafe-dome-lamp-3', 'product', 'etc-passwd']);
    expect(identifier('3-way')).toBe('a_3_way');
  });

  it('refuses files that are not whole GLBs', () => {
    const glb = writeGlb(parts);
    for (const bytes of [new Uint8Array(0), new TextEncoder().encode('{"asset":{"version":"2.0"}}'), glb.subarray(0, 400)]) expect(() => inspectGlb(bytes)).toThrow(expect.objectContaining({ code: 'BAD_PAYLOAD' }));
    const broken = Uint8Array.from(glb);
    broken[20] = 0x21;
    expect(() => inspectGlb(broken)).toThrow(expect.objectContaining({ code: 'BAD_PAYLOAD' }));
  });
});
