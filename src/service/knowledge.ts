import { randomUUID } from 'node:crypto';
import { json, parseJson, type JasmineDb } from '../db/database.ts';
import { isHeading, unwrapLines } from './evidence.ts';
import { EngineError, toEngineError } from '../errors.ts';
import { crawl, scrapePage } from '../integrations/web.ts';
import { embed, type LLMRouter, type ModelRef } from '../llm/router.ts';
import { chunkText } from '../vector/chunking.ts';
import { readDocument, type DocumentFormat } from '../vector/extract.ts';
import type { VectorStore } from '../vector/store.ts';
import type { FileStore } from './files.ts';

export interface DocumentView {
  id: string;
  collection: string;
  title: string;
  source: string;
  mime: string | null;
  bytes: number;
  chunks: number;
  status: 'processing' | 'ready' | 'failed';
  error: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface IngestRequest {
  collection: string;
  /** `file` (an uploaded file id), `text`, `url` (one page) or `crawl` (a site). */
  type: 'file' | 'text' | 'url' | 'crawl';
  fileId?: string;
  text?: string;
  url?: string;
  title?: string;
  metadata?: Record<string, unknown>;
  chunkSize?: number;
  chunkOverlap?: number;
  crawlLimit?: number;
  crawlDepth?: number;
  /** Split at headings and record each passage's section, without overlap, so a passage can be cited and read in order. */
  sections?: boolean;
}

interface Row { id: string; collection: string; title: string; source: string; mime: string | null; bytes: number; chunks: number; status: string; error: string | null; metadata: string; created_at: string; updated_at: string }

interface Section { title: string; source: string; text: string; page?: number; unit?: 'page' | 'slide' | 'sheet' | 'row'; section?: string; url?: string }

const UNIT: Partial<Record<DocumentFormat, Section['unit']>> = { pdf: 'page', pptx: 'slide', xlsx: 'sheet' };

/** Knowledge-base ingestion: extract → chunk → embed (collection's model) → index, tracked per document. */
export class KnowledgeService {
  private readonly db: JasmineDb;
  private readonly vectors: VectorStore;
  private readonly llm: LLMRouter;
  private readonly files: FileStore;
  private readonly fetchImpl: typeof fetch;
  private readonly jobs = new Map<string, Promise<DocumentView>>();
  private readonly aborts = new Map<string, AbortController>();

  constructor(db: JasmineDb, vectors: VectorStore, llm: LLMRouter, files: FileStore, fetchImpl: typeof fetch = fetch) {
    this.db = db;
    this.vectors = vectors;
    this.llm = llm;
    this.files = files;
    this.fetchImpl = fetchImpl;
  }

  list(collection: string): DocumentView[] {
    return this.db.all<Row>('SELECT * FROM documents WHERE collection = ? ORDER BY created_at DESC', collection).map(view);
  }

  get(id: string): DocumentView | undefined {
    const row = this.db.get<Row>('SELECT * FROM documents WHERE id = ?', id);
    return row ? view(row) : undefined;
  }

  /** Starts ingestion and returns the document immediately (status `processing`). */
  ingest(input: Omit<IngestRequest, 'type'> & { type?: IngestRequest['type'] }): DocumentView {
    const info = this.vectors.getCollection(input.collection);
    if (!info) throw new EngineError('NOT_FOUND', `Collection ${input.collection} does not exist`);
    // API callers may omit `type`; infer it from the one source field they sent.
    const type = input.type ?? (input.fileId ? 'file' : input.text !== undefined ? 'text' : input.url ? 'url' : undefined);
    if (type !== 'file' && type !== 'text' && type !== 'url' && type !== 'crawl') throw new EngineError('BAD_PAYLOAD', 'Send one of fileId, text, url (with type "crawl" to follow links)');
    const req: IngestRequest = { ...input, type };
    if (req.type === 'file' && !req.fileId) throw new EngineError('BAD_PAYLOAD', 'fileId is required');
    if (req.type === 'text' && !req.text?.trim()) throw new EngineError('BAD_PAYLOAD', 'text is required');
    if ((req.type === 'url' || req.type === 'crawl') && !/^https?:\/\//i.test(req.url ?? '')) throw new EngineError('BAD_PAYLOAD', 'A http(s) url is required');
    const file = req.fileId ? this.files.info(req.fileId) : undefined;
    if (req.type === 'file' && !file) throw new EngineError('NOT_FOUND', 'Uploaded file not found');
    const id = randomUUID();
    const now = new Date().toISOString();
    const title = req.title?.trim() || file?.name || (req.url ? req.url : 'Pasted text');
    const source = req.type === 'file' ? `file:${req.fileId}` : req.type === 'text' ? 'text' : `${req.type}:${req.url}`;
    this.db.run(
      'INSERT INTO documents (id, collection, title, source, mime, bytes, chunks, status, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)',
      id, req.collection, title, source, file?.mime ?? (req.type === 'text' ? 'text/plain' : 'text/html'), file?.size ?? req.text?.length ?? 0, 'processing', json(req.metadata ?? {}), now, now,
    );
    const controller = new AbortController();
    this.aborts.set(id, controller);
    const job = this.process(id, req, title, controller.signal).finally(() => {
      this.jobs.delete(id);
      this.aborts.delete(id);
    });
    this.jobs.set(id, job);
    job.catch(() => {});
    return this.get(id)!;
  }

  /** Resolves when a document finishes processing. */
  async wait(id: string): Promise<DocumentView> {
    return (await this.jobs.get(id)) ?? this.get(id) ?? Promise.reject(new EngineError('NOT_FOUND', 'Document not found'));
  }

  /**
   * Adds ready-made text documents in one pass: chunks every document, embeds the chunks in batches with the
   * collection's model and indexes them, so hundreds of short documents (a knowledge pack) do not start hundreds of
   * separate embedding jobs. Each chunk is embedded and keyword-indexed under its document's title, so a passage from
   * the middle of “Elena — …” still matches “Elena”; the passage a model sees (`content`) stays the chunk alone.
   * All or nothing: if a batch fails or the signal aborts, everything this call wrote is removed.
   */
  async importTexts(
    collection: string,
    docs: { title: string; source: string; text: string; metadata?: Record<string, unknown> }[],
    opts: { signal?: AbortSignal; chunkSize?: number; chunkOverlap?: number; onProgress?: (done: number, total: number) => void } = {},
  ): Promise<{ documents: number; chunks: number; documentIds: string[] }> {
    const info = this.vectors.getCollection(collection);
    if (!info) throw new EngineError('NOT_FOUND', `Collection ${collection} does not exist`);
    const signal = opts.signal ?? AbortSignal.timeout(60 * 60_000);
    const size = Math.min(Math.max(Math.trunc(opts.chunkSize ?? 1000), 100), 8000);
    const overlap = Math.min(Math.max(Math.trunc(opts.chunkOverlap ?? Math.round(size * 0.15)), 0), size - 1);
    const planned = docs.map((doc) => ({ id: randomUUID(), doc, chunks: chunkText(doc.text, { chunkSize: size, chunkOverlap: overlap }) })).filter((p) => p.chunks.length > 0);
    const records = planned.flatMap((p) => p.chunks.map((text, i) => ({
      id: `${p.id}:${i}`, text: `${p.doc.title}\n${text}`, documentId: p.id,
      metadata: { content: text, title: p.doc.title, source: p.doc.source, documentId: p.id, chunk: i, ...(p.doc.metadata ?? {}) },
    })));
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const p of planned) {
        this.db.run(
          'INSERT INTO documents (id, collection, title, source, mime, bytes, chunks, status, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          p.id, collection, p.doc.title, p.doc.source, 'text/plain', Buffer.byteLength(p.doc.text), p.chunks.length, 'processing', json(p.doc.metadata ?? {}), now, now,
        );
      }
    });
    try {
      const ref: ModelRef = { ...(info.embeddingConnection ? { connection: info.embeddingConnection } : {}), ...(info.embeddingModel ? { model: info.embeddingModel } : {}) };
      const batch = 64;
      for (let at = 0; at < records.length; at += batch) {
        signal.throwIfAborted();
        const slice = records.slice(at, at + batch);
        const embedded = await embed(this.llm, ref, slice.map((r) => r.text), signal);
        if (at === 0 && !info.embeddingModel && this.vectors.getCollection(collection)!.records === 0) {
          this.vectors.updateCollection(collection, { embeddingConnection: embedded.connectionId, embeddingModel: embedded.model });
          ref.connection = embedded.connectionId;
          ref.model = embedded.model;
        }
        signal.throwIfAborted();
        this.vectors.upsert(collection, slice.map((r, i) => ({ ...r, vector: embedded.vectors[i]! })));
        opts.onProgress?.(Math.min(at + batch, records.length), records.length);
      }
      const done = new Date().toISOString();
      this.db.transaction(() => {
        for (const p of planned) this.db.run("UPDATE documents SET status = 'ready', updated_at = ? WHERE id = ?", done, p.id);
      });
    } catch (e) {
      this.db.transaction(() => {
        for (const p of planned) {
          if (this.vectors.getCollection(collection)) this.vectors.delete(collection, { documentId: p.id });
          this.db.run('DELETE FROM documents WHERE id = ?', p.id);
        }
      });
      throw e;
    }
    return { documents: planned.length, chunks: records.length, documentIds: planned.map((p) => p.id) };
  }

  remove(id: string): boolean {
    const doc = this.get(id);
    if (!doc) return false;
    // Stop an ingestion still in progress so it cannot write chunks for a document that no longer exists.
    this.aborts.get(id)?.abort(new EngineError('CANCELLED', 'Document was removed'));
    this.vectors.delete(doc.collection, { documentId: id });
    this.db.run('DELETE FROM documents WHERE id = ?', id);
    return true;
  }

  private async process(id: string, req: IngestRequest, title: string, cancel: AbortSignal): Promise<DocumentView> {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(30 * 60_000)]);
    try {
      const whole = await this.sections(req, title, signal);
      // A scanned page inside a readable PDF would otherwise go missing without a word.
      const unreadable = req.sections ? whole.flatMap((s) => (s.unit === 'page' && !s.text.trim() ? [s.page] : [])) : [];
      if (unreadable.length) this.db.run('UPDATE documents SET metadata = ? WHERE id = ?', json({ ...(req.metadata ?? {}), unreadablePages: unreadable }), id);
      const sections = req.sections ? whole.flatMap((s) => (s.unit === 'page' ? byTopic(s) : bySection(s))) : whole;
      const size = Math.min(Math.max(Math.trunc(req.chunkSize ?? 1000), 100), 8000);
      const overlap = Math.min(Math.max(Math.trunc(req.chunkOverlap ?? (req.sections ? 0 : Math.round(size * 0.15))), 0), size - 1);
      const chunks: { text: string; metadata: Record<string, unknown> }[] = [];
      for (const section of sections) {
        chunkText(section.text, { chunkSize: size, chunkOverlap: overlap }).forEach((text, i) => {
          chunks.push({
            // A cited passage is found by its title and section too, though its content is only its own words.
            text: req.sections ? [section.title, section.section, text].filter(Boolean).join('\n') : text,
            metadata: {
              content: text, title: section.title, source: section.url ?? section.source, documentId: id, chunk: req.sections ? chunks.length : i,
              ...(section.page !== undefined ? { page: section.page } : {}), ...(section.unit ? { unit: section.unit } : {}), ...(section.section ? { section: section.section } : {}), ...(req.metadata ?? {}),
            },
          });
        });
      }
      if (chunks.length === 0) throw new EngineError('BAD_PAYLOAD', 'No text could be extracted (scanned PDFs need OCR first)');
      const info = this.vectors.getCollection(req.collection)!;
      const ref: ModelRef = { ...(info.embeddingConnection ? { connection: info.embeddingConnection } : {}), ...(info.embeddingModel ? { model: info.embeddingModel } : {}) };
      const embedded = await embed(this.llm, ref, chunks.map((c) => c.text), signal);
      if (!info.embeddingModel && this.vectors.getCollection(req.collection)!.records === 0) {
        this.vectors.updateCollection(req.collection, { embeddingConnection: embedded.connectionId, embeddingModel: embedded.model });
      }
      // Removal may land while extraction or embedding is awaited; never write chunks after it.
      if (cancel.aborted || !this.get(id)) return this.get(id)!;
      this.vectors.upsert(req.collection, chunks.map((c, i) => ({ id: `${id}:${i}`, text: c.text, metadata: c.metadata, vector: embedded.vectors[i]!, documentId: id })));
      this.db.run("UPDATE documents SET status = 'ready', chunks = ?, error = NULL, updated_at = ? WHERE id = ?", chunks.length, new Date().toISOString(), id);
    } catch (e) {
      this.db.run("UPDATE documents SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", toEngineError(e).message, new Date().toISOString(), id);
    }
    return this.get(id)!;
  }

  private async sections(req: IngestRequest, title: string, signal: AbortSignal): Promise<Section[]> {
    switch (req.type) {
      case 'text':
        return [{ title, source: 'text', text: req.text! }];
      case 'file': {
        const file = await this.files.read(req.fileId!);
        const doc = await readDocument(file.bytes, { filename: file.name, mime: file.mime, headings: !!req.sections }, signal);
        if (doc.format === 'csv' && doc.rows) {
          return doc.rows.map((row, i) => ({ title, source: file.name, page: i + 1, unit: 'row' as const, text: Object.entries(row).map(([k, v]) => `${k}: ${String(v)}`).join('\n') }));
        }
        const unit = UNIT[doc.format];
        const pages = req.sections && unit === 'page' ? withoutRunningLines(doc.pages) : doc.pages;
        return pages.map((text, i) => ({ title, source: file.name, text, ...(doc.pages.length > 1 || unit === 'page' ? { page: i + 1 } : {}), ...(unit ? { unit } : {}) }));
      }
      case 'url': {
        const page = await scrapePage(req.url!, { fetch: this.fetchImpl, signal });
        return [{ title: req.title?.trim() || page.title || page.url, source: page.url, url: page.url, text: page.markdown }];
      }
      case 'crawl': {
        const pages = await crawl(req.url!, { fetch: this.fetchImpl, signal, limit: req.crawlLimit ?? 20, maxDepth: req.crawlDepth ?? 2 });
        return pages.map((p) => ({ title: p.title || p.url, source: p.url, url: p.url, text: p.markdown }));
      }
    }
  }
}

/** Drops a header or footer line that repeats on most pages, page numbers aside, so it is not quoted as part of a rule. */
function withoutRunningLines(pages: string[]): string[] {
  if (pages.length < 3) return pages;
  const key = (line: string | undefined) => (line ?? '').trim().replace(/\d+/g, '#');
  const split = pages.map((p) => p.trim().split('\n'));
  const repeated = (at: number) => {
    const counts = new Map<string, number>();
    for (const lines of split) if (lines.length > 2) counts.set(key(lines.at(at)), (counts.get(key(lines.at(at))) ?? 0) + 1);
    const [line, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    return line && count > pages.length / 2 ? line : undefined;
  };
  const [top, bottom] = [repeated(0), repeated(-1)];
  return split.map((lines) => lines.slice(top && key(lines[0]) === top ? 1 : 0, bottom && key(lines.at(-1)) === bottom ? -1 : undefined).join('\n'));
}

/**
 * Splits a PDF page before each line that reads like a heading, so a passage covers one topic. A PDF does not say which
 * lines are headings, so the line stays in the passage and is not claimed as a section.
 */
function byTopic(page: Section): Section[] {
  const lines = unwrapLines(page.text.replace(/\r\n?/g, '\n')).split('\n');
  const topics: string[][] = [[]];
  lines.forEach((line, i) => {
    const next = lines.slice(i + 1).find((l) => l.trim());
    const before = lines.slice(0, i).findLast((l) => l.trim());
    if (isHeading(line.trim()) && next && !isHeading(next.trim()) && (!before || /[.?!:;]["'”’)]?$/.test(before.trim()))) topics.push([]);
    topics.at(-1)!.push(line);
  });
  return topics.map((t) => ({ ...page, text: t.join('\n').trim() })).filter((s) => s.text);
}

/** Splits a section at its `#` headings. The heading becomes the passage's section; a lone top-level title does not. */
function bySection(whole: Section): Section[] {
  const out: Section[] = [];
  const trail: string[] = [];
  let lines: string[] = [];
  let fence = false;
  const flush = () => {
    const text = lines.join('\n').trim();
    const section = trail.filter(Boolean).join(' › ');
    if (text) out.push({ ...whole, text, ...(section ? { section } : {}) });
    lines = [];
  };
  const titles = whole.text.match(/^# .+$/gm) ?? [];
  for (const line of whole.text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = fence ? null : /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (!heading) {
      lines.push(line);
      continue;
    }
    flush();
    const level = heading[1]!.length;
    trail.length = level - 1;
    trail[level - 1] = level === 1 && titles.length === 1 ? '' : heading[2]!.replace(/[*`_]/g, '').trim().slice(0, 120);
  }
  flush();
  return out;
}

function view(r: Row): DocumentView {
  return {
    id: r.id, collection: r.collection, title: r.title, source: r.source, mime: r.mime, bytes: r.bytes, chunks: r.chunks,
    status: r.status as DocumentView['status'], error: r.error, metadata: parseJson(r.metadata, {}), createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
