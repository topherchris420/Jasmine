import { createCanvas, Path2D } from '@napi-rs/canvas';

const eight = new Path2D([
  'M 19 0 C 30 0 37 6 37 16 C 37 22 34 26 29 29 C 36 32 40 37 40 44 C 40 55 32 62 19 62 C 7 62 0 56 0 45 C 0 37 4 32 11 29 C 5 26 2 22 2 16 C 2 6 9 0 19 0 Z',
  'M 19 8 C 14 8 11 11 11 16 C 11 21 14 25 19 25 C 25 25 28 21 28 16 C 28 11 25 8 19 8 Z',
  'M 19 33 C 13 33 9 37 9 44 C 9 50 13 54 19 54 C 26 54 31 50 31 44 C 31 37 26 33 19 33 Z',
].join(' '));
const seven = new Path2D('M 1 1 H 39 V 8 L 16 61 H 6 L 29 9 H 1 Z');

// Draw the known target directly; font fallback on a fresh runner can change
// the input image and make the same offline OCR test assert a different result.
export function ocrFixture() {
  const width = 600;
  const height = 120;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'black';
  for (const [i, digit] of [eight, seven, eight, seven].entries()) {
    ctx.save();
    ctx.translate(200 + i * 50, 28);
    ctx.fill(digit, 'evenodd');
    ctx.restore();
  }
  return { png: canvas.toBuffer('image/png'), width, height };
}
