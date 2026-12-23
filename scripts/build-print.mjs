/** Paints the brushed edges and the uneven wash of the blueprint surfaces: node scripts/build-print.mjs
 *  Cyanotype emulsion is brushed on by hand, so the blue ends in dry strokes. The edges are masks (opaque is blue). */
import { writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { seeded } from '../public/js/vine.js';

const out = new URL('../public/print/', import.meta.url);
const ease = (t) => t * t * (3 - 2 * t);
const step = (a, b, v) => ease(Math.min(1, Math.max(0, (v - a) / (b - a))));

/** Smooth noise that repeats after `cols` × `rows` cells. */
function noise(random, cols, rows) {
  const grid = Float32Array.from({ length: cols * rows }, random);
  return (u, v) => {
    const x = u * cols, y = v * rows, x0 = Math.floor(x), y0 = Math.floor(y), fx = ease(x - x0), fy = ease(y - y0);
    const at = (i, j) => grid[(((j % rows) + rows) % rows) * cols + (((i % cols) + cols) % cols)];
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
}

function paint(width, height, pixel) {
  const canvas = createCanvas(width, height), c = canvas.getContext('2d'), image = c.createImageData(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data.set(pixel(x / width, y / height), (y * width + x) * 4);
  c.putImageData(image, 0, 0);
  return canvas;
}

/** A strip that is solid at v=0 and breaks into strokes running along it towards v=1. */
function edge(seed) {
  const random = seeded(seed);
  const reach = noise(random, 5, 1), wobble = noise(random, 23, 1), bristle = noise(random, 9, 74), grain = noise(random, 60, 150), lift = noise(random, 3, 16);
  return (u, v) => {
    const end = 0.42 + reach(u, 0) * 0.42 + (wobble(u, 0) - 0.5) * 0.12;
    const dry = step(end - 0.4, end + 0.16, v);
    const stroke = bristle(u, v) * 0.62 + grain(u, v) * 0.2 + lift(u, v) * 0.34;
    const alpha = 1 - step(-0.07, 0.07, dry * 1.18 - stroke);
    return [0, 0, 0, Math.round(255 * (v < 0.02 ? 1 : v > 0.985 ? 0 : alpha))];
  };
}

const sizes = {};
async function save(name, canvas, quality) {
  const bytes = await canvas.encode('webp', quality);
  writeFileSync(new URL(name, out), bytes);
  sizes[name] = Math.round(bytes.byteLength / 1024);
}

const below = edge(11), above = edge(29), beside = edge(5);
await save('edge-bottom.webp', paint(1800, 170, below), 60);
await save('edge-top.webp', paint(1800, 170, (u, v) => above(u, 1 - v)), 60);
await save('edge-right.webp', paint(90, 1400, (u, v) => beside(v, u)), 60);

const random = seeded(3);
const pools = noise(random, 3, 3), clouds = noise(random, 7, 9), strokes = noise(random, 4, 90), fibre = noise(random, 300, 300);
// Mid grey changes nothing under soft-light; lighter and darker areas pool like emulsion.
await save('wash.webp', paint(1200, 1200, (u, v) => {
  const n = 128 + (pools(u, v) - 0.5) * 30 + (clouds(u, v) - 0.5) * 30 + (strokes(u, v) - 0.5) * 24 + (fibre(u, v) - 0.5) * 18;
  return [n, n, n, 255];
}), 42);
console.log(sizes);
