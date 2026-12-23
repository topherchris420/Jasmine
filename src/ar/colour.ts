/** Red, green and blue, 0–255. */
export type Rgb = [number, number, number];

const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));

/** `50%` of `full`, or the plain number. */
function amount(text: string, full: number): number {
  return text.endsWith('%') ? (parseFloat(text) / 100) * full : parseFloat(text);
}

/**
 * Reads a CSS colour: hex, rgb(), hsl(), oklch(), white or black. Colours that are mostly transparent are tints and
 * shadows rather than brand colours, so they are not read.
 */
export function parseColour(text: string): Rgb | undefined {
  const t = text.trim().toLowerCase();
  if (t === 'white') return [255, 255, 255];
  if (t === 'black') return [0, 0, 0];
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(t)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const [r, g, b, a = 255] = full.match(/../g)!.map((p) => parseInt(p, 16));
    return a < 128 ? undefined : [r!, g!, b!];
  }
  const fn = /^(rgb|hsl|oklch)a?\(([^()]*)\)$/.exec(t);
  if (!fn) return undefined;
  const [x, y, z, a = '1'] = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  if (!x || !y || !z || amount(a, 1) < 0.5) return undefined;
  let rgb: number[];
  if (fn[1] === 'rgb') rgb = [amount(x, 255), amount(y, 255), amount(z, 255)];
  else if (fn[1] === 'hsl') rgb = fromHsl(parseFloat(x), amount(y, 1) / (y.endsWith('%') ? 1 : 100), amount(z, 1) / (z.endsWith('%') ? 1 : 100));
  else rgb = fromOklch(amount(x, 1), amount(y, 0.4), parseFloat(z));
  return rgb.every(Number.isFinite) ? [byte(rgb[0]!), byte(rgb[1]!), byte(rgb[2]!)] : undefined;
}

function fromHsl(h: number, s: number, l: number): number[] {
  const f = (n: number) => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

function fromOklch(L: number, C: number, H: number): number[] {
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
}

export const toHex = (c: Rgb): string => `#${c.map((v) => byte(v).toString(16).padStart(2, '0')).join('')}`;

/** One sRGB channel (0–255) as linear light (0–1), which is how 3D files store colours. */
export const toLinear = (v: number): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);

/** CIE Lab, where equal distances look about equally different. */
export function toLab(c: Rgb): [number, number, number] {
  const r = toLinear(c[0]), g = toLinear(c[1]), b = toLinear(c[2]);
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
