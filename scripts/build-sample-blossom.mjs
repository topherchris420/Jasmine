/** Draws the flat blossom on the front page and turns it into the 3D one, with the same steps as the AR Asset node.
 *  Run after changing either: node scripts/build-sample-blossom.mjs */
import { writeFileSync } from 'node:fs';
import { createCanvas, Path2D } from '@napi-rs/canvas';
import { writeGlb } from '../src/ar/gltf.ts';
import { bakeTexture, cutOut, decodeImage } from '../src/ar/image.ts';
import { buildRelief } from '../src/ar/relief.ts';
import { writeUsdz } from '../src/ar/usdz.ts';
import { PETAL } from '../public/js/blossom.js';

const SIZE = 1024;
const out = new URL('../public/sample/', import.meta.url);

/** The five petals of the mark. `paint` draws one petal pointing up, in the mark's own 100-unit square. */
function flower(paint, heart) {
  const canvas = createCanvas(SIZE, SIZE), c = canvas.getContext('2d');
  c.scale(SIZE / 100, SIZE / 100);
  // A little larger than the mark, so the petals fill the picture.
  c.translate(50, 52); c.scale(1.12, 1.12); c.translate(-50, -50);
  for (const angle of [0, 72, 144, 216, 288]) {
    c.save();
    c.translate(50, 50); c.rotate((angle * Math.PI) / 180); c.translate(-50, -50);
    paint(c, new Path2D(PETAL));
    c.restore();
  }
  heart(c);
  return canvas;
}

const picture = flower((c, petal) => {
  c.save();
  c.clip(petal);
  const body = c.createLinearGradient(50, 50, 50, 8);
  body.addColorStop(0, '#e4ecd4'); body.addColorStop(0.2, '#fbfcf8'); body.addColorStop(0.7, '#ffffff'); body.addColorStop(1, '#fdf1f4');
  c.fillStyle = body;
  c.fillRect(0, 0, 100, 100);
  // One side of each petal turns away from the light, which is what makes it read as a pinwheel.
  const fold = c.createLinearGradient(39, 30, 60, 30);
  fold.addColorStop(0, 'rgba(96,128,116,.34)'); fold.addColorStop(0.42, 'rgba(96,128,116,.05)'); fold.addColorStop(1, 'rgba(96,128,116,0)');
  c.fillStyle = fold;
  c.fillRect(0, 0, 100, 100);
  c.lineCap = 'round';
  for (const [bend, alpha, width] of [[0, 0.3, 0.5], [-3.4, 0.14, 0.35], [3.6, 0.14, 0.35]]) {
    c.strokeStyle = `rgba(112,140,112,${alpha})`; c.lineWidth = width;
    c.beginPath(); c.moveTo(50, 46); c.quadraticCurveTo(49 + bend, 30, 50.5 + bend * 0.5, 15); c.stroke();
  }
  c.restore();
}, (c) => {
  const heart = c.createRadialGradient(49, 49, 0.4, 50, 50, 5.4);
  heart.addColorStop(0, '#f7e08a'); heart.addColorStop(0.7, '#d9b34a'); heart.addColorStop(1, '#a9862f');
  c.fillStyle = heart;
  c.beginPath(); c.arc(50, 50, 5, 0, Math.PI * 2); c.fill();
});

/** Lighter is nearer: petals rise to their tips on one side and dip on the other, like the blades of a pinwheel. */
const depth = flower((c, petal) => {
  c.save();
  // Painted a little past the outline, so the edge never picks up the empty background as a drop.
  const wide = new Path2D(); wide.addPath(petal, { a: 1.3, b: 0, c: 0, d: 1.08, e: -15, f: -2.6 });
  c.clip(wide);
  const across = c.createLinearGradient(39, 40, 61, 26);
  across.addColorStop(0, '#484848'); across.addColorStop(0.5, '#a8a8a8'); across.addColorStop(1, '#e0e0e0');
  c.fillStyle = across;
  c.fillRect(0, 0, 100, 100);
  const root = c.createRadialGradient(50, 50, 3, 50, 50, 20);
  root.addColorStop(0, 'rgba(20,20,20,.75)'); root.addColorStop(1, 'rgba(20,20,20,0)');
  c.fillStyle = root;
  c.fillRect(0, 0, 100, 100);
  c.restore();
}, (c) => {
  const dome = c.createRadialGradient(50, 50, 0, 50, 50, 5.6);
  dome.addColorStop(0, '#ffffff'); dome.addColorStop(1, '#6a6a6a');
  c.fillStyle = dome;
  c.beginPath(); c.arc(50, 50, 5.4, 0, Math.PI * 2); c.fill();
});

const png = new Uint8Array(await picture.encode('png'));
const image = await decodeImage(png, SIZE);
const cut = cutOut(image, 'auto');
const relief = buildRelief(cut, { budget: 24_000, widthMetres: 0.12, roundness: 0.26, depthMap: await decodeImage(new Uint8Array(await depth.encode('png')), SIZE), nearIsDark: false });
const texture = await bakeTexture(image, cut, 1024);
const parts = { name: 'jasmine-blossom', relief, texture: texture.jpeg, edge: [246, 248, 252], finish: 'satin' };
const files = { 'blossom.webp': new Uint8Array(await picture.encode('webp', 88)), 'blossom.glb': writeGlb(parts), 'blossom.usdz': writeUsdz(parts) };
for (const [name, bytes] of Object.entries(files)) { writeFileSync(new URL(name, out), bytes); console.log(name, `${Math.round(bytes.byteLength / 1024)} KB`); }
console.log(`${relief.triangles} triangles, ${relief.size.map((m) => (m * 100).toFixed(1)).join(' × ')} cm`);
