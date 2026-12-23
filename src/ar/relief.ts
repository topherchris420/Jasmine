import { EngineError } from '../errors.ts';
import { textureFrame, type CutOut, type Raster } from './image.ts';

export interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  /** From the top left of the texture, as glTF expects. */
  uvs: Float32Array;
  indices: Uint32Array;
}

export interface Relief {
  /** The shaped side, which carries the picture. */
  front: Mesh;
  /** Sides and flat back, in the edge colour. */
  body: Mesh;
  /** Width, height and depth in metres. */
  size: [number, number, number];
  triangles: number;
  depthSource: 'outline' | 'depth map';
  /** The shape as a depth map (near is light), in the picture's proportions. */
  heights: Raster;
}

export interface ReliefOptions {
  /** Most triangles the whole model may use. */
  budget: number;
  widthMetres: number;
  /** 0 is flat; 1 makes a disc into a half ball. */
  roundness: number;
  depthMap?: Raster | undefined;
  nearIsDark?: boolean | undefined;
}

/** Points sampled over the picture. Values above one half are inside the product. */
interface Grid {
  cols: number;
  rows: number;
  step: number;
  x: number;
  y: number;
  value: Float32Array;
}

/**
 * Turns an outline into a closed relief: a shaped front and a flat back. The front follows a depth map when there is
 * one. Without it, the outline is inflated like a balloon, which is a guess at the shape and not a measurement.
 */
export function buildRelief(cut: CutOut, o: ReliefOptions): Relief {
  if (o.depthMap && Math.abs(Math.log((o.depthMap.width / o.depthMap.height) * (cut.height / cut.width))) > 0.03) {
    throw new EngineError('BAD_PAYLOAD', `The depth map must be the same shape as the product image. The image is ${cut.width} × ${cut.height} and the depth map is ${o.depthMap.width} × ${o.depthMap.height}.`);
  }
  const covered = coverage(cut);
  const area = covered(cut.box.x, cut.box.y, cut.box.x + cut.box.width, cut.box.y + cut.box.height);
  // Four triangles for each filled square, front and back; then coarser until the sides fit the budget as well.
  let step = Math.sqrt((area * 4) / o.budget) * 0.95;
  let grid = sample(cut, covered, step), surface = contour(grid);
  while (countAll(surface) > o.budget) {
    step *= 1.015;
    grid = sample(cut, covered, step);
    surface = contour(grid);
  }
  if (!surface.triangles.length) throw new EngineError('BAD_PAYLOAD', 'The product in this picture is too thin to build. Use a picture where it is larger.');

  const n = surface.points.length / 2;
  const minSide = Math.min(cut.box.width, cut.box.height);
  const height = new Float64Array(n);
  if (o.depthMap) {
    const depth = depthReader(o.depthMap, cut);
    const raw = Array.from(height, (_, i) => depth(surface.points[i * 2]!, surface.points[i * 2 + 1]!) * (o.nearIsDark ? -1 : 1));
    // Stray pixels should not decide the range.
    const sorted = [...raw].sort((a, b) => a - b);
    const low = sorted[Math.floor((n - 1) * 0.02)]!, high = sorted[Math.ceil((n - 1) * 0.98)]!;
    for (let i = 0; i < n; i++) height[i] = high > low ? Math.min(1, Math.max(0, (raw[i]! - low) / (high - low))) * o.roundness * 0.5 * minSide : 0;
  } else {
    inflate(grid, surface, height, o.roundness);
  }
  const base = 0.04 * minSide;

  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, top = 0;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, surface.points[i * 2]!);
    x1 = Math.max(x1, surface.points[i * 2]!);
    y0 = Math.min(y0, surface.points[i * 2 + 1]!);
    y1 = Math.max(y1, surface.points[i * 2 + 1]!);
    top = Math.max(top, height[i]!);
  }
  const scale = o.widthMetres / (x1 - x0);
  const frame = textureFrame(cut);
  const flat = new Float32Array(n * 3), uvs = new Float32Array(n * 2), positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const px = surface.points[i * 2]!, py = surface.points[i * 2 + 1]!;
    flat.set([(px - (x0 + x1) / 2) * scale, (y1 - py) * scale, 0], i * 3);
    positions.set([flat[i * 3]!, flat[i * 3 + 1]!, (base + height[i]!) * scale], i * 3);
    uvs.set([(px - frame.x) / frame.side, (py - frame.y) / frame.side], i * 2);
  }
  const indices = Uint32Array.from(surface.triangles);
  const front: Mesh = { positions, normals: smoothNormals(positions, indices), uvs, indices };
  const body = backAndSides(front, flat, surface.outline);
  return {
    front, body, size: [o.widthMetres, (y1 - y0) * scale, (base + top) * scale],
    triangles: (front.indices.length + body.indices.length) / 3,
    depthSource: o.depthMap ? 'depth map' : 'outline',
    heights: drawHeights(cut, positions, uvs, indices, frame, (base + top) * scale),
  };
}

/* ---------------- outline ---------------- */

/** Product area inside any rectangle, in constant time, from running totals. */
function coverage(cut: CutOut): (x0: number, y0: number, x1: number, y1: number) => number {
  const w = cut.width + 1;
  const sums = new Float64Array(w * (cut.height + 1));
  for (let y = 0; y < cut.height; y++) {
    let row = 0;
    for (let x = 0; x < cut.width; x++) {
      row += cut.alpha[y * cut.width + x]! / 255;
      sums[(y + 1) * w + x + 1] = sums[y * w + x + 1]! + row;
    }
  }
  const at = (x: number, y: number) => {
    const cx = Math.min(cut.width, Math.max(0, x)), cy = Math.min(cut.height, Math.max(0, y));
    const ix = Math.min(cut.width - 1, Math.floor(cx)), iy = Math.min(cut.height - 1, Math.floor(cy));
    const fx = cx - ix, fy = cy - iy, i = iy * w + ix;
    return (sums[i]! * (1 - fx) + sums[i + 1]! * fx) * (1 - fy) + (sums[i + w]! * (1 - fx) + sums[i + w + 1]! * fx) * fy;
  };
  return (x0, y0, x1, y1) => at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0);
}

function sample(cut: CutOut, covered: ReturnType<typeof coverage>, step: number): Grid {
  // A spare ring of points outside the product closes the outline even where it touches the picture's edge.
  const cols = Math.ceil(cut.box.width / step) + 3, rows = Math.ceil(cut.box.height / step) + 3;
  const x = cut.box.x + (cut.box.width - (cols - 1) * step) / 2, y = cut.box.y + (cut.box.height - (rows - 1) * step) / 2;
  const value = new Float32Array(cols * rows);
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const px = x + c * step, py = y + r * step;
      value[r * cols + c] = covered(px - step / 2, py - step / 2, px + step / 2, py + step / 2) / (step * step);
    }
  }
  return { cols, rows, step, x, y, value };
}

interface Surface {
  /** Pixel coordinates, two per point. */
  points: number[];
  /** Grid position of each point, or -1 on the outline. */
  node: number[];
  /** Counter-clockwise seen from the front. */
  triangles: number[];
  /** Directed edges used by one triangle only. */
  outline: [number, number][];
  /** The outline's crossing on the grid edge to the right of (2k) or below (2k + 1) node k, as a fraction of a step. */
  crossing: Map<number, number>;
}

const countAll = (s: Surface) => (s.triangles.length / 3) * 2 + s.outline.length * 2;

/** Marching squares: follows the outline between grid points instead of stepping along them. */
function contour(g: Grid): Surface {
  const s: Surface = { points: [], node: [], triangles: [], outline: [], crossing: new Map() };
  const inside = (k: number) => g.value[k]! > 0.5;
  const ids = new Map<number, number>();
  const add = (key: number, node: number, col: number, row: number) => {
    let id = ids.get(key);
    if (id === undefined) {
      id = s.node.push(node) - 1;
      s.points.push(g.x + col * g.step, g.y + row * g.step);
      ids.set(key, id);
    }
    return id;
  };
  const corner = (k: number) => add(k * 3, k, k % g.cols, Math.floor(k / g.cols));
  const cross = (a: number, b: number) => {
    const k = Math.min(a, b), down = Math.abs(a - b) !== 1;
    // Kept off the grid points so that no triangle collapses.
    const t = Math.min(0.95, Math.max(0.05, (0.5 - g.value[k]!) / (g.value[Math.max(a, b)]! - g.value[k]!)));
    s.crossing.set(k * 2 + (down ? 1 : 0), t);
    return add(k * 3 + (down ? 2 : 1), -1, (k % g.cols) + (down ? 0 : t), Math.floor(k / g.cols) + (down ? t : 0));
  };
  for (let r = 0; r < g.rows - 1; r++) {
    for (let c = 0; c < g.cols - 1; c++) {
      const k = r * g.cols + c;
      // Counter-clockwise from the front, where up is the other way round from picture rows.
      const q = [k, k + g.cols, k + g.cols + 1, k + 1];
      const on = q.map(inside);
      if (!on.includes(true)) continue;
      if (on[0] === on[2] && on[1] === on[3] && on[0] !== on[1]) {
        // Two pieces that meet at a corner stay separate.
        for (let i = 0; i < 4; i++) if (on[i]) s.triangles.push(corner(q[i]!), cross(q[i]!, q[(i + 1) % 4]!), cross(q[(i + 3) % 4]!, q[i]!));
        continue;
      }
      const loop: number[] = [];
      for (let i = 0; i < 4; i++) {
        if (on[i]) loop.push(corner(q[i]!));
        if (on[i] !== on[(i + 1) % 4]) loop.push(cross(q[i]!, q[(i + 1) % 4]!));
      }
      for (let i = 1; i < loop.length - 1; i++) s.triangles.push(loop[0]!, loop[i]!, loop[i + 1]!);
    }
  }
  const n = s.node.length;
  const edges = new Set<number>();
  const each = (use: (a: number, b: number) => void) => {
    for (let t = 0; t < s.triangles.length; t += 3) for (let i = 0; i < 3; i++) use(s.triangles[t + i]!, s.triangles[t + ((i + 1) % 3)]!);
  };
  each((a, b) => edges.add(a * n + b));
  each((a, b) => { if (!edges.has(b * n + a)) s.outline.push([a, b]); });
  return s;
}

/* ---------------- depth ---------------- */

/**
 * Inflates the outline: solves for a surface under even pressure that is zero on the outline, then takes the root, which
 * turns a disc into a dome. Distances to the outline are exact, so the rim is smooth.
 */
function inflate(g: Grid, s: Surface, height: Float64Array, roundness: number): void {
  const u = new Float64Array(g.value.length);
  const nodes = s.node.filter((k) => k >= 0).sort((a, b) => a - b);
  const stencil = nodes.map((k) => {
    const reach = (edge: number, inwards: boolean) => {
      const t = s.crossing.get(edge);
      return t === undefined ? 1 : inwards ? t : 1 - t;
    };
    const l = reach((k - 1) * 2, false), r = reach(k * 2, true), t = reach((k - g.cols) * 2 + 1, false), b = reach(k * 2 + 1, true);
    return { k, l: 2 / (l * (l + r)), r: 2 / (r * (l + r)), t: 2 / (t * (t + b)), b: 2 / (b * (t + b)), sum: 2 / (l * r) + 2 / (t * b) };
  });
  const across = Math.min(g.cols, g.rows);
  const relax = 2 / (1 + Math.sin(Math.PI / across));
  for (let pass = 0; pass < across * 6; pass++) {
    let change = 0, peak = 0;
    for (const e of stencil) {
      // Points outside the product stay at zero, which is the outline's own value.
      const next = (1 + e.l * u[e.k - 1]! + e.r * u[e.k + 1]! + e.t * u[e.k - g.cols]! + e.b * u[e.k + g.cols]!) / e.sum;
      const d = relax * (next - u[e.k]!);
      u[e.k]! += d;
      change = Math.max(change, Math.abs(d));
      peak = Math.max(peak, u[e.k]!);
    }
    if (change < peak * 1e-6) break;
  }
  s.node.forEach((k, i) => { height[i] = k < 0 ? 0 : 2 * Math.sqrt(Math.max(0, u[k]!)) * g.step * roundness; });
}

/** Reads brightness from the depth map at the picture's own coordinates, blending between pixels. */
function depthReader(map: Raster, cut: CutOut): (x: number, y: number) => number {
  const at = (x: number, y: number) => {
    const i = (Math.min(map.height - 1, Math.max(0, y)) * map.width + Math.min(map.width - 1, Math.max(0, x))) * 4;
    return map.data[i]! * 0.299 + map.data[i + 1]! * 0.587 + map.data[i + 2]! * 0.114;
  };
  return (px, py) => {
    const x = (px / cut.width) * map.width - 0.5, y = (py / cut.height) * map.height - 0.5;
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
  };
}

/** Draws the finished front as a depth map that can be edited and given back to the step. */
function drawHeights(cut: CutOut, positions: Float32Array, uvs: Float32Array, indices: Uint32Array, frame: { x: number; y: number; side: number }, top: number): Raster {
  const k = Math.min(1, 512 / Math.max(cut.width, cut.height));
  const width = Math.max(1, Math.round(cut.width * k)), height = Math.max(1, Math.round(cut.height * k));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const point = (i: number) => [
    ((uvs[i * 2]! * frame.side + frame.x) / cut.width) * width, ((uvs[i * 2 + 1]! * frame.side + frame.y) / cut.height) * height,
    (positions[i * 3 + 2]! / top) * 255,
  ] as const;
  for (let t = 0; t < indices.length; t += 3) {
    const a = point(indices[t]!), b = point(indices[t + 1]!), c = point(indices[t + 2]!);
    const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (!det) continue;
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y < Math.min(height, Math.ceil(Math.max(a[1], b[1], c[1]))); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x < Math.min(width, Math.ceil(Math.max(a[0], b[0], c[0]))); x++) {
        const p = ((b[1] - c[1]) * (x + 0.5 - c[0]) + (c[0] - b[0]) * (y + 0.5 - c[1])) / det;
        const q = ((c[1] - a[1]) * (x + 0.5 - c[0]) + (a[0] - c[0]) * (y + 0.5 - c[1])) / det;
        if (p < -1e-6 || q < -1e-6 || p + q > 1 + 1e-6) continue;
        const i = (y * width + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = p * a[2] + q * b[2] + (1 - p - q) * c[2];
      }
    }
  }
  return { width, height, data };
}

/* ---------------- surfaces ---------------- */

function normalise(v: Float32Array): Float32Array {
  for (let i = 0; i < v.length; i += 3) {
    const l = Math.hypot(v[i]!, v[i + 1]!, v[i + 2]!);
    if (l > 1e-20) for (let c = 0; c < 3; c++) v[i + c]! /= l;
    else v.set([0, 0, 1], i);
  }
  return v;
}

/** Each point's normal is the average of the faces around it, larger faces counting for more. */
function smoothNormals(p: Float32Array, indices: Uint32Array): Float32Array {
  const out = new Float32Array(p.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) out[i + k]! += n[k]!;
  }
  return normalise(out);
}

function backAndSides(front: Mesh, flat: Float32Array, outline: [number, number][]): Mesh {
  const n = flat.length / 3;
  // Outline points get their own copies, so that the sides meet the front and back in a crisp edge.
  const rim = new Map<number, number>();
  for (const [a] of outline) rim.set(a, n + rim.size * 2);
  const positions = new Float32Array((n + rim.size * 2) * 3), normals = new Float32Array(positions.length), uvs = new Float32Array((n + rim.size * 2) * 2);
  positions.set(flat);
  uvs.set(front.uvs);
  for (let i = 0; i < n; i++) normals[i * 3 + 2] = -1;
  for (const [i, to] of rim) {
    positions.set(front.positions.subarray(i * 3, i * 3 + 3), to * 3);
    positions.set(flat.subarray(i * 3, i * 3 + 3), (to + 1) * 3);
    uvs.set(front.uvs.subarray(i * 2, i * 2 + 2), to * 2);
    uvs.set(front.uvs.subarray(i * 2, i * 2 + 2), (to + 1) * 2);
  }
  const indices: number[] = [];
  for (let t = 0; t < front.indices.length; t += 3) indices.push(front.indices[t]!, front.indices[t + 2]!, front.indices[t + 1]!);
  for (const [a, b] of outline) {
    const p = rim.get(a)!, q = rim.get(b)!;
    indices.push(q, p, p + 1, q, p + 1, q + 1);
    const nx = flat[b * 3 + 1]! - flat[a * 3 + 1]!, ny = flat[a * 3]! - flat[b * 3]!;
    for (const i of [p, p + 1, q, q + 1]) {
      normals[i * 3]! += nx;
      normals[i * 3 + 1]! += ny;
    }
  }
  return { positions, normals: normalise(normals), uvs, indices: Uint32Array.from(indices) };
}
