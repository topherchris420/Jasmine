import { EngineError } from '../errors.ts';
import { scrapePage } from '../integrations/web.ts';
import { decodeEntities } from '../integrations/xml.ts';
import { parseColour, toHex, toLab, type Rgb } from './colour.ts';

export interface Found {
  url: string;
  source: string;
}

export interface BrandKit {
  url: string;
  name: string;
  description: string;
  primaryColour: string | null;
  colours: { hex: string; uses: number; neutral: boolean; source: string }[];
  fonts: { name: string; uses: number; source: string }[];
  logo: Found | null;
  productImage: Found | null;
  products: { name: string; image: string | null; url: string | null; price: string | null; source: string }[];
  /** What could not be read, in plain language. */
  notes: string[];
}

const MAX_SHEETS = 12;
const MAX_SHEET_BYTES = 1_500_000;
const MAX_PRODUCTS = 24;

/**
 * Reads a brand's identity from one page and its stylesheets. Page scripts are not run. Every value names the place it
 * came from, and anything the page does not state is left empty rather than guessed.
 */
export async function readBrand(url: string, o: { fetch: typeof fetch; signal: AbortSignal }): Promise<BrandKit> {
  const page = await scrapePage(url, { ...o, includeHtml: true, onlyMainContent: false });
  if (page.statusCode >= 400) throw new EngineError('UPSTREAM_HTTP', `${new URL(page.url).host} returned ${page.statusCode}`, { retryable: page.statusCode >= 500, details: { status: page.statusCode } });
  if (page.html === undefined) throw new EngineError('BAD_PAYLOAD', `${new URL(page.url).host} did not return a web page`);
  const html = page.html.replace(/<!--[\s\S]*?-->/g, '');
  const notes: string[] = [];
  const absolute = (href: string | undefined): string | undefined => {
    if (!href?.trim()) return undefined;
    try {
      const u = new URL(href.trim(), page.url);
      return /^https?:$/.test(u.protocol) ? u.href : undefined;
    } catch {
      return undefined;
    }
  };

  const metas = tags(html, 'meta');
  const meta = (name: string) => metas.find((m) => (m['property'] ?? m['name'])?.toLowerCase() === name && m['content']?.trim())?.['content']?.trim();
  const links = tags(html, 'link');
  const things = structuredData(html);
  const organisation = things.find((t) => typesOf(t).some((x) => /^(Organization|Corporation|LocalBusiness|Store|OnlineStore|Brand)$/.test(x)) && text(t['name']));

  const { sheets, googleFonts } = await stylesheets(html, links, absolute, o, notes);
  const { colours, primary } = readColours(sheets, meta('theme-color'));
  if (!colours.length) notes.push('No colours were found in this page’s styles.');

  const products = readProducts(things, meta, page.url, absolute);
  if (!products.length) notes.push('This page has no product data. Use a product page, or give the AR Asset step an image.');
  const visible = page.markdown.replace(/[#*|\-\s[\]()]+/g, ' ').trim();
  if (visible.length < 200) notes.push('This page shows little text until its scripts run, and Jasmine does not run them, so this kit may be incomplete.');

  const pictured = products.find((p) => p.image);
  const share = absolute(meta('og:image') ?? meta('og:image:url'));
  const card = absolute(meta('twitter:image'));
  return {
    url: page.url,
    name: meta('og:site_name') ?? text(organisation?.['name']) ?? meta('application-name') ?? nameFromTitle(page.title, page.url),
    description: page.description || meta('og:description') || '',
    primaryColour: primary,
    colours,
    fonts: readFonts(sheets, googleFonts),
    logo: readLogo(html, links, organisation, absolute),
    productImage: pictured ? { url: pictured.image!, source: `image of “${pictured.name}”` }
      : share ? { url: share, source: 'share image (og:image)' } : card ? { url: card, source: 'share image (twitter:image)' } : null,
    products,
    notes,
  };
}

/* ---------------- HTML ---------------- */

type Attrs = Record<string, string | undefined>;

function attributes(tag: string): Attrs {
  const out: Attrs = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1]!.toLowerCase()] ??= decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

const tags = (html: string, name: string): Attrs[] => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => attributes(m[0]));

function nameFromTitle(title: string, url: string): string {
  const parts = title.split(/\s+[|–—·:-]\s+/).map((p) => p.trim()).filter(Boolean);
  const host = new URL(url).hostname.replace(/^www\./, '');
  const label = host.split('.')[0]!.replace(/\W/g, '').toLowerCase();
  return parts.find((p) => p.replace(/\W/g, '').toLowerCase().includes(label)) ?? parts[0] ?? host;
}

function readLogo(html: string, links: Attrs[], organisation: Thing | undefined, absolute: (h: string | undefined) => string | undefined): Found | null {
  const stated = absolute(imageOf(organisation?.['logo']));
  if (stated) return { url: stated, source: 'schema.org logo' };
  for (const region of html.matchAll(/<(header|nav)\b[\s\S]*?<\/\1>/gi)) {
    for (const img of tags(region[0], 'img')) {
      const src = absolute(img['src']);
      if (src && /logo|brand/i.test(`${img['class']} ${img['id']} ${img['alt']} ${img['src']}`)) return { url: src, source: 'page header' };
    }
  }
  const rel = (re: RegExp) => absolute(links.find((l) => re.test(l['rel'] ?? '') && absolute(l['href']))?.['href']);
  const touch = rel(/\bapple-touch-icon\b/i);
  if (touch) return { url: touch, source: 'home screen icon' };
  const icon = rel(/(?:^|\s)icon\b/i);
  return icon ? { url: icon, source: 'browser tab icon' } : null;
}

/* ---------------- schema.org data ---------------- */

type Thing = Record<string, unknown>;

/** Every object in the page's JSON-LD, however deeply nested. */
function structuredData(html: string): Thing[] {
  const out: Thing[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (depth > 12 || out.length >= 2000 || !value || typeof value !== 'object') return;
    if (!Array.isArray(value)) out.push(value as Thing);
    for (const v of Object.values(value)) walk(v, depth + 1);
  };
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1]!.trim()), 0);
    } catch {
      /* invalid data blocks are common and carry nothing usable */
    }
  }
  return out;
}

const typesOf = (t: Thing): string[] => [t['@type']].flat().filter((x): x is string => typeof x === 'string').map((x) => x.replace(/^.*[/#]/, ''));
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? decodeEntities(v).replace(/\s+/g, ' ').trim().slice(0, 300) : typeof v === 'number' ? String(v) : undefined);

function imageOf(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(imageOf).find(Boolean);
  if (v && typeof v === 'object') return imageOf((v as Thing)['url'] ?? (v as Thing)['contentUrl']);
  return undefined;
}

function readProducts(things: Thing[], meta: (n: string) => string | undefined, pageUrl: string, absolute: (h: string | undefined) => string | undefined): BrandKit['products'] {
  const out = new Map<string, BrandKit['products'][number]>();
  for (const t of things) {
    const name = text(t['name']);
    if (!name || out.size >= MAX_PRODUCTS || !typesOf(t).some((x) => /^(Product|ProductGroup|IndividualProduct|ProductModel)$/.test(x))) continue;
    const offer = [t['offers']].flat().find((x): x is Thing => !!x && typeof x === 'object');
    const amount = text(offer?.['price']) ?? text(offer?.['lowPrice']);
    const product = {
      name, image: absolute(imageOf(t['image'])) ?? null, url: absolute(text(t['url']) ?? text(offer?.['url'])) ?? null,
      price: amount ? [amount, text(offer?.['priceCurrency'])].filter(Boolean).join(' ') : null, source: 'schema.org Product',
    };
    const known = out.get(name);
    if (!known || (!known.image && product.image)) out.set(name, product);
  }
  if (!out.size && /\bproduct\b/i.test(meta('og:type') ?? '') && meta('og:title')) {
    const amount = meta('product:price:amount') ?? meta('og:price:amount');
    out.set('og', {
      name: meta('og:title')!, image: absolute(meta('og:image')) ?? null, url: absolute(meta('og:url')) ?? pageUrl,
      price: amount ? [amount, meta('product:price:currency') ?? meta('og:price:currency')].filter(Boolean).join(' ') : null, source: 'share tags (og:type product)',
    });
  }
  return [...out.values()];
}

/* ---------------- styles ---------------- */

interface Sheet {
  label: string;
  css: string;
}

async function stylesheets(html: string, links: Attrs[], absolute: (h: string | undefined) => string | undefined, o: { fetch: typeof fetch; signal: AbortSignal }, notes: string[]): Promise<{ sheets: Sheet[]; googleFonts: string[] }> {
  const hrefs = [...new Set(links.filter((l) => /\bstylesheet\b/i.test(l['rel'] ?? '')).map((l) => absolute(l['href'])).filter((x): x is string => !!x))];
  const googleFonts: string[] = [];
  const wanted: string[] = [];
  for (const href of hrefs) {
    const u = new URL(href);
    if (u.hostname === 'fonts.googleapis.com') googleFonts.push(...u.searchParams.getAll('family').flatMap((f) => f.split('|')).map((f) => f.split(':')[0]!.trim()).filter(Boolean));
    else wanted.push(href);
  }
  if (wanted.length > MAX_SHEETS) notes.push(`Read the first ${MAX_SHEETS} of ${wanted.length} stylesheets.`);
  const linked = await Promise.all(wanted.slice(0, MAX_SHEETS).map(async (href): Promise<Sheet | undefined> => {
    const label = decodeURIComponentSafe(new URL(href).pathname.split('/').pop() || new URL(href).host);
    let why: string;
    try {
      const res = await o.fetch(href, { signal: o.signal, redirect: 'follow', headers: { accept: 'text/css,*/*;q=0.1' } });
      if (res.ok) return { label, css: clean(await readText(res, MAX_SHEET_BYTES)) };
      await res.body?.cancel();
      why = String(res.status);
    } catch (e) {
      if (o.signal.aborted) throw o.signal.reason;
      why = e instanceof EngineError ? e.message : 'no response';
    }
    notes.push(`Could not read the stylesheet ${label} (${why}).`);
    return undefined;
  }));
  const inline = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]!).join('\n');
  const attrs = [...html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => `{${decodeEntities(m[1] ?? m[2] ?? '')}}`).join('\n');
  return {
    sheets: [...linked.filter((s): s is Sheet => !!s), { label: 'page styles', css: clean(inline) }, { label: 'style attributes', css: clean(attrs) }].filter((s) => s.css.trim()),
    googleFonts,
  };
}

const decodeURIComponentSafe = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

async function readText(res: Response, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= max) break;
  }
  return Buffer.concat(chunks).subarray(0, max).toString('utf8');
}

/** Drops comments, addresses and font files, which hold `#` and `:` that are not colours or declarations. */
const clean = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi, 'none').replace(/@font-face\s*\{[^}]*\}/gi, '');

const declarations = (css: string) => css.matchAll(/(?:^|[{;\s])(-{0,2}[a-zA-Z][\w-]*)\s*:\s*([^;{}]+)/g);

/** The first definition of each custom property. Later ones are usually dark themes and page variants. */
function customProperties(sheets: Sheet[]): Map<string, { value: string; label: string }> {
  const vars = new Map<string, { value: string; label: string }>();
  for (const s of sheets) for (const [, name, value] of declarations(s.css)) if (name!.startsWith('--') && !vars.has(name!)) vars.set(name!, { value: value!.trim(), label: s.label });
  return vars;
}

function resolveVars(value: string, vars: Map<string, { value: string }>): string {
  let out = value;
  for (let i = 0; i < 8 && out.includes('var(') && out.length < 4000; i++) {
    out = out.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (_, name: string, fallback?: string) => vars.get(name)?.value ?? fallback?.trim() ?? '');
  }
  return out;
}

const COLOUR_RE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\([^()]*\)|\b(?:white|black)\b/gi;
const COLOUR_PROPERTY = /^(?:color|background|background-color|background-image|border|border-(?:top|right|bottom|left|color|block|inline)[\w-]*|outline|outline-color|fill|stroke|text-decoration-color|accent-color)$/i;
/**
 * Custom properties a site uses for its own brand colour: `--brand`, `--color-primary`, `--bs-primary-500`. Widgets add
 * `--chat-widget-primary-color` and design systems `--color-text-primary`, which say nothing about the brand.
 */
const NAMED = /^--(?:(?:color|colour|colors|clr|c|theme|site|global|palette|bs|tw|md-sys-color|wp--preset--color)-+)*(brand|primary|accent)(?:-(?:color|colour|brand|primary|main|base|default|\d+))*$/i;

/** Greys, near-blacks and off-whites, which every site has. */
function isNeutral([l, a, b]: [number, number, number]): boolean {
  const chroma = Math.hypot(a, b);
  return chroma < 12 || (l < 25 && chroma < 20);
}

function readColours(sheets: Sheet[], theme: string | undefined): { colours: BrandKit['colours']; primary: string | null } {
  const vars = customProperties(sheets);
  interface Seen { rgb: Rgb; lab: [number, number, number]; uses: number; rank: number; source: string }
  const seen: Seen[] = [];
  const byHex = new Map<string, Seen>();
  const add = (rgb: Rgb, uses: number, rank: number, source: string) => {
    const hex = toHex(rgb);
    let hit = byHex.get(hex);
    if (!hit) {
      const lab = toLab(rgb);
      // Shades too close to tell apart count as one colour.
      hit = seen.find((s) => Math.hypot(s.lab[0] - lab[0], s.lab[1] - lab[1], s.lab[2] - lab[2]) < 3);
      if (!hit) seen.push((hit = { rgb, lab, uses: 0, rank: 0, source }));
      byHex.set(hex, hit);
    }
    hit.uses += uses;
    if (rank > hit.rank) Object.assign(hit, { rank, source, rgb });
  };
  // Named brand colours first, so that near-identical shades are recorded under the brand's own value.
  for (const [name, v] of vars) {
    const kind = NAMED.exec(name)?.[1]?.toLowerCase();
    if (!kind) continue;
    const value = resolveVars(v.value, vars);
    const rgb = parseColour(value) ?? (/^[\d.]+(?:deg)?\s+[\d.]+%\s+[\d.]+%$/.test(value) ? parseColour(`hsl(${value})`) : undefined);
    if (rgb) add(rgb, 0, kind === 'accent' ? 1 : 3, `${v.label}, ${name}`);
  }
  const themeRgb = theme ? parseColour(theme) : undefined;
  if (themeRgb) add(themeRgb, 0, 2, 'theme-color tag');
  for (const s of sheets) {
    for (const [, name, value] of declarations(s.css)) {
      if (!COLOUR_PROPERTY.test(name!)) continue;
      for (const token of resolveVars(value!, vars).match(COLOUR_RE) ?? []) {
        const rgb = parseColour(token);
        if (rgb) add(rgb, 1, 0, s.label);
      }
    }
  }
  const all = seen.map((s) => ({ hex: toHex(s.rgb), uses: s.uses, neutral: isNeutral(s.lab), source: s.source, rank: s.rank }))
    .sort((a, b) => Number(a.neutral) - Number(b.neutral) || b.rank - a.rank || b.uses - a.uses);
  const vivid = all.filter((c) => !c.neutral);
  const neutrals = all.filter((c) => c.neutral).sort((a, b) => b.uses - a.uses);
  // A brand can be black and white. A vivid colour used a handful of times on a large site is an error or a sale tag.
  const total = all.reduce((n, c) => n + c.uses, 0);
  const lead = vivid[0] && (vivid[0].rank > 0 || vivid[0].uses >= 5 || total < 100) ? vivid[0] : undefined;
  const primary = lead ?? neutrals.find((c) => c.hex !== '#ffffff') ?? neutrals[0] ?? vivid[0];
  return {
    colours: [...vivid.slice(0, 8), ...neutrals.slice(0, 4)].map(({ rank: _rank, ...c }) => c),
    primary: primary?.hex ?? null,
  };
}

const GENERIC = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|inherit|initial|unset|revert|none|emoji|math|segoe ui|apple color emoji|segoe ui emoji|segoe ui symbol|noto color emoji|sfmono-regular|menlo|consolas|monaco|liberation mono|courier new)$/i;

function readFonts(sheets: Sheet[], googleFonts: string[]): BrandKit['fonts'] {
  const vars = customProperties(sheets);
  const fonts = new Map<string, BrandKit['fonts'][number]>();
  const add = (raw: string, uses: number, source: string) => {
    // Next.js renames fonts to `__Inter_a1b2c3`.
    const name = raw.trim().replace(/^["']|["']$/g, '').replace(/^__(.+?)_[0-9a-f]{6}$/i, '$1').replace(/_/g, ' ').trim();
    if (!name || name.length > 60 || GENERIC.test(name) || /fallback|icon|awesome|material symbols|glyph|widget|^(?:slick|swiper)|[()]/i.test(name)) return false;
    const known = fonts.get(name.toLowerCase());
    if (known) known.uses += uses;
    else fonts.set(name.toLowerCase(), { name, uses, source });
    return true;
  };
  for (const name of googleFonts) add(name, 0, 'Google Fonts link');
  for (const s of sheets) {
    for (const [, name, value] of declarations(s.css)) {
      if (!/^font-family$/i.test(name!)) continue;
      // Only the first real family in a list is the design's choice; the rest are stand-ins.
      for (const family of resolveVars(value!.replace(/!important/i, ''), vars).split(',')) if (add(family, 1, s.label)) break;
    }
  }
  return [...fonts.values()].sort((a, b) => b.uses - a.uses).slice(0, 6);
}
