/* What “Start Jasmine” runs once Node is there: install what is missing, find a model, start the server, open the page.
   Safe to run again. Everything it adds stays in this folder, except the model, which Ollama keeps. */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

export const MODEL = 'lfm3:1.7b';
/** Finds passages by meaning, so “throwing up” reaches the rule about vomiting. */
export const SEARCH_MODEL = 'nomic-embed-text';
const EMBEDS = /embed|minilm|bge|rerank/i;
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const say = (text = '') => process.stdout.write(`${text}\n`);

/** `none` when Ollama does not answer, otherwise which of its models can write and which can search. */
export async function ollamaModels(base) {
  try {
    const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return 'none';
    const { models = [] } = await res.json();
    const names = models.map((m) => m.name).filter((name) => typeof name === 'string');
    return { write: names.filter((name) => !EMBEDS.test(name)), search: names.filter((name) => EMBEDS.test(name)) };
  } catch {
    return 'none';
  }
}

/** Downloads a model through Ollama and reports whole percents. */
export async function pullModel(base, model, onPercent) {
  const res = await fetch(`${base}/api/pull`, { method: 'POST', body: JSON.stringify({ model }) });
  if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}`);
  let rest = '';
  let done = false;
  const sizes = new Map();
  const line = (text) => {
    if (!text.trim()) return;
    const event = JSON.parse(text);
    if (event.error) throw new Error(event.error);
    if (event.total) {
      sizes.set(event.digest, [event.completed ?? 0, event.total]);
      const [got, total] = [...sizes.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
      onPercent?.(Math.floor((got / total) * 100));
    }
    if (event.status === 'success') done = true;
  };
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    lines.forEach(line);
  }
  line(rest);
  if (!done) throw new Error('The download stopped before it finished');
}

function install() {
  const stamp = path.join(ROOT, 'node_modules', '.jasmine-installed');
  const wanted = createHash('sha256').update(readFileSync(path.join(ROOT, 'package-lock.json'))).digest('hex');
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === wanted) return;
  say('Setting up Jasmine. This happens once and takes a minute or two.');
  // npm sits beside the Node that is running this, whether it was installed or downloaded into this folder.
  const dir = path.dirname(process.execPath);
  const cli = [path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find(existsSync);
  const args = ['ci', '--omit=dev', '--no-audit', '--no-fund', '--no-update-notifier', '--loglevel=error'];
  const run = cli ? spawnSync(process.execPath, [cli, ...args], { cwd: ROOT, stdio: 'inherit' }) : spawnSync(`npm ${args.join(' ')}`, { cwd: ROOT, stdio: 'inherit', shell: true });
  if (run.status !== 0) throw new Error('Jasmine’s parts could not be downloaded. Check the internet connection and start again.');
  mkdirSync(path.dirname(stamp), { recursive: true });
  writeFileSync(stamp, wanted);
}

function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

async function prepareModel(base, ask, open) {
  let models = await ollamaModels(base);
  if (models === 'none') {
    say();
    say('Jasmine needs a model to write answers. Ollama runs one free on this computer.');
    if (!(await ask('Open the Ollama download page? Install it, then come back here. [Y/n] '))) return say('Skipped. You can connect a model later, on the page that opens.');
    open('https://ollama.com/download');
    say('Waiting for Ollama to start. Close this window if you would rather stop.');
    while ((models = await ollamaModels(base)) === 'none') await new Promise((r) => setTimeout(r, 2000));
  }
  const missing = [...(models.write.length ? [] : [MODEL]), ...(models.search.length ? [] : [SEARCH_MODEL])];
  if (models.write.length) say(`Using Ollama on this computer (${models.write[0]}).`);
  if (!missing.length) return undefined;
  const question = models.write.length
    ? 'Download a small free model that helps Jasmine find the right page? It is about 0.3 GB. [Y/n] '
    : 'Download the free models Jasmine uses? They are about 1.4 GB and are kept by Ollama. [Y/n] ';
  if (!models.write.length) say(`${MODEL} is made by Liquid AI. Its licence is free for businesses with less than $10 million in yearly revenue.`);
  if (!(await ask(question))) return say(models.write.length ? 'Skipped. Jasmine will match words instead.' : 'Skipped. You can connect a model later, on the page that opens.');
  for (const model of missing) {
    let shown = -1;
    await pullModel(base, model, (percent) => { if (percent > shown) { shown = percent; process.stdout.write(`\rDownloading ${model}: ${percent}%`); } });
    say(`\rDownloaded ${model}.          `);
  }
  return undefined;
}

async function main() {
  // `--yes` answers every question with yes, `--no-open` leaves the browser alone; both are for scripts and tests.
  const yes = process.argv.includes('--yes');
  const open = process.argv.includes('--no-open') ? () => {} : openBrowser;
  const port = process.env.PORT || '8787';
  const url = `http://127.0.0.1:${port}`;
  const alive = () => fetch(`${url}/healthz`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
  if (await alive()) {
    say('Jasmine is already running. Opening it.');
    return open(`${url}/ask`);
  }
  install();
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  // With nobody at the keyboard, nothing is downloaded that was not agreed to.
  const ask = async (question) => yes || (process.stdin.isTTY === true && !/^\s*n/i.test(await reader.question(question)));
  try {
    await prepareModel(process.env.LLM_BASE_URL || 'http://127.0.0.1:11434', ask, open);
  } catch (error) {
    say(`\nThe model isn’t ready (${error.message}). Jasmine will start without it.`);
  }
  reader.close();
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/api/server.ts'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  let ended = false;
  server.on('exit', (code) => { ended = true; process.exitCode = code ?? 0; });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => server.kill());
  for (let i = 0; i < 120 && !ended && !(await alive()); i++) await new Promise((r) => setTimeout(r, 500));
  if (ended) return say('Jasmine stopped before it was ready. The lines above say why.');
  say(`\nJasmine is running at ${url}/ask\nKeep this window open. Closing it stops Jasmine; your documents stay.`);
  open(`${url}/ask`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { say(`\n${error.message}`); process.exitCode = 1; });
}
