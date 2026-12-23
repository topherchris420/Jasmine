import { badge, button, fill, h, icon, num } from './ui.js';

/**
 * Shows what the Brand Kit, AR Asset and Platform Check steps produced: a model to turn, files to download, the brand
 * and the limits. The model is the GLB itself, drawn with plain WebGL, so what is shown is what is downloaded.
 */

const KINDS = { 'ar-asset': 'asset', 'ar-check': 'check', 'brand-kit': 'brand' };
const usable = {
  asset: (v) => typeof v.files?.glb?.url === 'string',
  check: (v) => Array.isArray(v.platforms),
  brand: (v) => Array.isArray(v.colours),
};

/** Finds these steps' results wherever the workflow put them in its output; null when there are none. */
export function findArResult(output) {
  const found = {};
  const walk = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 4) return;
    const key = Object.hasOwn(KINDS, value.kind) ? KINDS[value.kind] : undefined;
    if (key && usable[key](value)) found[key] ??= value;
    else for (const v of Object.values(value)) walk(v, depth + 1);
  };
  walk(output, 0);
  return found.asset || found.check || found.brand ? found : null;
}

/**
 * A saved file's address on the address Studio is open at. Links carry the server's public address, which the page may
 * not read from when Studio is open as localhost.
 */
export function sameOrigin(url) {
  try {
    const u = new URL(url, location.href);
    return u.pathname.startsWith('/assets/') ? u.pathname + u.search : null;
  } catch {
    return null;
  }
}

/** Reads the parts of a GLB the preview draws. */
export function parseGlb(buffer) {
  const v = new DataView(buffer);
  if (v.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
  const size = v.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, size)));
  const start = 28 + size;
  const read = (i) => {
    const a = json.accessors[i], view = json.bufferViews[a.bufferView];
    const Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
    const at = start + (view.byteOffset ?? 0) + (a.byteOffset ?? 0), n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    return new Type(buffer.slice(at, at + n * Type.BYTES_PER_ELEMENT));
  };
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const parts = json.meshes.flatMap((m) => m.primitives).map((p) => {
    const bounds = json.accessors[p.attributes.POSITION], m = json.materials?.[p.material]?.pbrMetallicRoughness ?? {};
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], bounds.min[c]);
      max[c] = Math.max(max[c], bounds.max[c]);
    }
    return {
      positions: read(p.attributes.POSITION), normals: read(p.attributes.NORMAL), uvs: read(p.attributes.TEXCOORD_0), indices: read(p.indices),
      textured: !!m.baseColorTexture, colour: m.baseColorFactor ?? [1, 1, 1, 1], metallic: m.metallicFactor ?? 1, roughness: m.roughnessFactor ?? 1,
    };
  });
  const image = json.images?.[0], view = image && json.bufferViews[image.bufferView];
  return { parts, min, max, image: view ? { mime: image.mimeType, bytes: new Uint8Array(buffer, start + (view.byteOffset ?? 0), view.byteLength) } : null };
}

/* ---------------- drawing ---------------- */

const VERTEX = `#version 300 es
in vec3 position; in vec3 normal; in vec2 uv;
uniform mat4 view; uniform mat4 projection;
out vec3 n; out vec3 p; out vec2 t;
void main() { vec4 at = view * vec4(position, 1.0); p = at.xyz; n = mat3(view) * normal; t = uv; gl_Position = projection * at; }`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 n; in vec3 p; in vec2 t;
uniform sampler2D picture; uniform bool textured; uniform vec3 colour; uniform float metallic; uniform float roughness;
out vec4 result;
void main() {
  vec3 N = normalize(n), V = normalize(-p), L = normalize(vec3(-0.45, 0.7, 0.75)), H = normalize(L + V);
  vec3 base = textured ? pow(texture(picture, t).rgb, vec3(2.2)) : colour;
  float shine = pow(max(dot(N, H), 0.0), mix(160.0, 6.0, roughness)) * mix(1.1, 0.08, roughness);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 4.0) * (1.0 - roughness) * 0.35;
  vec3 light = vec3(0.42 + 0.18 * N.y) + vec3(0.72) * max(dot(N, L), 0.0);
  vec3 lit = base * light * mix(1.0, 0.8, metallic) + (shine + rim) * mix(vec3(0.5), base * 1.6, metallic);
  result = vec4(pow(lit, vec3(1.0 / 2.2)), 1.0);
}`;

/** Browsers allow only a few 3D drawings at once, so the previous preview gives its place up. */
let release = null;

function createScene(canvas, model, bitmap) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!gl) return null;
  release?.();
  release = () => gl.getExtension('WEBGL_lose_context')?.loseContext();
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const uniform = (name) => gl.getUniformLocation(program, name);
  const parts = model.parts.map((part) => {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    for (const [name, data, n] of [['position', part.positions, 3], ['normal', part.normals, 3], ['uv', part.uvs, 2]]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, n, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW);
    return { ...part, array, type: part.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
  });
  if (bitmap) {
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  const centre = model.min.map((v, i) => (v + model.max[i]) / 2);
  const radius = Math.hypot(...model.min.map((v, i) => (model.max[i] - v) / 2)) || 1;
  return (yaw, pitch) => {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio)), height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // Far enough back that the model fits whichever way it is turned.
    const f = 1 / Math.tan(0.3), aspect = width / height, far = (radius * f * 1.08) / Math.min(1, aspect);
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    const r = [[cy, 0, sy], [sp * sy, cp, -sp * cy], [-cp * sy, sp, cp * cy]];
    const move = r.map((row, i) => -(row[0] * centre[0] + row[1] * centre[1] + row[2] * centre[2]) - (i === 2 ? far : 0));
    const near = Math.max(radius * 0.05, far - radius * 1.5), end = far + radius * 1.5;
    gl.uniformMatrix4fv(uniform('view'), false, [r[0][0], r[1][0], r[2][0], 0, r[0][1], r[1][1], r[2][1], 0, r[0][2], r[1][2], r[2][2], 0, ...move, 1]);
    gl.uniformMatrix4fv(uniform('projection'), false, [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (end + near) / (near - end), -1, 0, 0, (2 * end * near) / (near - end), 0]);
    for (const part of parts) {
      gl.uniform1i(uniform('textured'), part.textured && bitmap ? 1 : 0);
      gl.uniform3fv(uniform('colour'), part.colour.slice(0, 3));
      gl.uniform1f(uniform('metallic'), part.metallic);
      gl.uniform1f(uniform('roughness'), part.roughness);
      gl.bindVertexArray(part.array);
      gl.drawElements(gl.TRIANGLES, part.indices.length, part.type, 0);
    }
  };
}

/**
 * A canvas showing a GLB that turns when dragged or with the arrow keys. `drift` lets it sway until someone takes over.
 * Rejects when the file cannot be read or this browser cannot draw it.
 */
export async function turntable(url, name, { drift = false } = {}) {
  const canvas = h('canvas', { class: 'ar-canvas', tabindex: 0, role: 'img', 'aria-label': `3D preview of ${name}. Drag it or use the arrow keys to turn it.` });
  const angle = { yaw: -0.55, pitch: 0.22 };
  let paint = null, swaying = drift;
  const turn = (yaw, pitch) => {
    Object.assign(angle, { yaw, pitch: Math.max(-1.3, Math.min(1.3, pitch)) });
    paint?.(angle.yaw, angle.pitch);
  };
  canvas.turn = (yaw, pitch) => { swaying = false; turn(yaw, pitch); };
  let from = null;
  canvas.addEventListener('pointerdown', (e) => { swaying = false; from = { x: e.clientX, y: e.clientY, ...angle }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (from) turn(from.yaw + (e.clientX - from.x) * 0.01, from.pitch + (e.clientY - from.y) * 0.01); });
  for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { from = null; });
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[e.key];
    if (!step) return;
    e.preventDefault();
    canvas.turn(angle.yaw + step[0], angle.pitch + step[1]);
  });
  const res = await fetch(url);
  if (!res.ok) throw new Error(res.status === 403 ? 'its link has expired. Run the workflow again' : `the server returned ${res.status}`);
  const model = parseGlb(await res.arrayBuffer());
  const bitmap = model.image ? await createImageBitmap(new Blob([model.image.bytes], { type: model.image.mime })) : null;
  paint = createScene(canvas, model, bitmap);
  if (!paint) throw new Error('this browser cannot draw 3D. You can still download the files');
  new ResizeObserver(() => paint(angle.yaw, angle.pitch)).observe(canvas);
  if (drift) {
    // Drawn only while someone could be looking at it.
    let visible = false, start = 0;
    const frame = (now) => {
      if (!swaying || !visible) return;
      start ||= now;
      const t = (now - start) / 1000;
      turn(Math.sin(t * 0.55) * 0.75, 0.2 + Math.sin(t * 0.4) * 0.12);
      requestAnimationFrame(frame);
    };
    new IntersectionObserver(([entry]) => { const was = visible; visible = entry.isIntersecting; if (visible && !was) requestAnimationFrame(frame); }).observe(canvas);
  }
  return canvas;
}

function preview(asset) {
  const stage = h('div', { class: 'ar-stage' }, h('p', { class: 'muted small', role: 'status' }, 'Loading the 3D preview…'));
  const load = async () => {
    const url = sameOrigin(asset.files.glb.url);
    if (!url) throw new Error('the file is not stored on this Jasmine');
    const canvas = await turntable(url, asset.name);
    const views = [['Front', 0, 0], ['Side', -1.45, 0.05], ['Back', Math.PI, 0]];
    fill(stage, canvas, h('div', { class: 'ar-angles', role: 'group', 'aria-label': 'View from' }, views.map(([label, yaw, pitch]) => button(label, { size: 'sm', onClick: () => canvas.turn(yaw, pitch) }))));
  };
  load().catch((e) => fill(stage, h('p', { class: 'muted small', role: 'status' }, `The preview could not be shown: ${e.message}.`)));
  return stage;
}

/* ---------------- result ---------------- */

const size = (bytes) => (bytes >= 1e6 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const DOWNLOADS = [['glb', 'GLB', 'Most 3D and AR tools'], ['usdz', 'USDZ', 'iPhone and iPad'], ['kit', 'Source kit', 'glTF, textures, shader graph, depth map']];

function downloads(asset) {
  return h('ul', { class: 'ar-files' }, DOWNLOADS.map(([key, label, use]) => {
    const file = asset.files[key], url = file && sameOrigin(file.url);
    return url ? h('li', {}, h('a', { class: 'btn btn-sm', href: url, download: file.name }, icon('download', 14), label), h('span', { class: 'muted small' }, `${use} · ${size(file.bytes)}`)) : null;
  }));
}

const STATUS = { pass: ['check', 'Within the limit'], warn: ['alert', 'Not as recommended'], fail: ['close', 'Over the limit'] };

function checks(check) {
  return h('div', { class: 'stack-sm' }, check.platforms.map((p) => h('section', { class: 'ar-check' },
    h('div', { class: 'row spread' }, h('h3', {}, p.name), badge(p.passed ? 'Within published limits' : 'Over a published limit', p.passed ? 'success' : 'danger')),
    h('ul', {}, p.checks.map((c) => {
      const [glyph, meaning] = STATUS[c.status] ?? STATUS.warn;
      return h('li', { class: `ar-${c.status}` }, h('span', { class: 'ar-status', title: meaning }, icon(glyph, 13), h('span', { class: 'sr-only' }, meaning)),
        h('span', {}, h('strong', {}, `${c.label}: ${c.measured}`), h('a', { class: 'muted small', href: c.source, target: '_blank', rel: 'noopener noreferrer' }, c.limit)));
    })))),
  check.notChecked?.length ? h('p', { class: 'muted small' }, `Not checked: ${check.notChecked.map((x) => x[0].toLowerCase() + x.slice(1)).join('; ')}.`) : null);
}

function brandView(brand) {
  return h('section', { class: 'stack-sm' },
    h('h3', {}, brand.name || 'Brand'),
    brand.colours.length ? h('ul', { class: 'ar-swatches', 'aria-label': 'Colours' }, brand.colours.slice(0, 8).map((c) => h('li', { title: `Found in ${c.source}` }, h('span', { class: 'ar-swatch', style: { background: c.hex } }), h('code', {}, c.hex)))) : null,
    brand.fonts?.length ? h('p', { class: 'small' }, h('span', { class: 'muted' }, 'Fonts: '), brand.fonts.map((f) => f.name).join(', ')) : null,
    brand.notes?.length ? h('ul', { class: 'muted small ar-notes' }, brand.notes.map((n) => h('li', {}, n))) : null);
}

export function arResultView({ asset, check, brand }) {
  return h('div', { class: 'ar-result stack-sm' },
    asset ? [
      h('h3', {}, asset.name),
      asset.warning ? h('div', { class: 'callout callout-warning' }, icon('alert'), h('div', {}, asset.warning)) : null,
      preview(asset),
      h('p', { class: 'small' }, `${asset.size.widthCm} × ${asset.size.heightCm} × ${asset.size.depthCm} cm · ${num(asset.triangles)} triangles`),
      asset.note ? h('p', { class: 'muted small' }, asset.note) : null,
      downloads(asset),
    ] : null,
    check ? checks(check) : null,
    brand ? brandView(brand) : null);
}
