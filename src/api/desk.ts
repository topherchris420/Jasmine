import type { Jasmine } from '../app.ts';
import { EngineError } from '../errors.ts';
import { HANDLED, openStream, RateLimiter, Reply, type Req, type Router } from './http.ts';

const hostsFrom = (value: unknown): string[] => (Array.isArray(value) ? value.filter((h): h is string => typeof h === 'string').slice(0, 10) : []);

/** Routes for the owner of Ask your handbook. All of them are admin-only. */
export function registerDesk(router: Router, app: Jasmine): void {
  const desk = app.desk;

  router.get('/api/desk', 'admin', () => desk.status());
  router.post('/api/desk/documents', 'admin', async (req) => {
    const body = await req.json<{ fileId?: string; text?: string; title?: string; sample?: boolean; allow?: unknown }>(2_000_000);
    if (body.sample === true) {
      await desk.addSample();
      return new Reply(201, { documents: desk.documents() });
    }
    return new Reply(201, await desk.add({ ...(typeof body.fileId === 'string' ? { fileId: body.fileId } : {}), ...(typeof body.text === 'string' ? { text: body.text } : {}), ...(typeof body.title === 'string' ? { title: body.title.slice(0, 200) } : {}) }, hostsFrom(body.allow)));
  });
  router.get('/api/desk/gaps', 'admin', () => desk.gaps());
  router.get('/api/desk/pilot', 'admin', () => desk.pilot());
  router.post('/api/desk/mark', 'admin', async (req) => {
    const body = await req.json<{ mark?: unknown; opened?: unknown; helped?: unknown }>(20_000);
    desk.mark(body.mark, body);
    return { saved: true };
  });
  router.get('/api/desk/documents/:id', 'admin', (req) => {
    const doc = desk.read(req.params['id']!);
    return { ...doc, original: doc.fileId ? `/api/desk/documents/${encodeURIComponent(doc.id)}/original` : null };
  });
  // Signed asset links are sandboxed, which stops a browser's PDF viewer. A PDF opens here; anything else downloads.
  router.get('/api/desk/documents/:id/original', 'admin', async (req) => {
    const { fileId } = desk.read(req.params['id']!);
    if (!fileId) throw new EngineError('NOT_FOUND', 'This document was pasted as text, so there is no original file');
    const file = await app.files.read(fileId);
    const pdf = Buffer.from(file.bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
    req.res.writeHead(200, {
      'content-type': pdf ? 'application/pdf' : 'application/octet-stream', 'content-length': String(file.bytes.length), 'cache-control': 'private, no-store',
      'content-disposition': `${pdf ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'${pdf ? '' : '; sandbox'}`,
    });
    req.res.end(file.bytes);
    return HANDLED;
  });
  router.delete('/api/desk/documents/:id', 'admin', (req) => ({ removed: desk.remove(req.params['id']!) }));
  router.post('/api/desk/ask', 'admin', async (req) => {
    const body = await req.json<{ question?: unknown; allow?: unknown }>(20_000);
    return follow(app, req, await desk.ask(body.question, hostsFrom(body.allow)), true);
  });
  router.post('/api/desk/team', 'admin', async (req) => desk.startTeam(hostsFrom((await req.json<{ allow?: unknown }>(20_000)).allow)));
  router.delete('/api/desk/team', 'admin', () => { desk.stopTeam(); return { shared: false }; });

}

/** Routes for the team page. They need the code the owner shared, which travels in the body, never in a URL that a proxy or browser history would keep. */
export function registerTeam(router: Router, app: Jasmine): void {
  const desk = app.desk;
  const visits = new RateLimiter(120, 60_000);
  const questions = new RateLimiter(12, 60_000);
  const open = async (req: Req) => {
    if (!visits.allow(req.ip)) throw new EngineError('RATE_LIMITED', 'Too many requests. Wait a minute and try again.');
    const body = await req.json<{ code?: unknown; question?: unknown; document?: unknown; mark?: unknown; opened?: unknown; helped?: unknown }>(20_000);
    return { body, share: desk.openTeam(body.code) };
  };
  router.post('/api/desk/team/open', 'public', async (req) => desk.teamStatus((await open(req)).share));
  router.post('/api/desk/team/document', 'public', async (req) => {
    const { id, title, passages } = desk.read(String((await open(req)).body.document ?? ''));
    return { id, title, passages, original: null };
  });
  router.post('/api/desk/team/mark', 'public', async (req) => {
    const { body } = await open(req);
    desk.mark(body.mark, body, true);
    return { saved: true };
  });
  router.post('/api/desk/team/ask', 'public', async (req) => {
    const { body, share } = await open(req);
    if (!questions.allow(req.ip)) throw new EngineError('RATE_LIMITED', 'That’s a lot of questions at once. Wait a minute and ask again.');
    return follow(app, req, await desk.ask(body.question, share.hosts, { team: true }), false);
  });
}

/** Streams a run's progress, then its checked answer. Closing the page cancels the run. */
async function follow(app: Jasmine, req: Req, requestId: string, owner: boolean): Promise<typeof HANDLED> {
  const stream = openStream(req.raw, req.res);
  const unsubscribe = app.runs.events.subscribe(requestId, (e) => {
    if (e.type === 'node' && e.event.type === 'node.progress') stream.send('progress', e.event.data);
  });
  let finished = false;
  stream.onClose(() => {
    unsubscribe();
    if (!finished) app.runs.cancel(requestId);
  });
  const run = await app.runs.wait(requestId);
  finished = true;
  const answer = (run.output as { answer?: { outcome?: unknown } } | undefined)?.answer;
  const seconds = run.timeTakenInSeconds ?? null;
  const details = { model: run.models?.at(-1) ?? null, seconds, ...(owner ? { runId: requestId } : {}) };
  if (run.error || !answer || typeof answer !== 'object' || typeof answer.outcome !== 'string') {
    const model = await app.desk.model();
    const question = (run.input as { question?: unknown } | undefined)?.question;
    stream.send('failed', {
      message: model.state === 'offline' ? 'The model isn’t answering, so Jasmine can’t write an answer right now.' : 'Jasmine couldn’t finish this answer.',
      detail: owner ? run.error?.message ?? 'The workflow did not return an answer in the expected shape.' : null,
      offline: model.state === 'offline',
      passages: typeof question === 'string' ? app.desk.matching(question) : [],
      ...details,
    });
  } else {
    stream.send('answer', { ...answer, ...details, mark: app.desk.markToken(requestId) });
  }
  stream.close();
  return HANDLED;
}
