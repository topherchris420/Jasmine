import { EngineError } from '../errors.ts';
import { toLinear, type Rgb } from './colour.ts';
import { imageSize } from './image.ts';
import type { Mesh, Relief } from './relief.ts';

export type Finish = 'matte' | 'satin' | 'glossy' | 'metal';
export const FINISHES: Record<Finish, { roughness: number; metallic: number }> = {
  matte: { roughness: 0.9, metallic: 0 },
  satin: { roughness: 0.5, metallic: 0 },
  glossy: { roughness: 0.15, metallic: 0 },
  metal: { roughness: 0.3, metallic: 1 },
};

export interface AssetParts {
  /** Letters, digits and hyphens; see `safeName`. */
  name: string;
  relief: Relief;
  /** JPEG bytes. */
  texture: Uint8Array;
  edge: Rgb;
  finish: Finish;
}

/** A name that is valid as a file name and, with hyphens replaced, inside every format. */
export function safeName(text: string): string {
  const name = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48).replace(/^-+|-+$/g, '');
  return name || 'product';
}

/** An identifier: USD and MaterialX names cannot start with a digit or hold hyphens. */
export const identifier = (name: string): string => `${/^\d/.test(name) ? 'a_' : ''}${name.replace(/\W/g, '_')}`;

export const linearRgb = (c: Rgb): Rgb => [toLinear(c[0]), toLinear(c[1]), toLinear(c[2])];

const pad4 = (n: number) => (n + 3) & ~3;

function build(p: AssetParts, external?: { bin: string; image: string }): { json: Record<string, unknown>; bin: Uint8Array } {
  const chunks: { at: number; bytes: Uint8Array }[] = [];
  const bufferViews: Record<string, unknown>[] = [], accessors: Record<string, unknown>[] = [];
  let size = 0;
  const view = (bytes: Uint8Array, target?: number) => {
    chunks.push({ at: size, bytes });
    bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    size = pad4(size + bytes.byteLength);
    return bufferViews.length - 1;
  };
  const attribute = (a: Float32Array, type: 'VEC2' | 'VEC3', bounds = false) => {
    const n = type === 'VEC3' ? 3 : 2;
    const min = new Array<number>(n).fill(Infinity), max = new Array<number>(n).fill(-Infinity);
    a.forEach((v, i) => {
      min[i % n] = Math.min(min[i % n]!, v);
      max[i % n] = Math.max(max[i % n]!, v);
    });
    return accessors.push({ bufferView: view(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), 34962), componentType: 5126, count: a.length / n, type, ...(bounds ? { min, max } : {}) }) - 1;
  };
  const primitive = (m: Mesh, material: number) => {
    const attributes = { POSITION: attribute(m.positions, 'VEC3', true), NORMAL: attribute(m.normals, 'VEC3'), TEXCOORD_0: attribute(m.uvs, 'VEC2') };
    const small = m.positions.length / 3 < 65_535;
    const ix = small ? Uint16Array.from(m.indices) : m.indices;
    const indices = accessors.push({ bufferView: view(new Uint8Array(ix.buffer, ix.byteOffset, ix.byteLength), 34963), componentType: small ? 5123 : 5125, count: ix.length, type: 'SCALAR' }) - 1;
    return { attributes, indices, material };
  };
  const { roughness, metallic } = FINISHES[p.finish];
  const primitives = [primitive(p.relief.front, 0), primitive(p.relief.body, 1)];
  const image = external ? { uri: external.image, mimeType: 'image/jpeg' } : { bufferView: view(p.texture), mimeType: 'image/jpeg' };
  const json = {
    asset: { version: '2.0', generator: 'Jasmine' },
    scene: 0,
    scenes: [{ name: p.name, nodes: [0] }],
    nodes: [{ name: p.name, mesh: 0 }],
    meshes: [{ name: p.name, primitives }],
    materials: [
      { name: 'front', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: metallic, roughnessFactor: roughness } },
      { name: 'edge', pbrMetallicRoughness: { baseColorFactor: [...linearRgb(p.edge), 1], metallicFactor: metallic, roughnessFactor: roughness } },
    ],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ name: 'front', ...image }],
    accessors, bufferViews,
    buffers: [{ byteLength: size, ...(external ? { uri: external.bin } : {}) }],
  };
  const bin = new Uint8Array(size);
  for (const c of chunks) bin.set(c.bytes, c.at);
  return { json, bin };
}

/** One file holding the model and its texture. */
export function writeGlb(p: AssetParts): Uint8Array {
  const { json, bin } = build(p);
  const text = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonSize = pad4(text.length), total = 28 + jsonSize + bin.byteLength;
  const out = Buffer.alloc(total, 0x20);
  [0x46546c67, 2, total, jsonSize, 0x4e4f534a].forEach((v, i) => out.writeUInt32LE(v, i * 4));
  text.copy(out, 20);
  out.writeUInt32LE(bin.byteLength, 20 + jsonSize);
  out.writeUInt32LE(0x004e4942, 24 + jsonSize);
  out.set(bin, 28 + jsonSize);
  return new Uint8Array(out);
}

/** The same model as a text file with its data and texture alongside, for tools that do not open GLB. */
export function writeGltf(p: AssetParts): { json: string; bin: Uint8Array } {
  const { json, bin } = build(p, { bin: `${p.name}.bin`, image: `${p.name}.jpg` });
  return { json: JSON.stringify(json, null, 1), bin };
}

export interface GlbFacts {
  bytes: number;
  triangles: number;
  vertices: number;
  joints: number;
  textures: { width: number; height: number; bytes: number; mime: string }[];
}

/** Measures any GLB, not only Jasmine's own. */
export function inspectGlb(bytes: Uint8Array): GlbFacts {
  const bad = (why: string) => new EngineError('BAD_PAYLOAD', `This is not a usable GLB file: ${why}.`);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || v.getUint32(0, true) !== 0x46546c67) throw bad('it does not start like one');
  if (v.getUint32(4, true) !== 2) throw bad('only version 2 is supported');
  if (v.getUint32(8, true) > bytes.byteLength) throw bad('it is cut short');
  const jsonSize = v.getUint32(12, true);
  if (v.getUint32(16, true) !== 0x4e4f534a || 20 + jsonSize > bytes.byteLength) throw bad('its description is missing');
  type Items = Record<string, any>[];
  let json: { accessors?: Items; meshes?: Items; nodes?: Items; skins?: Items; images?: Items; bufferViews?: Items };
  try {
    json = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset + 20, jsonSize).toString('utf8'));
    const list = (x: unknown): Items => (Array.isArray(x) ? x : []);
    const count = (i: unknown) => Number(list(json.accessors)[i as number]?.['count'] ?? 0);
    let triangles = 0, vertices = 0;
    list(json.meshes).forEach((m, i) => {
      // A model placed twice is drawn twice.
      const uses = Math.max(1, list(json.nodes).filter((n) => n['mesh'] === i).length);
      for (const p of list(m['primitives'])) {
        const points = count(p['attributes']?.POSITION), drawn = p['indices'] === undefined ? points : count(p['indices']);
        const mode = p['mode'] ?? 4;
        vertices += points * uses;
        triangles += uses * (mode === 4 ? Math.floor(drawn / 3) : mode === 5 || mode === 6 ? Math.max(0, drawn - 2) : 0);
      }
    });
    const joints = new Set(list(json.skins).flatMap((s) => list(s['joints']) as unknown as number[])).size;
    const binStart = 20 + jsonSize + 8;
    const textures = list(json.images).map((image) => {
      const view = list(json.bufferViews)[image['bufferView']];
      let data: Uint8Array | undefined;
      if (view) data = bytes.subarray(binStart + (view['byteOffset'] ?? 0), binStart + (view['byteOffset'] ?? 0) + view['byteLength']);
      else if (typeof image['uri'] === 'string' && image['uri'].startsWith('data:')) data = Buffer.from(image['uri'].split(',')[1] ?? '', 'base64');
      const size = data && imageSize(data);
      return { width: size?.width ?? 0, height: size?.height ?? 0, bytes: data?.byteLength ?? 0, mime: size?.mime ?? String(image['mimeType'] ?? 'unknown') };
    });
    return { bytes: bytes.byteLength, triangles, vertices, joints, textures };
  } catch {
    throw bad('its description cannot be read');
  }
}
