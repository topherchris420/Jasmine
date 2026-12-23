import { describe, expect, it } from 'vitest';
import { readBrand } from '../src/ar/brand.ts';
import { parseColour, toHex } from '../src/ar/colour.ts';
import { EngineError } from '../src/errors.ts';
import { fakeFetch } from './helpers.ts';

const PAGE = `<!doctype html><html><head>
<title>Lamps for late nights | Acme Lighting</title>
<meta property="og:site_name" content="Acme Lighting">
<meta name="description" content="Desk lamps &amp; bulbs.">
<meta name="theme-color" content="#ffffff">
<meta property="og:image" content="/share.jpg">
<link rel="stylesheet" href="/css/main.css"><link rel='stylesheet' href="https://cdn.example/broken.css">
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;700&display=swap" rel="stylesheet">
<link rel="apple-touch-icon" href="/touch.png">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"Organization","name":"Acme Lighting","logo":{"@type":"ImageObject","url":"/logo.svg"}},
 {"@type":["Product"],"name":"Dome lamp","url":"/p/dome","image":["/img/dome.jpg"],"offers":{"price":"49.00","priceCurrency":"EUR"}}]}</script>
<script type="application/ld+json">{ not json }</script>
</head><body><header><img class="site-logo" src="/header-logo.png"></header><main><p>${'Lamps for people who read late. '.repeat(12)}</p></main></body></html>`;
const CSS = `/* #123456 */ @font-face{font-family:Inter;src:url("/i.woff2#ff00ff")} :root{--brand-primary:oklch(0.63 0.26 29);--ink:#222}
body{color:var(--ink);background:#fff;font-family:"Inter",sans-serif} a{color:#222} p{color:#222;border-color:#222} b{color:#0a7}
.btn{background:var(--brand-primary)} .x{background:rgba(255,0,255,.05)} h1{font-family:"Space Grotesk",Inter,serif} i{font-family:"Font Awesome 6"}`;

const site = (pages: Record<string, string | number>) => fakeFetch((url) => {
  const hit = pages[url];
  if (typeof hit === 'number') return new Response('nope', { status: hit });
  return hit === undefined ? new Response('missing', { status: 404 }) : new Response(hit, { headers: { 'content-type': url.endsWith('.css') ? 'text/css' : 'text/html' } });
});
const read = (pages: Record<string, string | number>, url = 'https://acme.example/') => readBrand(url, { fetch: site(pages), signal: AbortSignal.timeout(5000) });

describe('colours', () => {
  it.each([
    ['#0a7', '#00aa77'], ['#FF8800', '#ff8800'], ['#ff8800ff', '#ff8800'], ['rgb(255, 136, 0)', '#ff8800'], ['rgb(100% 0% 0% / 1)', '#ff0000'],
    ['hsl(120, 100%, 25%)', '#008000'], ['hsl(222.2 47.4% 11.2%)', '#0f172a'], ['oklch(0.628 0.2577 29.23)', '#ff0000'], ['oklch(62.8% 0.2577 29.23deg)', '#ff0000'], ['white', '#ffffff'],
  ])('reads %s', (text, hex) => expect(toHex(parseColour(text)!)).toBe(hex));
  it.each(['', 'var(--x)', '#12', 'rgb(1,2)', 'rgba(0,0,0,.1)', '#ff000010', 'currentColor'])('does not read %j as a brand colour', (text) => expect(parseColour(text)).toBeUndefined());
});

describe('reading a brand from its website', () => {
  it('names the brand, its colours, fonts, logo and products, with where each was found', async () => {
    const kit = await read({ 'https://acme.example/': PAGE, 'https://acme.example/css/main.css': CSS });
    expect(kit).toMatchObject({ url: 'https://acme.example/', name: 'Acme Lighting', description: 'Desk lamps & bulbs.', logo: { url: 'https://acme.example/logo.svg', source: 'schema.org logo' } });
    // The named brand colour wins over greys used far more often and over a white theme colour.
    expect(kit.primaryColour).toBe(kit.colours[0]!.hex);
    expect(kit.colours[0]).toMatchObject({ neutral: false, source: 'main.css, --brand-primary' });
    expect(kit.colours.find((c) => c.hex === '#222222')).toMatchObject({ uses: 4, neutral: true });
    // Comments, font URLs and nearly transparent colours are not brand colours.
    expect(kit.colours.map((c) => c.hex)).not.toEqual(expect.arrayContaining(['#123456']));
    expect(kit.colours.map((c) => c.hex)).not.toContain('#ff00ff');
    expect(kit.fonts.map((f) => f.name).sort()).toEqual(['Inter', 'Space Grotesk']);
    expect(kit.products).toEqual([{ name: 'Dome lamp', image: 'https://acme.example/img/dome.jpg', url: 'https://acme.example/p/dome', price: '49.00 EUR', source: 'schema.org Product' }]);
    expect(kit.productImage).toEqual({ url: 'https://acme.example/img/dome.jpg', source: 'image of “Dome lamp”' });
  });

  it('returns the kit with a note when a stylesheet cannot be read', async () => {
    const kit = await read({ 'https://acme.example/': PAGE, 'https://acme.example/css/main.css': CSS, 'https://cdn.example/broken.css': 500 });
    expect(kit.notes).toEqual(['Could not read the stylesheet broken.css (500).']);
  });

  it('invents nothing: no product data means no products, and it says so', async () => {
    const kit = await read({ 'https://acme.example/': '<html><head><title>Bare</title></head><body><div id="root"></div></body></html>' });
    expect(kit).toMatchObject({ name: 'Bare', primaryColour: null, colours: [], fonts: [], logo: null, productImage: null, products: [] });
    expect(kit.notes.join(' ')).toMatch(/no product data/i);
    expect(kit.notes.join(' ')).toMatch(/scripts/i);
  });

  it('falls back to the share image and names it as such', async () => {
    const kit = await read({ 'https://acme.example/': '<title>A</title><meta content="//cdn.example/s.png?a=1&amp;b=2" property="og:image">' });
    expect(kit.productImage).toEqual({ url: 'https://cdn.example/s.png?a=1&b=2', source: 'share image (og:image)' });
  });

  it('reads Tailwind-style channel variables and circular variables without hanging', async () => {
    const kit = await read({ 'https://acme.example/': '<style>:root{--primary:12 90% 50%;--a:var(--b);--b:var(--a)}.b{background:hsl(var(--primary))}.c{color:var(--a)}.d{color:var(--none,#00f)}</style>' });
    expect(kit.primaryColour).toBe('#f23b0d');
    expect(kit.colours.map((c) => c.hex)).toContain('#0000ff');
  });

  it('is not misled by widgets, design-system names, dark greys or a rare error red', async () => {
    const greys = 'a{color:#101828}'.repeat(110);
    const kit = await read({ 'https://acme.example/': `<style>:root{--chat-messenger-primary-color:#0b57d0;--color-text-primary:#0b57d0}${greys}.error{color:#9c0f0f}i{font-family:slick}b{font-family:yotpo-widget-font}</style>` });
    expect(kit.primaryColour).toBe('#101828');
    expect(kit.colours.map((c) => c.hex)).toEqual(['#9c0f0f', '#101828']);
    expect(kit.fonts).toEqual([]);
  });

  it('fails clearly on an error page', async () => {
    await expect(read({})).rejects.toMatchObject({ code: 'UPSTREAM_HTTP' } satisfies Partial<EngineError>);
    await expect(read({}, 'ftp://acme.example')).rejects.toMatchObject({ code: 'BAD_PAYLOAD' });
  });
});
