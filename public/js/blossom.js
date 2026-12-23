/* Jasmine's mark: five pinwheel petals. It is a bud while Jasmine works and opens when she has an answer she can show
   you the source of. The same drawing is on the page visitors see while a runtime is away (hosting/notice.mjs). */

export const PETAL = 'M50 50C41 43 37 23 50 8C60 20 62 40 50 50Z';
const NS = 'http://www.w3.org/2000/svg';

function svg(tag, attrs, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  el.append(...children);
  return el;
}

/** `state` is open, half, bud, or working (a bud that breathes). Decorative: say the state in words next to it. */
export function blossom({ size = 24, state = 'open', className = '' } = {}) {
  return svg('svg', { viewBox: '0 0 100 100', width: size, height: size, class: `blossom ${className}`.trim(), 'data-state': state, 'aria-hidden': 'true', focusable: 'false' },
    ...[0, 72, 144, 216, 288].map((angle) => svg('g', { transform: `rotate(${angle} 50 50)` }, svg('path', { class: 'petal', d: PETAL }))),
    svg('circle', { class: 'heart', cx: 50, cy: 50, r: 4.5 }));
}

/** Opens the first `count` petals of a bud, so it can follow something that arrives bit by bit. */
export function openPetals(mark, count) {
  [...mark.querySelectorAll('g')].forEach((g, i) => { if (i < count) g.classList.add('out'); else g.classList.remove('out'); });
}
