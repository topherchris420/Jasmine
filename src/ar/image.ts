import { EngineError } from '../errors.ts';
import { toLab, type Rgb } from './colour.ts';

/** RGBA pixels, row by row from the top. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CutOut {
  width: number;
  height: number;
  /** One byte per pixel: 255 is product, 0 is background. */
  alpha: Uint8Array;
  /** The product's bounds in pixels. */
  box: { x: number; y: number; width: number; height: number };
  method: 'transparency' | 'background colour' | 'none';
  /** Part of the edge is so close to the background colour that it may be in the wrong place. */
  uncertain: boolean;
}

const MAX_PIXELS = 16_000_000;
const MAX_TEXTURE_BYTES = 1_000_000;
const bad = (message: string) => new EngineError('BAD_PAYLOAD', message);

/* ---------------- reading ---------------- */

/** Size and type from the file header, without decoding any pixels. */
export function imageSize(bytes: Uint8Array): { width: number; height: number; mime: string } | undefined {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number, n = 4) => String.fromCharCode(...bytes.subarray(at, at + n));
  try {
    if (v.getUint32(0) === 0x89504e47) return { width: v.getUint32(16), height: v.getUint32(20), mime: 'image/png' };
    if (v.getUint16(0) === 0xffd8) {
      for (let i = 2; i < bytes.length;) {
        if (bytes[i] !== 0xff) return undefined;
        const marker = bytes[i + 1]!;
        if (marker === 0xff) i++;
        else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: v.getUint16(i + 7), height: v.getUint16(i + 5), mime: 'image/jpeg' };
        else i += 2 + v.getUint16(i + 2);
      }
      return undefined;
    }
    if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
      const mime = 'image/webp';
      if (tag(12) === 'VP8X') return { width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint32(26, true) >>> 8), mime };
      if (tag(12) === 'VP8L') {
        const bits = v.getUint32(21, true);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff), mime };
      }
      return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff, mime };
    }
    if (tag(4) === 'ftyp' && /avi[fs]/.test(tag(8, 24))) {
      // The largest stated size: grids and thumbnails list several.
      const found = { width: 0, height: 0, mime: 'image/avif' };
      const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 65_536));
      for (let i = head.indexOf('ispe'); i >= 0; i = head.indexOf('ispe', i + 4)) {
        const width = v.getUint32(i + 8), height = v.getUint32(i + 12);
        if (width * height > found.width * found.height) Object.assign(found, { width, height });
      }
      return found.width ? found : undefined;
    }
  } catch {
    /* the header is cut short */
  }
  return undefined;
}

/** An SVG drawn at `side` pixels on its longer side, or undefined when the bytes are not SVG. */
function sizedSvg(bytes: Uint8Array, side: number): Uint8Array | undefined {
  if (!/^\uFEFF?\s*</.test(Buffer.from(bytes.subarray(0, 64)).toString('utf8'))) return undefined;
  const text = Buffer.from(bytes).toString('utf8');
  const root = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!root || /<!ENTITY/i.test(text)) return undefined;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(root)?.[1];
  const view = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const plain = (s: string | undefined) => (s && /^[\d.]+(?:px)?$/.test(s.trim()) ? parseFloat(s) : undefined);
  const w = view?.[2] || plain(attr('width')) || 1, h = view?.[3] || plain(attr('height')) || 1;
  if (!(w > 0 && h > 0)) return undefined;
  const k = side / Math.max(w, h);
  const sized = root.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/^<svg/i, `<svg width="${Math.max(1, Math.round(w * k))}" height="${Math.max(1, Math.round(h * k))}"${view ? '' : ` viewBox="0 0 ${w} ${h}"`}`);
  return new TextEncoder().encode(text.replace(root, () => sized));
}

/** Decodes a PNG, JPEG, WebP, AVIF or SVG, scaled down to fit `maxSide`. */
export async function decodeImage(bytes: Uint8Array, maxSide: number): Promise<Raster> {
  const size = imageSize(bytes);
  if (size && size.width * size.height > MAX_PIXELS) throw bad(`This picture is ${size.width} × ${size.height}. Use one with at most 16 million pixels.`);
  const source = size ? bytes : sizedSvg(bytes, maxSide);
  if (!source) throw bad('This file is not a picture Jasmine can read. Use a PNG, JPEG, WebP, AVIF or SVG.');
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  let image;
  try {
    image = await loadImage(source);
  } catch {
    throw bad('This picture is damaged or incomplete, so it could not be read.');
  }
  if (!(image.width > 0 && image.height > 0)) throw bad('This picture is damaged or incomplete, so it could not be read.');
  const k = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * k)), height = Math.max(1, Math.round(image.height * k));
  const context = createCanvas(width, height).getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/* ---------------- cutting out ---------------- */

/** Solves a small symmetric system by elimination. */
function solve(m: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[p]![i]!)) p = r;
    [m[i], m[p]] = [m[p]!, m[i]!];
    [b[i], b[p]] = [b[p]!, b[i]!];
    const d = m[i]![i]! || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = m[r]![i]! / d;
      for (let c = i; c < n; c++) m[r]![c]! -= f * m[i]![c]!;
      b[r]! -= f * b[i]!;
    }
  }
  return b.map((v, i) => v / (m[i]![i]! || 1e-12));
}

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;

/**
 * Finds the product. A picture's own transparency is used when it has any. Otherwise the background is read from the
 * border as a smoothly varying colour, so studio gradients count as plain, and whatever connects to the border in that
 * colour is removed. Areas of the same colour inside the product are not connected, so they stay.
 */
export function cutOut(image: Raster, mode: 'auto' | 'keep'): CutOut {
  const { width, height, data } = image;
  const total = width * height;
  if (mode === 'keep') return { width, height, alpha: new Uint8Array(total).fill(255), box: { x: 0, y: 0, width, height }, method: 'none', uncertain: false };

  let clear = 0;
  for (let i = 0; i < total; i++) if (data[i * 4 + 3]! < 128) clear++;
  if (clear > total * 0.002) {
    return finish(width, height, Uint8Array.from({ length: total }, (_, i) => (data[i * 4 + 3]! < 128 ? 0 : 255)), 'transparency');
  }

  const lab = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) lab.set(toLab([data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!]), i * 3);
  const basis = (i: number) => {
    const x = ((i % width) / width) * 2 - 1, y = (Math.floor(i / width) / height) * 2 - 1;
    return [1, x, y, x * x, x * y, y * y];
  };
  const border: number[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) border.push(y * width + x);
  let fit = [0, 1, 2].map((c) => [median(border.map((i) => lab[i * 3 + c]!)), 0, 0, 0, 0, 0]);
  const distance = (i: number) => {
    const b = basis(i);
    let d = 0;
    for (let c = 0; c < 3; c++) d += (lab[i * 3 + c]! - fit[c]!.reduce((sum, k, j) => sum + k * b[j]!, 0)) ** 2;
    return Math.sqrt(d);
  };
  let near: number[] = [];
  for (const limit of [18, 10, 6, 6]) {
    near = border.filter((i) => distance(i) < limit);
    if (near.length < border.length * 0.4) break;
    const m = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    const rhs = [0, 1, 2].map(() => new Array<number>(6).fill(0));
    for (const i of near) {
      const b = basis(i);
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) m[r]![c]! += b[r]! * b[c]!;
        for (let c = 0; c < 3; c++) rhs[c]![r]! += b[r]! * lab[i * 3 + c]!;
      }
    }
    fit = rhs.map((b) => solve(m.map((r) => [...r]), b));
  }
  if (near.length < border.length * 0.6) {
    throw bad('Jasmine could not find a plain background around the product. Use a photo on a plain background or a PNG with a transparent one, or set Background to “Keep the whole picture”.');
  }
  const noise = Math.sqrt(near.reduce((sum, i) => sum + distance(i) ** 2, 0) / near.length);
  // A perfectly even background can be told from an off-white product; a grainy one needs more room.
  const tolerance = Math.min(12, Math.max(1.2, 1 + 4 * noise));
  const away = Float32Array.from({ length: total }, (_, i) => distance(i));
  const alpha = clearFrom(border, away, Math.max(4, tolerance * 1.6), width);
  // A closer cut finds surfaces that are nearly the background colour, such as a white table top on white. It also finds
  // the faint halo a JPEG leaves around edges, which is thin and patchy, so only solid areas are given back.
  const faint = clearFrom(border, away, tolerance, width);
  for (let i = 0; i < total; i++) if (alpha[i]) faint[i] = 0;
  // A JPEG halo stays inside one 16-pixel block, so an area at least 17 pixels across is a real surface.
  const reach = 8;
  const solid = around(faint, width, height, reach, (n, all) => n === all);
  const regained = around(solid, width, height, reach + 2, (n) => n > 0);
  let disputed = 0;
  for (let i = 0; i < total; i++) {
    if (!faint[i] || !regained[i]) continue;
    alpha[i] = 255;
    disputed++;
  }
  if (disputed) {
    // Pinholes left inside the returned area no longer reach the border, so they are part of the product.
    const open = clearFrom(border, Float32Array.from(alpha), 1, width);
    for (let i = 0; i < total; i++) if (open[i]) alpha[i] = 255;
  }
  const cut = finish(width, height, alpha, 'background colour');
  return { ...cut, uncertain: disputed > cut.alpha.reduce((n, v) => n + (v ? 1 : 0), 0) * 0.05 };
}

/** Marks each pixel by how many set pixels lie in the square around it. */
function around(mask: Uint8Array, width: number, height: number, reach: number, keep: (set: number, all: number) => boolean): Uint8Array {
  const w = width + 1, sums = new Int32Array(w * (height + 1)), out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) sums[(y + 1) * w + x + 1] = sums[y * w + x + 1]! + (row += mask[y * width + x] ? 1 : 0);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - reach), y1 = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - reach), x1 = Math.min(width, x + reach + 1);
      if (keep(sums[y1 * w + x1]! - sums[y0 * w + x1]! - sums[y1 * w + x0]! + sums[y0 * w + x0]!, (y1 - y0) * (x1 - x0))) out[y * width + x] = 255;
    }
  }
  return out;
}

/** Removes everything connected to the border that is within `limit` of the background colour. */
function clearFrom(border: number[], away: Float32Array, limit: number, width: number): Uint8Array {
  const alpha = new Uint8Array(away.length).fill(255);
  const queue = new Int32Array(away.length);
  let tail = 0;
  const visit = (i: number) => {
    if (alpha[i] && away[i]! < limit) {
      alpha[i] = 0;
      queue[tail++] = i;
    }
  };
  border.forEach(visit);
  for (let at = 0; at < tail; at++) {
    const i = queue[at]!, x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < away.length - width) visit(i + width);
  }
  return alpha;
}

/** Drops specks much smaller than the largest piece and measures what is left. */
function finish(width: number, height: number, alpha: Uint8Array, method: CutOut['method']): CutOut {
  const label = new Int32Array(alpha.length);
  const areas = [0];
  const stack: number[] = [];
  for (let s = 0; s < alpha.length; s++) {
    if (!alpha[s] || label[s]) continue;
    const id = areas.push(0) - 1;
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!, x = i % width;
      areas[id]!++;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j >= 0 && j < alpha.length && alpha[j] && !label[j]) {
          label[j] = id;
          stack.push(j);
        }
      }
    }
  }
  const largest = areas.reduce((a, b) => Math.max(a, b), 0);
  if (largest < Math.max(64, alpha.length * 0.002)) {
    throw bad(method === 'transparency' ? 'This picture is almost entirely transparent, so there is nothing to build.'
      : 'The product is almost the same colour as its background, so Jasmine could not find its edge. Use a photo on a contrasting background or a PNG with a transparent one.');
  }
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    if (areas[label[i]!]! < largest * 0.01) {
      alpha[i] = 0;
      continue;
    }
    const x = i % width, y = (i - x) / width;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { width, height, alpha, box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, method, uncertain: false };
}

/* ---------------- texture ---------------- */

/** The square part of the picture that becomes the texture. */
export function textureFrame({ box }: CutOut): { x: number; y: number; side: number } {
  const side = Math.max(box.width, box.height) * 1.04;
  return { x: box.x + (box.width - side) / 2, y: box.y + (box.height - side) / 2, side };
}

/**
 * The product as a square JPEG. Colours just inside the outline are spread outwards, so no background shows at the edge
 * when a phone blurs the texture at a distance.
 */
export async function bakeTexture(image: Raster, cut: CutOut, size: number): Promise<{ jpeg: Uint8Array; size: number; average: Rgb }> {
  const { createCanvas } = await import('@napi-rs/canvas');
  const { width, height } = image;
  const source = createCanvas(width, height);
  const from = source.getContext('2d');
  const pixels = from.createImageData(width, height);
  // Edge pixels are a mix of product and background; leave a two-pixel rim out unless the product is that thin.
  const trim = cut.method === 'none' || Math.min(cut.box.width, cut.box.height) < 24 ? 0 : 2;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && cut.alpha[y * width + x]! > 0;
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!solid(x, y) || (trim && !(solid(x - trim, y) && solid(x + trim, y) && solid(x, y - trim) && solid(x, y + trim)))) continue;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        pixels.data[i + c] = image.data[i + c]!;
        sum[c]! += image.data[i + c]!;
      }
      pixels.data[i + 3] = 255;
      count++;
    }
  }
  from.putImageData(pixels, 0, 0);
  const frame = textureFrame(cut);
  const canvas = createCanvas(size, size);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  const k = size / frame.side;
  context.drawImage(source, -frame.x * k, -frame.y * k, width * k, height * k);
  const out = context.getImageData(0, 0, size, size);
  spread(out.data, size);
  context.putImageData(out, 0, 0);
  let jpeg = new Uint8Array(0);
  for (const quality of [90, 80, 68, 55, 40]) {
    jpeg = new Uint8Array(await canvas.encode('jpeg', quality));
    if (jpeg.byteLength < MAX_TEXTURE_BYTES) break;
  }
  const n = Math.max(1, count);
  return { jpeg, size, average: [Math.round(sum[0]! / n), Math.round(sum[1]! / n), Math.round(sum[2]! / n)] };
}

/** Fills clear pixels with a smooth blend of the nearest solid ones, by averaging down to one pixel and back up. */
function spread(data: Uint8ClampedArray, size: number): void {
  let level = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = data[i * 4 + 3]! / 255;
    for (let c = 0; c < 3; c++) level[i * 4 + c] = data[i * 4 + c]! * a;
    level[i * 4 + 3] = a;
  }
  const levels = [level];
  for (let n = size >> 1; n >= 1; n >>= 1) {
    const next = new Float32Array(n * n * 4), wide = n * 2;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        for (let c = 0; c < 4; c++) {
          const at = (y * 2 * wide + x * 2) * 4 + c;
          next[(y * n + x) * 4 + c] = level[at]! + level[at + 4]! + level[at + wide * 4]! + level[at + wide * 4 + 4]!;
        }
        // Keep the weight at one or less so large solid areas do not drown out their edges.
        const w = next[(y * n + x) * 4 + 3]!;
        if (w > 1) for (let c = 0; c < 4; c++) next[(y * n + x) * 4 + c]! /= w;
      }
    }
    levels.push((level = next));
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l]!, coarse = levels[l + 1]!, n = size >> l, half = n >> 1;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = (y * n + x) * 4, w = fine[i + 3]!;
        if (w >= 1) continue;
        const cx = Math.min(half - 1, Math.max(0, (x - 0.5) / 2)), cy = Math.min(half - 1, Math.max(0, (y - 0.5) / 2));
        const x0 = Math.floor(cx), y0 = Math.floor(cy), x1 = Math.min(half - 1, x0 + 1), y1 = Math.min(half - 1, y0 + 1);
        const fx = cx - x0, fy = cy - y0;
        for (let c = 0; c < 3; c++) {
          const v = (coarse[(y0 * half + x0) * 4 + c]! * (1 - fx) + coarse[(y0 * half + x1) * 4 + c]! * fx) * (1 - fy)
            + (coarse[(y1 * half + x0) * 4 + c]! * (1 - fx) + coarse[(y1 * half + x1) * 4 + c]! * fx) * fy;
          fine[i + c]! += (1 - w) * v;
        }
        fine[i + 3] = 1;
      }
    }
  }
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = levels[0]![i * 4 + c]!;
    data[i * 4 + 3] = 255;
  }
}
