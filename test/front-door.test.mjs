import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { build, siteOrigin } from '../scripts/build-vercel.mjs';
import { PETAL } from '../public/js/blossom.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (...parts) => readFile(path.join(root, ...parts), 'utf8');
const made = [];
async function site(env = {}) {
  const to = await mkdtemp(path.join(tmpdir(), 'jasmine-dist-'));
  made.push(to);
  const result = await build({ from: path.join(root, 'public'), to, env });
  return { ...result, to, file: (name) => readFile(path.join(to, name), 'utf8') };
}
afterEach(async () => { for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true }); });

/** A module and everything it imports, as served paths. */
async function reach(entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const code = await read('public', entry);
  for (const [, , file] of code.matchAll(/(?:from|import)\s*\(?\s*(['"])(\.{1,2}\/[^'"]+)\1/g)) await reach(path.posix.join(path.posix.dirname(entry), file), seen);
  return seen;
}

describe('the hosted site', () => {
  it('opens on the front page and keeps every Studio address working', async () => {
    const built = await site();
    expect(built.front).toBe('welcome');
    expect(await built.file('index.html')).toContain('You bring the model.');
    expect(await built.file('studio.html')).toBe(await read('public', 'index.html'));
    const { rewrites } = JSON.parse(await read('vercel.json'));
    expect(rewrites.at(-1).destination).toBe('/studio.html');
  });

  it('opens Studio at / when the front page is turned off, and asks search engines to stay away', async () => {
    const built = await site({ JASMINE_FRONT_DOOR: 'off' });
    expect(built.front).toBe('studio');
    expect(await built.file('index.html')).toBe(await read('public', 'index.html'));
    expect(await built.file('studio.html')).toBe(await built.file('index.html'));
    expect(await built.file('robots.txt')).toContain('Disallow: /\n');
  });

  it('writes link previews and the sitemap for the address it is built for', async () => {
    const built = await site({ VERCEL_PROJECT_PRODUCTION_URL: 'jasmine.example.com' });
    const page = await built.file('index.html');
    expect(page).toContain('<meta property="og:image" content="https://jasmine.example.com/share.jpg">');
    expect(page).not.toContain('jasmine-six-phi');
    expect(await built.file('sitemap.xml')).toContain('<loc>https://jasmine.example.com/</loc>');
    expect(await built.file('robots.txt')).toContain('Sitemap: https://jasmine.example.com/sitemap.xml');
    // A value that is not a host name never reaches the page.
    expect(siteOrigin({ VERCEL_PROJECT_PRODUCTION_URL: 'x"><script>' })).toBe(siteOrigin({}));
  });
});

describe('the front page', () => {
  it('has every file it names', async () => {
    const { to, file } = await site();
    const page = await file('index.html');
    const named = [...page.matchAll(/(?:href|src)="(\/[^"#?]*)/g)].map((m) => m[1]).filter((p) => p !== '/' && p !== '/home');
    const manifest = JSON.parse(await file('site.webmanifest'));
    for (const name of [...named, '/share.jpg', ...manifest.icons.map((i) => i.src)]) expect([name, (await stat(path.join(to, name))).isFile()]).toEqual([name, true]);
  });

  it('never calls the workspace, so it works while no runtime is connected', async () => {
    const modules = await reach('js/welcome.js');
    expect(modules).toContain('js/vine.js');
    expect(modules).not.toContain('js/api.js');
    // The 3D viewer also knows which of Jasmine's own asset addresses to accept in Studio; the front page gives it a sample.
    modules.delete('js/ar-view.js');
    for (const name of [...modules, 'js/returning.js', 'welcome.html']) expect([name, /['"`(]\/(?:api|graphql|mcp|assets)\b/.test(await read('public', name))]).toEqual([name, false]);
  });

  it('only offers questions that have a recorded answer, and says they are recorded', async () => {
    const page = await read('public', 'welcome.html');
    const { answers } = JSON.parse(await read('public', 'sample', 'desk.json'));
    const plain = (text) => text.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const recorded = new Set(answers.map((a) => plain(a.question)));
    const asked = [...page.matchAll(/<li><button type="button">([^<]+)<\/button>/g)].map((m) => m[1]);
    expect(asked.length).toBe(6);
    for (const question of asked) expect([question, recorded.has(plain(question))]).toEqual([question, true]);
    expect(page).toContain('These answers are recorded. No model runs on this page');
  });
});

describe('the mark', () => {
  it('is the same drawing wherever it cannot be shared as code', async () => {
    for (const [name, text] of [['favicon', await read('public', 'favicon.svg')], ['notice', await read('hosting', 'notice.mjs')], ['front page', await read('public', 'welcome.html')]]) expect([name, text.includes(PETAL)]).toEqual([name, true]);
  });
});

describe('the team page', () => {
  it('is let through with every file it loads, and nothing more of Studio', async () => {
    const door = await read('src', 'api', 'team-door.ts');
    const allowed = new RegExp(door.match(/const FILES = \/(.+)\/;/)[1]);
    const page = await read('public', 'desk.html');
    const named = [...page.matchAll(/(?:href|src)="(\/[^"#?]*\.\w+)"/g)].map((m) => m[1]);
    const styles = await Promise.all(named.filter((n) => n.endsWith('.css')).map((n) => read('public', n)));
    const pictures = styles.flatMap((css) => [...css.matchAll(/url\(["']?(\/[^"')]+)/g)].map((m) => m[1]));
    const modules = [...await reach('js/team-desk.js')].map((m) => `/${m}`);
    for (const name of new Set([...named, ...pictures, ...modules])) expect([name, allowed.test(name)]).toEqual([name, true]);
    const others = (await readdir(path.join(root, 'public', 'js'))).filter((n) => n.endsWith('.js') && !modules.includes(`/js/${n}`));
    expect(others).toContain('main.js');
    for (const name of others) expect([name, allowed.test(`/js/${name}`)]).toEqual([name, false]);
  });
});
