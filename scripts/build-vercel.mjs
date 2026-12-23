import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** Builds the static half of a Vercel deployment: node scripts/build-vercel.mjs
 *
 *  The address people share opens the front page (public/welcome.html), which works with no runtime behind it. Studio
 *  moves to studio.html, where vercel.json sends every workspace address such as /home and /flows.
 *  Set JASMINE_FRONT_DOOR=off to open Studio at / instead, for a private workspace that has no visitors. */
const DEFAULT_ORIGIN = 'https://jasmine-six-phi.vercel.app';

export function siteOrigin(env = process.env) {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return host && /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : DEFAULT_ORIGIN;
}

export async function build({ from = 'public', to = 'dist', env = process.env } = {}) {
  // No runtime dependencies are installed or bundled into the Vercel frontend.
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  await cp(from, to, { recursive: true });
  const open = env.JASMINE_FRONT_DOOR?.trim().toLowerCase() !== 'off';
  await cp(`${to}/index.html`, `${to}/studio.html`);
  if (!open) {
    await writeFile(`${to}/robots.txt`, 'User-agent: *\nDisallow: /\n');
    return { front: 'studio' };
  }
  const origin = siteOrigin(env);
  // Link previews need whole addresses, so the page carries the address of the site it was built for.
  const page = (await readFile(`${to}/welcome.html`, 'utf8')).replaceAll(DEFAULT_ORIGIN, origin);
  for (const name of ['index.html', 'welcome.html']) await writeFile(`${to}/${name}`, page);
  await writeFile(`${to}/robots.txt`, `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${origin}/sitemap.xml\n`);
  const urls = ['/', '/answer-desk.html', '/first-workflow.html'].map((path) => `  <url><loc>${origin}${path}</loc></url>`).join('\n');
  await writeFile(`${to}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  return { front: 'welcome', origin };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { front, origin } = await build();
  await stat('dist/index.html');
  await stat('dist/studio.html');
  await stat('api/index.mjs');
  console.log(front === 'welcome' ? `Built the front page for ${origin}, Jasmine Studio at /home and the Vercel gateway.` : 'Built Jasmine Studio at / and the Vercel gateway.', 'Runtime setup: docs/VERCEL.md');
}
