import { EngineError } from '../errors.ts';
import { readBrand } from '../ar/brand.ts';
import { parseColour } from '../ar/colour.ts';
import { FINISHES, inspectGlb, safeName, writeGlb, writeGltf, type Finish } from '../ar/gltf.ts';
import { bakeTexture, cutOut, decodeImage, type Raster } from '../ar/image.ts';
import { writeMaterialX } from '../ar/materialx.ts';
import { checkPlatforms, type PlatformId } from '../ar/platforms.ts';
import { buildRelief } from '../ar/relief.ts';
import { writeUsdz } from '../ar/usdz.ts';
import { storeZip } from '../ar/zip.ts';
import { bool, f, loadFile, num, required, str, val } from './common.ts';
import type { NodeContext, NodeHandler } from './types.ts';

const BUDGETS = { light: 4_000, standard: 12_000, high: 19_000 };

/** A choice that may also arrive as data. */
function pick<T extends string>(ctx: NodeContext, key: string, allowed: readonly T[], fallback: T): T {
  const v = str(val(ctx, key, fallback)).trim().toLowerCase() || fallback;
  if ((allowed as readonly string[]).includes(v)) return v as T;
  throw new EngineError('BAD_PAYLOAD', `${key} must be one of: ${allowed.join(', ')}`);
}

function between(ctx: NodeContext, key: string, fallback: number, min: number, max: number): number {
  const n = num(val(ctx, key), fallback);
  if (n < min || n > max) throw new EngineError('BAD_PAYLOAD', `${key} must be between ${min} and ${max}`);
  return n;
}

const pngOf = async (r: Raster): Promise<Uint8Array> => {
  const { createCanvas } = await import('@napi-rs/canvas');
  const canvas = createCanvas(r.width, r.height), context = canvas.getContext('2d');
  const pixels = context.createImageData(r.width, r.height);
  pixels.data.set(r.data);
  context.putImageData(pixels, 0, 0);
  return new Uint8Array(await canvas.encode('png'));
};

const README = `The .glb opens in most 3D and AR tools. The .usdz opens in AR on iPhone and iPad.
The .gltf needs the .bin and .jpg beside it; use it where GLB is not accepted.
The .mtlx is the same material as a shader graph and uses the same .jpg.
depth.png is the shape: lighter is nearer. Edit it and give it back to the
AR Asset step as the depth map to change the shape.
`;

/** Brand kit, AR asset and platform check. All three run locally without a model. */
export const arHandlers: NodeHandler[] = [
  {
    type: 'brandKitNode',
    kind: 'action',
    spec: {
      label: 'Brand Kit', category: 'data', icon: 'palette',
      description: 'Read a website’s colours, fonts, logo and products, each with where it was found. Page scripts are not run.',
      fields: [f.text('url', 'Website address', { required: true, placeholder: 'https://example.com/products/lamp', help: 'A product page gives the most complete kit.' })],
      outputs: [
        { path: 'name', type: 'string' }, { path: 'primaryColour', type: 'string' }, { path: 'colours', type: 'array' }, { path: 'fonts', type: 'array' },
        { path: 'logo', type: 'object' }, { path: 'productImage', type: 'object' }, { path: 'products', type: 'array' }, { path: 'notes', type: 'string[]', description: 'What could not be read' },
      ],
      defaults: () => ({ url: '' }),
    },
    validate: (node) => required(node, 'url'),
    async run(ctx) {
      let url = str(val(ctx, 'url')).trim();
      if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
      return { output: { kind: 'brand-kit', ...(await readBrand(url, { fetch: ctx.services.fetch, signal: ctx.signal })) } };
    },
  },
  {
    type: 'arAssetNode',
    kind: 'action',
    sideEffect: () => true,
    idempotent: () => false,
    spec: {
      label: 'AR Asset', category: 'data', icon: 'cube',
      description: 'Turn a product picture into a 3D relief for AR: GLB, USDZ and a source kit with glTF, a MaterialX shader graph and a depth map.',
      fields: [
        f.text('imageUrl', 'Product image', { required: true, help: 'A web address or an uploaded file. A plain or transparent background works best.' }),
        f.text('name', 'Name', { placeholder: 'Desk lamp' }),
        f.num('widthCm', 'Width in centimetres', { help: 'The real width, so the product appears at the right size in AR.' }),
        f.select('finish', 'Finish', [['matte', 'Matte'], ['satin', 'Satin'], ['glossy', 'Glossy'], ['metal', 'Metal']]),
        f.text('edgeColour', 'Edge and back colour', { placeholder: '#0b5d63', help: 'Leave empty to use the product’s average colour.' }),
        f.select('background', 'Background', [['auto', 'Remove it'], ['keep', 'Keep the whole picture']]),
        f.num('roundness', 'Roundness (0–1)', { advanced: true, help: '0 is flat. 1 makes a disc into a half ball.' }),
        f.select('detail', 'Detail', [['light', 'Light (up to 4,000 triangles)'], ['standard', 'Standard (up to 12,000)'], ['high', 'High (up to 19,000)']], { advanced: true }),
        f.select('textureSize', 'Texture size', ['512', '1024', '2048'], { advanced: true, help: 'TikTok accepts up to 1024.' }),
        f.text('depthMapUrl', 'Depth map', { advanced: true, help: 'Optional. A greyscale picture in the same shape as the product image, from any depth tool. Without one, the shape is guessed from the outline.' }),
        f.bool('nearIsDark', 'In the depth map, dark is near', { advanced: true }),
      ],
      outputs: [
        { path: 'files.glb.url', type: 'string' }, { path: 'files.glb.file', type: 'string', description: 'For later steps' }, { path: 'files.usdz.url', type: 'string' }, { path: 'files.kit.url', type: 'string' },
        { path: 'triangles', type: 'number' }, { path: 'size', type: 'object' }, { path: 'depthSource', type: 'string' }, { path: 'note', type: 'string' }, { path: 'warning', type: 'string', description: 'Set when the outline may be wrong' },
      ],
      defaults: () => ({ imageUrl: '{{triggerNode_1.output.imageUrl}}', name: '', widthCm: 20, finish: 'satin', edgeColour: '', background: 'auto', roundness: 0.5, detail: 'standard', textureSize: '1024', depthMapUrl: '', nearIsDark: false }),
    },
    validate: (node) => required(node, 'imageUrl'),
    async run(ctx) {
      const save = ctx.services.saveFile;
      if (!save) throw new EngineError('PROVIDER', 'Local file storage is not configured');
      const imageUrl = str(val(ctx, 'imageUrl')).trim();
      if (!imageUrl) throw new EngineError('BAD_PAYLOAD', 'There is no product image. Give this step an image, or start from a web page that names one.');
      const finish = pick(ctx, 'finish', Object.keys(FINISHES) as Finish[], 'satin');
      const budget = BUDGETS[pick(ctx, 'detail', ['light', 'standard', 'high'], 'standard')];
      const background = pick(ctx, 'background', ['auto', 'keep'], 'auto');
      const textureSize = Number(pick(ctx, 'textureSize', ['512', '1024', '2048'], '1024'));
      const width = between(ctx, 'widthCm', 20, 0.5, 1000), roundness = between(ctx, 'roundness', 0.5, 0, 1);
      const edgeText = str(val(ctx, 'edgeColour')).trim(), edge = edgeText ? parseColour(edgeText) : undefined;
      if (edgeText && !edge) throw new EngineError('BAD_PAYLOAD', `“${edgeText.slice(0, 40)}” is not a colour Jasmine can read. Use a form like #0b5d63.`);
      const depthUrl = str(val(ctx, 'depthMapUrl')).trim();

      const [picture, depth] = await Promise.all([loadFile(imageUrl, ctx), depthUrl ? loadFile(depthUrl, ctx) : undefined]);
      const image = await decodeImage(picture.bytes, Math.max(1024, textureSize));
      const depthMap = depth && await decodeImage(depth.bytes, 1024);
      ctx.signal.throwIfAborted();
      const cut = cutOut(image, background);
      const relief = buildRelief(cut, { budget, widthMetres: width / 100, roundness, depthMap, nearIsDark: bool(val(ctx, 'nearIsDark')) });
      ctx.signal.throwIfAborted();
      const texture = await bakeTexture(image, cut, textureSize);

      const title = str(val(ctx, 'name')).trim().slice(0, 120) || 'Product', name = safeName(title);
      const parts = { name, relief, texture: texture.jpeg, edge: edge ?? texture.average, finish };
      const gltf = writeGltf(parts);
      const kit = storeZip([
        { name: `${name}.gltf`, bytes: Buffer.from(gltf.json) }, { name: `${name}.bin`, bytes: gltf.bin }, { name: `${name}.jpg`, bytes: texture.jpeg },
        { name: `${name}.mtlx`, bytes: Buffer.from(writeMaterialX(parts)) }, { name: 'depth.png', bytes: await pngOf(relief.heights) }, { name: 'README.txt', bytes: Buffer.from(README) },
      ]);
      const store = (bytes: Uint8Array, fileName: string, mime: string) => {
        const saved = save(bytes, fileName, mime);
        return { url: saved.url, file: `file:${saved.key}`, name: fileName, bytes: bytes.byteLength };
      };
      const cm = (metres: number) => Math.round(metres * 1000) / 10;
      return {
        output: {
          kind: 'ar-asset', name: title,
          files: {
            glb: store(writeGlb(parts), `${name}.glb`, 'model/gltf-binary'),
            usdz: store(writeUsdz(parts), `${name}.usdz`, 'model/vnd.usdz+zip'),
            kit: store(kit, `${name}-kit.zip`, 'application/zip'),
          },
          size: { widthCm: cm(relief.size[0]), heightCm: cm(relief.size[1]), depthCm: cm(relief.size[2]) },
          triangles: relief.triangles, texturePx: texture.size, cutOut: cut.method, depthSource: relief.depthSource,
          note: relief.depthSource === 'depth map' ? 'The front follows your depth map. The back is flat.' : 'The shape is guessed from the outline, not measured, and the back is flat.',
          warning: cut.uncertain ? 'Part of the product’s edge is close to the background colour, so the outline may be wrong. Check the preview. A PNG with a transparent background avoids this.' : null,
        },
      };
    },
  },
  {
    type: 'arCheckNode',
    kind: 'action',
    spec: {
      label: 'Platform Check', category: 'data', icon: 'checkCircle',
      description: 'Measure a GLB file against the limits TikTok and Snapchat publish. It does not submit anything.',
      fields: [
        f.text('glbUrl', 'GLB file', { required: true }),
        f.select('platform', 'Check for', [['both', 'TikTok and Snapchat'], ['tiktok', 'TikTok'], ['snapchat', 'Snapchat']]),
      ],
      outputs: [{ path: 'passed', type: 'boolean', description: 'No published limit is broken' }, { path: 'platforms', type: 'array' }, { path: 'facts', type: 'object' }, { path: 'notChecked', type: 'string[]' }],
      defaults: () => ({ glbUrl: '', platform: 'both' }),
    },
    validate: (node) => required(node, 'glbUrl'),
    async run(ctx) {
      const platform = pick(ctx, 'platform', ['both', 'tiktok', 'snapchat'], 'both');
      const facts = inspectGlb((await loadFile(str(val(ctx, 'glbUrl')), ctx)).bytes);
      const ids: PlatformId[] = platform === 'both' ? ['tiktok', 'snapchat'] : [platform];
      return { output: { kind: 'ar-check', ...checkPlatforms(facts, ids), facts } };
    },
  },
];
