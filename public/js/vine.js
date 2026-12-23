/* A jasmine vine laid on blueprint paper: paired feathered leaves, long buds and five-petal stars, drawn the way a
   photogram records a plant (white where it blocked the light, thinner where it let some through). Decorative only. */
import { PETAL } from './blossom.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
};
/** The same plant every time: a small seeded generator instead of Math.random. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const round = (n) => Math.round(n * 10) / 10;
const place = (x, y, angle, scale, delay, cls) => el('g', { transform: `translate(${round(x)} ${round(y)}) rotate(${round(angle)}) scale(${Math.round(scale * 1000) / 1000})` }, el('g', { class: cls, style: `--t:${delay.toFixed(3)}` }));

/** One leaflet pointing up from 0,0. */
const leaflet = (length, width, bend) => {
  const tip = `${round(bend)} ${round(-length)}`;
  return [
    el('path', { class: 'v-leaf', d: `M0 0C${round(-width)} ${round(-length * 0.22)} ${round(-width * 0.82 + bend * 0.4)} ${round(-length * 0.66)} ${tip}C${round(width * 0.95 + bend * 0.5)} ${round(-length * 0.6)} ${round(width)} ${round(-length * 0.2)} 0 0Z` }),
    el('path', { class: 'v-rib', d: `M0 -1Q${round(bend * 0.1)} ${round(-length * 0.5)} ${round(bend * 0.92)} ${round(-length * 0.9)}` }),
  ];
};

/** A feathered leaf: pairs of leaflets along a curved midrib, ending in one long one. */
function leaf(random, pairs = 3) {
  const g = el('g');
  const curve = (random() - 0.5) * 22;
  const at = (t) => [curve * t * t, -64 * t];
  const [ex, ey] = at(1);
  g.append(el('path', { class: 'v-stalk', d: `M0 0Q0 ${-32} ${round(ex)} ${round(ey)}` }));
  for (let i = 0; i < pairs; i++) {
    const t = 0.34 + (i / pairs) * 0.62;
    const [x, y] = at(t);
    for (const side of [-1, 1]) {
      const length = 30 + random() * 7 - Math.abs(i - 1) * 2;
      g.append(el('g', { transform: `translate(${round(x)} ${round(y)}) rotate(${round(side * (58 - i * 7 + random() * 8))})` }, ...leaflet(length, 7.4, side * -3)));
    }
  }
  g.append(el('g', { transform: `translate(${round(ex)} ${round(ey)}) rotate(${round(curve * 0.7)})` }, ...leaflet(52, 9, curve * 0.16)));
  return g;
}

/** A flower seen from the front, 0,0 at its centre. It folds into a bud when closed. */
function flower(random) {
  const spin = random() * 72;
  return el('g', { class: 'v-flower' },
    ...[0, 72, 144, 216, 288].map((a) => el('g', { transform: `rotate(${round(a + spin)}) translate(-50 -50)` },
      el('path', { class: 'v-petal', d: PETAL }), el('path', { class: 'v-vein', d: 'M50 46Q48.6 30 50.4 15' }))),
    el('circle', { class: 'v-eye', r: 3.4 }));
}

/** A closed bud on its long tube, pointing up from 0,0. */
const bud = (length = 46) => el('g', { class: 'v-bud' },
  el('path', { class: 'v-tube', d: `M-1.1 0L-1.9 ${-length * 0.62}L1.9 ${-length * 0.62}L1.1 0Z` }),
  el('path', { class: 'v-petal', d: `M0 ${-length * 0.58}C-5.6 ${-length * 0.72} -4.6 ${-length * 0.93} 0 ${-length * 1.16}C4.6 ${-length * 0.93} 5.6 ${-length * 0.72} 0 ${-length * 0.58}Z` }));

/** A spray: stalks fanning from one point, some ending in open flowers and some in buds. */
function spray(random, { open = 3, buds = 4, spread = 120, size = 1 }) {
  const g = el('g');
  const total = open + buds;
  const order = Array.from({ length: total }, (_, i) => i).sort(() => random() - 0.5);
  const parts = order.map((kind, i) => {
    const angle = (total === 1 ? 0 : (i / (total - 1) - 0.5) * spread) + (random() - 0.5) * 14;
    return { isOpen: kind < open, angle, reach: (kind < open ? 34 : 22) + random() * 30 };
  });
  for (const p of parts.filter((x) => !x.isOpen)) {
    g.append(el('g', { transform: `rotate(${round(p.angle)})` }, el('path', { class: 'v-stalk', d: `M0 0Q${round((random() - 0.5) * 10)} ${round(-p.reach / 2)} 0 ${round(-p.reach)}` }), el('g', { transform: `translate(0 ${round(-p.reach)}) rotate(${round((random() - 0.5) * 30)})` }, bud(38 + random() * 14))));
  }
  for (const p of parts.filter((x) => x.isOpen)) {
    const r = (p.angle * Math.PI) / 180;
    const reach = p.reach * 1.5;
    const x = Math.sin(r) * reach, y = -Math.cos(r) * reach;
    g.append(el('path', { class: 'v-stalk', d: `M0 0Q${round(x * 0.3)} ${round(y * 0.7)} ${round(x)} ${round(y)}` }), el('g', { transform: `translate(${round(x)} ${round(y)}) scale(${(0.74 * size + random() * 0.2).toFixed(2)})` }, flower(random)));
  }
  return g;
}

/**
 * Grows plants into `svg`. Each stem is a path with leaves at even steps and sprays where you ask:
 * { d, width, from, to, step, leaf, sprays: [{ at, side, open, buds, scale }], leaves: [{ y, side }] }. With `front`, the sprays go into that
 * drawing instead, so something can lie between the leaves and the flowers.
 */
export function grow(svg, stems, { seed = 7, front = svg } = {}) {
  if (typeof SVGPathElement === 'undefined' || !SVGPathElement.prototype.getPointAtLength) return;
  const random = seeded(seed);
  const under = el('g'), over = el('g');
  svg.append(under);
  front.append(over);
  for (const stem of stems) {
    const { d, width = 3.2, from = 0.04, to = 0.97, step = 92, leaf: size = 1, sprays = [], leaves = null, delay = 0, span = 1 } = stem;
    const path = el('path', { class: 'v-stem', d, 'stroke-width': width, pathLength: 1, style: `--t:${delay};--span:${span}` });
    under.append(path);
    const ruler = el('path', { d });
    const total = ruler.getTotalLength();
    const at = (t) => {
      const p = ruler.getPointAtLength(total * t), q = ruler.getPointAtLength(Math.min(total, total * t + 1.5)), o = ruler.getPointAtLength(Math.max(0, total * t - 1.5));
      return { x: p.x, y: p.y, angle: (Math.atan2(q.y - o.y, q.x - o.x) * 180) / Math.PI + 90 };
    };
    // Leaves at chosen heights, for a stem that runs beside words and must keep off them.
    for (const { y, side } of leaves ?? []) {
      let low = 0, high = 1;
      for (let i = 0; i < 14; i++) { const mid = (low + high) / 2; if (ruler.getPointAtLength(total * mid).y < y) low = mid; else high = mid; }
      const p = at(low);
      const holder = place(p.x, p.y, side * (76 + random() * 16), size * (0.9 + random() * 0.2), delay + low * span, 'v-grow');
      holder.firstChild.append(leaf(random, 2));
      under.append(holder);
    }
    const count = leaves ? -1 : Math.floor((total * (to - from)) / step);
    for (let i = 0; i <= count; i++) {
      const t = from + ((to - from) * i) / Math.max(1, count);
      const p = at(t);
      const scale = size * (1.05 - t * 0.38) * (0.86 + random() * 0.3);
      for (const side of [-1, 1]) {
        if (random() < 0.1) continue;
        const holder = place(p.x, p.y, p.angle + side * (52 + random() * 24), scale, delay + t * span, 'v-grow');
        holder.firstChild.append(leaf(random, random() < 0.3 ? 2 : 3));
        under.append(holder);
      }
    }
    for (const s of sprays) {
      const p = at(s.at);
      const holder = place(p.x, p.y, p.angle + (s.side ?? 1) * (s.lean ?? 44), s.scale ?? 1, delay + s.at * span + 0.12, 'v-grow v-spray');
      holder.firstChild.append(spray(random, s));
      over.append(holder);
    }
  }
}

const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Draws a plant to the size its drawing has now, and again when that changes enough to matter. It grows once, when it
 *  first comes into view (or straight away with `now`). `stems(width, height)` returns what `grow` takes. */
export function plant(svg, stems, { now = false, ...options } = {}) {
  let drawn = '';
  const draw = (first) => {
    const { width, height } = svg.getBoundingClientRect();
    if (!width || !height) return;
    const key = `${Math.round(width / 40)}x${Math.round(height / 60)}`;
    if (key === drawn) return;
    drawn = key;
    for (const target of [svg, options.front].filter(Boolean)) {
      target.replaceChildren();
      target.setAttribute('viewBox', `0 0 ${Math.round(width)} ${Math.round(height)}`);
      if (first && !calm()) target.classList.add('growing');
      else target.classList.remove('growing');
    }
    grow(svg, stems(width, height), options);
  };
  if (typeof ResizeObserver === 'undefined') return;
  if (now || typeof IntersectionObserver === 'undefined') requestAnimationFrame(() => draw(true));
  else {
    const seen = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { seen.disconnect(); draw(true); } }, { rootMargin: '0px 0px -8% 0px' });
    seen.observe(svg);
  }
  new ResizeObserver(() => { if (drawn) draw(false); }).observe(svg);
}

/** An empty drawing for `plant` or `trainVine`. */
export const vineCanvas = (className = '') => el('svg', { class: `vine ${className}`.trim(), 'aria-hidden': 'true', focusable: 'false' });

/** Grows a stem through a list whose items each hold a blossom: a twig to every blossom, and leaves on the empty side.
 *  Style the list with `.on-vine`. */
export function trainVine(list, svg, { seed = 12, now = false } = {}) {
  plant(svg, (w, h) => {
    const box = svg.getBoundingClientRect();
    const points = [...list.querySelectorAll('.blossom')].map((b) => { const r = b.getBoundingClientRect(); return [r.left + r.width / 2 - box.left, r.top + r.height / 2 - box.top]; });
    const wide = w > 460; // the same width at which the list lines up on one side
    const middle = wide ? w / 2 : 14;
    const sway = wide ? 26 : 8;
    const main = `M${middle} -20C${middle + sway} ${h * 0.16} ${middle - sway} ${h * 0.32} ${middle} ${h * 0.5}C${middle + sway} ${h * 0.68} ${middle - sway} ${h * 0.84} ${middle} ${h + 60}`;
    return [
      { d: main, width: 3.4, leaf: 0.78, leaves: wide ? points.map(([x, y]) => ({ y: y + 26, side: x < middle ? 1 : -1 })) : [] },
      ...points.map(([x, y], i) => ({ d: `M${middle} ${y + 56}Q${middle + (x - middle) * 0.6} ${y + 50} ${x} ${y}`, width: 1.9, leaves: [], delay: 0.1 + i * 0.12, span: 0.3 })),
    ];
  }, { seed, now });
}
