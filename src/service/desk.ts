import { randomInt, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Jasmine } from '../app.ts';
import { EngineError } from '../errors.ts';
import type { ExecutionPlan } from '../flow/compile.ts';
import type { ConnectionHandle } from '../llm/router.ts';
import { modelConfigs } from '../nodes/common.ts';
import { passageOf } from '../nodes/evidence.ts';
import { parseJson } from '../db/database.ts';
import type { GroundedAnswer, Location } from './evidence.ts';
import type { DocumentView } from './knowledge.ts';
import { locate } from './model-diagnostics.ts';
import { nodesOf } from './readiness.ts';

/** One name for the workflow, its template and its knowledge collection. */
export const DESK = 'sop-answer-desk';
const SAMPLE_DIR = new URL('../../public/sample/', import.meta.url);

/** The fictional documents. The recorded sample page reads the same files. */
export const SAMPLE_DOCUMENTS = [
  { file: 'employee-handbook.pdf', title: 'Employee handbook', mime: 'application/pdf' },
  { file: 'opening-closing-checklist.md', title: 'Opening and closing checklist', mime: 'text/markdown' },
  { file: 'purchasing-guide.md', title: 'Purchasing and travel guide', mime: 'text/markdown' },
] as const;

/** Short enough for one topic each; a small model reads several of them without losing its place. */
export const DESK_INGEST = { sections: true, chunkSize: 600 } as const;

export interface DeskModel {
  /** `demo` returns canned text, so it cannot answer from documents. */
  state: 'ready' | 'offline' | 'demo' | 'none';
  connectionId: string | null;
  name: string | null;
  model: string | null;
  location: 'this-computer' | 'your-network' | 'internet' | null;
  host: string | null;
  error: string | null;
}

export interface DeskDocument {
  id: string;
  title: string;
  status: DocumentView['status'];
  error: string | null;
  passages: number;
  sample: boolean;
  unreadablePages: number[];
  fileId: string | null;
  addedAt: string;
}

export interface DeskPassage { id: string; text: string; location: Location | null }

export interface DeskGap {
  /** `missed` is an answer someone said did not answer their question. */
  outcome: 'conflict' | 'not_found' | 'missed';
  question: string;
  asked: number;
  last: string;
  runId: string;
  places: { passageId: string; documentId: string | null; title: string; location: Location | null; quote: string }[];
}

export interface DeskWeek {
  from: string;
  questions: number;
  answered: number;
  conflict: number;
  notFound: number;
  failed: number;
  /** Answers whose source someone opened in the document. */
  opened: number;
  helped: number;
  missed: number;
}

interface Share { code: string; hosts: string[]; since: string }

/**
 * The SOP Answer Desk: one knowledge collection and one workflow, with the checks a team needs around them. Questions run
 * through the same engine, run log and builder as every other workflow; nothing is created until someone adds a document.
 */
export class AnswerDesk {
  private readonly app: Jasmine;
  /** Opens the team page to the local network. Absent when Jasmine itself is already reachable, or cannot be. */
  door: { open(): Promise<void>; close(): void; address(): string | null } | undefined;
  constructor(app: Jasmine) {
    this.app = app;
  }

  /* ---------------- status ---------------- */

  documents(): DeskDocument[] {
    return this.app.knowledge.list(DESK).map((d) => ({
      id: d.id, title: d.title, status: d.status, error: d.error, passages: d.chunks, sample: d.metadata['sample'] === true,
      unreadablePages: Array.isArray(d.metadata['unreadablePages']) ? d.metadata['unreadablePages'].map(Number) : [],
      fileId: d.source.startsWith('file:') ? d.source.slice(5) : null, addedAt: d.createdAt,
    }));
  }

  /** The model a question would go to right now, and where it runs. `probe` asks the server whether it is there. */
  async model(definition: unknown = this.definition(), probe = true): Promise<DeskModel> {
    const conn = this.connections(definition).chat[0];
    if (!conn || conn.kind === 'builtin') return { state: 'none', connectionId: null, name: null, model: null, location: null, host: null, error: null };
    const where = this.where(conn);
    const ref = modelConfigs(evidenceStep(definition)?.values['generativeModelName'])[0];
    const base = { connectionId: conn.id, name: conn.name, model: (this.app.llm.named(ref ?? {}) ? ref?.model : undefined) ?? conn.chatModel ?? null, ...where };
    if (conn.kind === 'mock') return { ...base, state: 'demo', location: null, host: null, error: null };
    const test = probe ? await this.app.connections.test(conn.id, 3000) : { ok: true, error: undefined };
    return { ...base, state: test.ok ? 'ready' : 'offline', error: test.error ?? null };
  }

  async status() {
    const collection = this.app.vectors.getCollection(DESK);
    const embedding = collection?.embeddingConnection ? this.app.llm.get(collection.embeddingConnection) : undefined;
    return {
      documents: this.documents(),
      model: await this.model(),
      /** Internet hosts that would receive questions and passages. Empty when everything stays on machines you run. */
      hosts: this.hosts(),
      search: collection && embedding && embedding.kind !== 'builtin' ? { by: 'meaning' as const, name: embedding.name } : { by: 'words' as const, name: null },
      workflow: this.app.workspace.get(DESK) ? DESK : null,
      team: this.share() ? { since: this.share()!.since, code: this.share()!.code, live: !!this.app.deployments.getActive(DESK), address: this.door?.address() ?? null } : null,
      /** Whether sharing works without restarting Jasmine with a key. */
      canShare: this.app.apiKeys.adminEnabled || !!this.door,
      accessKey: this.app.apiKeys.adminEnabled,
    };
  }

  /** Internet hosts a question would reach: the model's, and the search model's if someone chose a hosted one. */
  hosts(definition: unknown = this.definition()): string[] {
    const { chat, embedding } = this.connections(definition);
    return [...new Set([...chat, ...embedding].flatMap((c) => {
      const at = this.where(c);
      return at.location === 'internet' && at.host ? [at.host] : [];
    }))].sort();
  }

  private where(conn: ConnectionHandle): { location: DeskModel['location']; host: string | null } {
    const baseUrl = this.app.connections.get(conn.id)?.baseUrl;
    if (!baseUrl) return { location: null, host: null };
    const env = this.app.config.env ?? {};
    const at = locate(baseUrl, !!env['JASMINE_GATEWAY_SECRET'] || (env['PUBLIC_URL'] ?? '').startsWith('https://'));
    return { location: at.id === 'runtime' ? 'this-computer' : at.id === 'private-network' ? 'your-network' : 'internet', host: URL.canParse(baseUrl) ? new URL(baseUrl).host : null };
  }

  /** Every connection the workflow's answer step may use, resolved the way the engine resolves them. */
  private connections(definition: unknown): { chat: ConnectionHandle[]; embedding: ConnectionHandle[] } {
    const refs = modelConfigs(evidenceStep(definition)?.values['generativeModelName']);
    const chat = (refs.length ? refs : [{}]).map((ref) => this.app.llm.named(ref) ?? this.app.llm.defaultFor('chat'));
    const collection = this.app.vectors.getCollection(DESK);
    const embedding = collection?.embeddingConnection ? [this.app.llm.get(collection.embeddingConnection)] : [];
    const present = (list: (ConnectionHandle | undefined)[]) => list.filter((c): c is ConnectionHandle => !!c);
    return { chat: present(chat), embedding: present(embedding) };
  }

  /* ---------------- documents ---------------- */

  /**
   * Adds an uploaded file or pasted text. The first document creates the collection and the workflow draft.
   * The sample steps aside once a document of your own is readable, so its fictional rules never mix with real ones.
   */
  async add(input: { fileId?: string; text?: string; title?: string }, allowed: string[] = []): Promise<DeskDocument> {
    await this.prepare();
    this.requireConsent(this.connections(undefined).embedding.flatMap((c) => (this.where(c).location === 'internet' ? [this.where(c).host!] : [])), allowed);
    const title = input.title?.trim() || (input.fileId ? readableTitle(this.app.files.info(input.fileId)?.name) : undefined);
    const doc = this.app.knowledge.ingest({ collection: DESK, ...(input.fileId ? { fileId: input.fileId } : { text: input.text ?? '' }), ...(title ? { title } : {}), ...DESK_INGEST });
    void this.app.knowledge.wait(doc.id).then((done) => {
      if (done.status !== 'ready') return;
      this.removeSample();
      // A second upload under the same title is a new version. Keeping both would report last year's rules as a conflict.
      for (const old of this.documents()) if (old.id !== doc.id && old.title === doc.title && old.addedAt <= doc.createdAt) this.remove(old.id);
    }).catch(() => {});
    return this.documents().find((d) => d.id === doc.id)!;
  }

  async addSample(): Promise<void> {
    if (this.documents().some((d) => !d.sample)) throw new EngineError('CONFLICT', 'Your own documents are here already. Remove them first to use the sample.');
    await this.prepare();
    this.removeSample();
    const added = [];
    for (const { file, title, mime } of SAMPLE_DOCUMENTS) {
      const stored = this.app.files.save(await readFile(new URL(file, SAMPLE_DIR)), file, mime);
      added.push(this.app.knowledge.ingest({ collection: DESK, fileId: stored.id, title, metadata: { sample: true }, ...DESK_INGEST }));
    }
    await Promise.all(added.map((d) => this.app.knowledge.wait(d.id)));
  }

  /** Removes the document, its passages and, unless another collection uses it, the uploaded file. */
  remove(id: string): boolean {
    const doc = this.documents().find((d) => d.id === id);
    if (!doc) return false;
    this.app.knowledge.remove(id);
    if (doc.fileId && !this.app.db.get('SELECT 1 FROM documents WHERE source = ?', `file:${doc.fileId}`)) this.app.files.remove(doc.fileId);
    return true;
  }

  private removeSample(): void {
    const samples = this.documents().filter((d) => d.sample);
    for (const doc of samples) this.remove(doc.id);
    // Questions asked of the sample say nothing about the documents that follow it.
    if (samples.length) this.app.settings.set('desk.since', new Date().toISOString());
  }

  /** A document as Jasmine read it, in order, so a quote can be checked in its surroundings. */
  read(id: string): { id: string; title: string; sample: boolean; fileId: string | null; passages: DeskPassage[] } {
    const doc = this.documents().find((d) => d.id === id);
    if (!doc) throw new EngineError('NOT_FOUND', 'That document is no longer here');
    const { records } = this.app.vectors.list(DESK, { documentId: id, limit: 1000 });
    records.sort((a, b) => Number(a.metadata['chunk'] ?? 0) - Number(b.metadata['chunk'] ?? 0));
    return { id, title: doc.title, sample: doc.sample, fileId: doc.fileId, passages: records.map((r) => { const p = passageOf(r); return { id: p.id, text: p.text, location: p.location }; }) };
  }

  /** Passages that share words with the question. No model is involved. */
  matching(question: string, limit = 3) {
    try {
      return this.app.vectors.search(DESK, { mode: 'keyword', query: question, limit }).map((hit) => { const { id, documentId, title, location, text } = passageOf(hit); return { id, documentId, title, location, text }; });
    } catch {
      return [];
    }
  }

  /**
   * What to fix in the documents: questions they did not answer, passages that disagree and answers that missed, from the
   * runs Jasmine keeps anyway. A gap closes when the same question is answered; a conflict closes when either passage is gone.
   */
  gaps(limit = 20): DeskGap[] {
    return this.review().open.slice(0, limit);
  }

  private review(): { open: DeskGap[]; cleared: number } {
    const rows = this.app.db.all<{ id: string; output: string; started_at: string; helped: number | null }>(
      `SELECT r.id, r.output, r.started_at, m.helped FROM runs r LEFT JOIN desk_marks m ON m.run_id = r.id
       WHERE r.flow_id = ? AND r.status = 'success' AND r.output IS NOT NULL AND r.started_at >= ? ORDER BY r.started_at DESC LIMIT 1000`, DESK, this.app.settings.get<string>('desk.since', ''));
    const present = this.app.vectors.getCollection(DESK) ? new Set(this.app.vectors.list(DESK, { limit: 1000 }).records.map((r) => r.id)) : new Set<string>();
    const latest = new Map<string, DeskGap | null>();
    const cleared = new Set<string>();
    for (const row of rows) {
      const answer = answerOf(row.output);
      if (!answer?.outcome || typeof answer.question !== 'string') continue;
      const places = (answer.citations ?? []).map(({ passageId, documentId, title, location, quote }) => ({ passageId, documentId, title, location, quote }));
      const same = answer.outcome === 'conflict' ? places.map((p) => p.passageId).sort().join() : answer.question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const outcome = answer.outcome === 'answered' ? (row.helped === 0 ? 'missed' : null) : answer.outcome;
      const open = !!outcome && (outcome !== 'conflict' || places.every((p) => present.has(p.passageId)));
      const seen = latest.get(same);
      if (seen) seen.asked++;
      if (outcome && (seen === null || !open)) cleared.add(same);
      if (seen === undefined) latest.set(same, open ? { outcome, question: answer.question, asked: 1, last: row.started_at, runId: row.id, places } : null);
    }
    return { open: [...latest.values()].filter((g): g is DeskGap => !!g), cleared: cleared.size };
  }

  /* ---------------- how a pilot is going ---------------- */

  /** Records that someone opened a source, or whether an answer helped. It holds no name, address or device. */
  mark(token: unknown, input: { opened?: unknown; helped?: unknown }, team = false): void {
    let run: string | undefined;
    try { run = this.app.box.openJson<{ run?: string }>(String(token)).run; } catch { /* not a token this workspace made */ }
    const row = run ? this.app.db.get<{ source: string }>('SELECT source FROM runs WHERE id = ? AND flow_id = ?', run, DESK) : undefined;
    if (!row || (team && row.source !== 'ask')) throw new EngineError('NOT_FOUND', 'That answer is no longer here');
    const helped = typeof input.helped === 'boolean' ? Number(input.helped) : null;
    this.app.db.run('DELETE FROM desk_marks WHERE run_id NOT IN (SELECT id FROM runs)');
    this.app.db.run(
      `INSERT INTO desk_marks (run_id, opened, helped) VALUES (?, ?, ?)
       ON CONFLICT (run_id) DO UPDATE SET opened = max(opened, excluded.opened), helped = coalesce(excluded.helped, helped)`, run!, input.opened === true ? 1 : 0, helped);
  }

  /** Lets a page say something about one answer without learning its run id. */
  markToken(runId: string): string {
    return this.app.box.sealJson({ run: runId });
  }

  /** The team's questions by week, counted from the first one still kept. The owner's own tests are left out. */
  pilot(): { weeks: DeskWeek[]; open: number; cleared: number } {
    const rows = this.app.db.all<{ status: string; output: string | null; started_at: string; opened: number | null; helped: number | null }>(
      `SELECT r.status, r.output, r.started_at, m.opened, m.helped FROM runs r LEFT JOIN desk_marks m ON m.run_id = r.id
       WHERE r.flow_id = ? AND r.source = 'ask' AND r.status IN ('success', 'failed', 'error') ORDER BY r.started_at`, DESK);
    const { open, cleared } = this.review();
    const weeks: DeskWeek[] = [];
    if (rows.length) {
      const WEEK = 7 * 86_400_000;
      const first = Date.parse(rows[0]!.started_at);
      for (const row of rows) {
        const n = Math.floor((Date.parse(row.started_at) - first) / WEEK);
        while (weeks.length <= n) weeks.push({ from: new Date(first + weeks.length * WEEK).toISOString(), questions: 0, answered: 0, conflict: 0, notFound: 0, failed: 0, opened: 0, helped: 0, missed: 0 });
        const week = weeks[n]!;
        const outcome = row.status === 'success' ? answerOf(row.output)?.outcome : undefined;
        week.questions++;
        week[outcome === 'answered' ? 'answered' : outcome === 'conflict' ? 'conflict' : outcome === 'not_found' ? 'notFound' : 'failed']++;
        if (row.opened) week.opened++;
        if (row.helped === 1) week.helped++;
        if (row.helped === 0) week.missed++;
      }
    }
    return { weeks, open: open.length, cleared };
  }

  /* ---------------- questions ---------------- */

  /** Starts a run of the saved draft, or of the live version for the team page. The caller follows it by request id. */
  async ask(question: unknown, allowed: string[], opts: { team?: boolean } = {}): Promise<string> {
    const text = typeof question === 'string' ? question.trim() : '';
    if (!text) throw new EngineError('BAD_PAYLOAD', 'Type a question first');
    if (text.length > 500) throw new EngineError('BAD_PAYLOAD', 'Keep the question under 500 characters');
    if (!this.documents().some((d) => d.status === 'ready')) throw new EngineError('BAD_PAYLOAD', 'Add a document before asking a question');
    if (!opts.team) await this.prepare();
    const definition = opts.team ? this.app.workspace.get(DESK)?.deployedDefinition : this.definition();
    if (!evidenceStep(definition)) throw new EngineError('BAD_PAYLOAD', 'The answer desk workflow no longer has its Answer with Evidence step. Restore it in the builder, or delete the workflow to start again.');
    const chat = this.connections(definition).chat;
    if (chat.some((c) => c.kind === 'mock')) throw new EngineError('BAD_PAYLOAD', 'Demo responses can’t answer from your documents. Connect a model first.');
    if (!chat.some((c) => c.kind !== 'builtin')) throw new EngineError('BAD_PAYLOAD', 'Connect a model before asking a question');
    this.requireConsent(this.hosts(definition), allowed);
    if (opts.team) {
      const started = await this.app.runs.executeWorkflow(DESK, { question: text }, { mode: 'async', source: 'ask', bypassCache: true });
      return started.requestId;
    }
    const plan: ExecutionPlan = this.app.deployments.preview(DESK, definition).plan;
    return this.app.runs.testPlan(plan, { question: text }).requestId;
  }

  private requireConsent(hosts: string[], allowed: string[]): void {
    const missing = hosts.filter((h) => !allowed.includes(h));
    if (missing.length) throw new EngineError('FORBIDDEN', `This would send text to ${missing.join(' and ')}. Confirm that first.`);
  }

  /* ---------------- the team page ---------------- */

  private share(): Share | undefined {
    const sealed = this.app.settings.get<string | null>('desk.team', null);
    return sealed ? this.app.box.openJson<Share>(sealed) : undefined;
  }

  /** Puts the current workflow live behind an access code. Sharing again makes a new code, and the old link stops working. */
  async startTeam(allowed: string[]): Promise<{ code: string }> {
    if (!this.documents().some((d) => d.status === 'ready' && !d.sample)) throw new EngineError('BAD_PAYLOAD', 'Add your own documents before sharing. The sample is fictional.');
    await this.prepare();
    this.requireConsent(this.hosts(), allowed);
    await this.app.deployFlow(DESK);
    await this.door?.open();
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const code = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('')).join('-');
    this.app.settings.set('desk.team', this.app.box.sealJson({ code, hosts: this.hosts(), since: new Date().toISOString() } satisfies Share));
    return { code };
  }

  stopTeam(): void {
    this.app.settings.set('desk.team', null);
    this.app.deployments.undeploy(DESK);
    this.door?.close();
  }

  get shared(): boolean {
    return !!this.share();
  }

  /** The share behind a code, or an error that does not say whether anything is shared at all. */
  openTeam(code: unknown): Share {
    const share = this.share();
    const given = Buffer.from(typeof code === 'string' ? code.trim().toLowerCase() : '');
    const expected = Buffer.from(share?.code ?? '');
    if (!share || given.length !== expected.length || !timingSafeEqual(given, expected) || !this.app.deployments.getActive(DESK)) {
      throw new EngineError('FORBIDDEN', 'This link no longer works. Ask the person who shared it for a new one.');
    }
    return share;
  }

  async teamStatus(share: Share) {
    const definition = this.app.workspace.get(DESK)?.deployedDefinition;
    const model = await this.model(definition);
    return {
      name: this.app.project.info().name,
      documents: this.documents().filter((d) => d.status === 'ready').map(({ id, title }) => ({ id, title })),
      model: { state: model.state, model: model.model, location: model.location, host: model.host },
      hosts: this.hosts(definition),
      /** The owner agreed to these hosts; a model moved elsewhere since then needs the owner again. */
      approved: this.hosts(definition).every((h) => share.hosts.includes(h)),
    };
  }

  /* ---------------- the workflow ---------------- */

  private definition(): unknown {
    return this.app.workspace.get(DESK)?.definition;
  }

  /** Creates what the desk needs if it is not there yet. Runs only when someone adds documents or asks. */
  private async prepare(): Promise<void> {
    if (!this.app.vectors.getCollection(DESK)) this.app.vectors.createCollection({ name: DESK, description: 'Documents for Ask your handbook', ...(await this.localEmbedding()) });
    if (!this.app.workspace.get(DESK)) {
      const template = (await this.app.templates()).find((t) => t.id === DESK);
      if (!template) throw new EngineError('NOT_FOUND', 'The answer desk template is missing from this installation');
      await this.app.workspace.save(DESK, template.name, template.definition, 0);
    }
  }

  /** A learned embedding model only when it runs on your own machines and answers now; otherwise built-in word matching. */
  private async localEmbedding(): Promise<{ embeddingConnection: string; embeddingModel?: string }> {
    const conn = this.app.llm.defaultFor('embedding');
    if (conn && conn.kind !== 'mock' && conn.kind !== 'builtin' && this.where(conn).location !== 'internet') {
      const { ok, models } = await this.app.connections.test(conn.id, 3000);
      // Nobody has to name the model in settings: one that is installed is enough.
      const embeddingModel = conn.embeddingModel ?? models.find((m) => m.kind === 'embedding')?.id;
      if (ok && embeddingModel) return { embeddingConnection: conn.id, embeddingModel };
    }
    return { embeddingConnection: 'builtin' };
  }
}

const evidenceStep = (definition: unknown) => (definition === undefined ? { values: {} as Record<string, unknown> } : nodesOf(definition).find((n) => n.type === 'evidenceAnswerNode'));

const answerOf = (output: string | null) => (parseJson(output, null) as { answer?: Partial<GroundedAnswer> & { question?: string } } | null)?.answer;

/** “2024_Employee-Handbook.pdf” reads better in a citation as “2024 Employee Handbook”. */
function readableTitle(filename: string | undefined): string | undefined {
  const title = filename?.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[_]+/g, ' ').replace(/(?<=\p{L})-(?=\p{L})/gu, ' ').replace(/\s+/g, ' ').trim();
  return title || filename;
}
