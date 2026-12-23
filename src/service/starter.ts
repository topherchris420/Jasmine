import type { Jasmine } from '../app.ts';
import { EngineError } from '../errors.ts';
import { pullModel, STARTER_MODEL, STARTER_SEARCH_MODEL } from '../llm/ollama-pull.ts';
import type { ModelInfo } from '../llm/types.ts';
import { DEFAULT_BASE_URLS, type ModelConnection } from './connections.ts';
import { locate } from './model-diagnostics.ts';

/**
 * Jasmine ships without a model: each person brings one that runs on their own computer. This is the guided way to get
 * there. It says how far along they are, uses a model that is already installed, or downloads the free starter models
 * through Ollama. The download belongs to the runtime, so closing the page does not stop it.
 */

export interface StarterStatus {
  /** ready: answers work. choose: a model is installed but not in use. empty: Ollama runs without a model. load: LM Studio runs without one. absent: no model app answers. */
  state: 'ready' | 'choose' | 'empty' | 'load' | 'absent';
  hosted: boolean;
  /** What answers questions now (ready), or what was found. */
  server: { label: string; model: string | null; location: 'runtime' | 'private-network' | 'internet' } | null;
  /** Free models that would complete the setup. */
  offer: { id: string; does: 'write' | 'search'; gigabytes: number }[];
  download: { running: boolean; model: string; percent: number; error: string | null } | null;
}

const WRITER = { id: STARTER_MODEL, does: 'write' as const, gigabytes: 2.1 };
const SEARCHER = { id: STARTER_SEARCH_MODEL, does: 'search' as const, gigabytes: 0.3 };
const LM_STUDIO = 'http://127.0.0.1:1234/v1';
const same = (a: string, b: string) => a.replace(/:latest$/, '') === b.replace(/:latest$/, '');
const clean = (url: string) => url.replace(/\/+$/, '');

interface Found { label: string; kind: 'ollama' | 'openai'; baseUrl: string; ok: boolean; chat: ModelInfo[]; search: ModelInfo[] }

export class StarterModels {
  private readonly app: Jasmine;
  private readonly fetch: typeof globalThis.fetch;
  private download: StarterStatus['download'] = null;
  private controller: AbortController | null = null;

  constructor(app: Jasmine, options: { fetch?: typeof globalThis.fetch } = {}) {
    this.app = app;
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  async status(): Promise<StarterStatus> {
    const { hosted } = this.app.modelDiagnostics;
    const describe = (label: string, model: string | null, baseUrl: string) => ({ label, model, location: locate(baseUrl, hosted).id });
    const current = this.current();
    if (current) {
      const listing = await this.app.connections.probeSaved(current.id, 2500);
      const chat = listing.models.filter((m) => m.kind === 'chat');
      const model = current.chatModel ? chat.find((m) => same(m.id, current.chatModel!)) : chat[0];
      if (listing.ok && model) {
        const searches = listing.models.some((m) => m.kind === 'embedding') || !!this.app.connections.defaults().embedding;
        return { state: 'ready', hosted, server: describe(current.name, model.id, current.baseUrl!), offer: current.kind === 'ollama' && !searches ? [SEARCHER] : [], download: this.download };
      }
    }
    const found = await this.look();
    const state = found.some((f) => f.chat.length) ? 'choose' : found[0]!.ok ? 'empty' : found[1]!.ok ? 'load' : 'absent';
    const best = found.find((f) => f.chat.length) ?? found.find((f) => f.ok);
    return {
      state, hosted, server: best ? describe(best.label, best.chat[0]?.id ?? null, best.baseUrl) : null,
      offer: state === 'empty' || state === 'absent' ? [WRITER, ...(found[0]!.search.length ? [] : [SEARCHER])] : [], download: this.download,
    };
  }

  /** Answers with a model that is already installed on a server found by `status`. */
  async use(): Promise<StarterStatus> {
    const found = (await this.look()).find((f) => f.chat.length);
    if (!found) throw new EngineError('NOT_FOUND', 'No model was found. Start your model app and try again.');
    this.connect(found.kind, found.label, found.baseUrl, found.chat[0]!.id, found.search[0]?.id ?? null);
    return this.status();
  }

  /** Starts downloading what is missing. Returns at once; `status` reports progress. */
  async start(): Promise<StarterStatus> {
    if (this.download?.running) return this.status();
    const before = await this.status();
    const base = this.ollama();
    if (before.state === 'absent') throw new EngineError('NETWORK', 'Ollama isn’t running yet. Open it, then download the model.');
    if (!before.offer.length) throw new EngineError('CONFLICT', 'Nothing needs downloading.');
    if (this.download?.running) return this.status();
    const controller = new AbortController();
    this.controller = controller;
    this.download = { running: true, model: before.offer[0]!.id, percent: 0, error: null };
    void this.run(base, before.offer, controller.signal);
    return { ...before, download: this.download };
  }

  stop(): void {
    this.controller?.abort();
    this.controller = null;
    this.download = null;
  }

  private async run(base: string, models: StarterStatus['offer'], signal: AbortSignal): Promise<void> {
    const total = models.reduce((sum, m) => sum + m.gigabytes, 0);
    let before = 0;
    const report = (next: StarterStatus['download']) => { if (!signal.aborted) this.download = next; };
    try {
      for (const model of models) {
        const percent = (own: number) => Math.min(99, Math.floor(((before + (model.gigabytes * own) / 100) / total) * 100));
        report({ running: true, model: model.id, percent: percent(0), error: null });
        await pullModel(base, model.id, (own) => report({ running: true, model: model.id, percent: percent(own), error: null }), { signal, fetch: this.fetch });
        before += model.gigabytes;
      }
      if (signal.aborted) return;
      const [ollama] = await this.look();
      const kept = this.app.connections.list().find((c) => c.kind === 'ollama' && clean(c.baseUrl ?? '') === clean(base))?.chatModel;
      const chat = ollama!.chat.find((m) => same(m.id, models.some((x) => x.does === 'write') ? STARTER_MODEL : kept ?? '')) ?? ollama!.chat[0];
      const search = ollama!.search.find((m) => same(m.id, STARTER_SEARCH_MODEL)) ?? ollama!.search[0];
      if (!chat) throw new Error('Ollama finished, but does not list the model yet. Try again in a moment.');
      if (signal.aborted) return;
      this.connect('ollama', 'Ollama', base, chat.id, search?.id ?? null);
      report(null);
    } catch (error) {
      report({ running: false, model: this.download?.model ?? models[0]!.id, percent: this.download?.percent ?? 0, error: error instanceof Error ? error.message : String(error) });
    } finally {
      if (this.controller?.signal === signal) this.controller = null;
    }
  }

  /** The connection that answers now, if it is a model server. Demo responses don’t count as a model. */
  private current(): ModelConnection | undefined {
    const { chat } = this.app.connections.defaults();
    const connection = chat ? this.app.connections.get(chat) : undefined;
    return connection?.baseUrl ? connection : undefined;
  }

  private ollama(): string {
    return clean(this.app.connections.list().find((c) => c.kind === 'ollama')?.baseUrl ?? DEFAULT_BASE_URLS.ollama!);
  }

  /** Ollama first, then LM Studio, as the runtime sees them. */
  private look(): Promise<Found[]> {
    return Promise.all(([['Ollama', 'ollama', this.ollama()], ['LM Studio', 'openai', LM_STUDIO]] as const).map(async ([label, kind, baseUrl]) => {
      const listing = await this.app.connections.probe({ kind, baseUrl }, 1500);
      return { label, kind, baseUrl, ok: listing.ok, chat: listing.models.filter((m) => m.kind === 'chat'), search: listing.models.filter((m) => m.kind === 'embedding') };
    }));
  }

  private connect(kind: Found['kind'], name: string, baseUrl: string, chatModel: string, embeddingModel: string | null): void {
    const existing = this.app.connections.list().find((c) => c.kind === kind && clean(c.baseUrl ?? '') === clean(baseUrl));
    const saved = this.app.connections.upsert({ ...(existing ? { id: existing.id } : {}), name: existing?.name ?? name, kind, baseUrl, chatModel, embeddingModel: embeddingModel ?? existing?.embeddingModel ?? null });
    this.app.connections.setDefaults({ chat: saved.id, ...(embeddingModel ? { embedding: saved.id } : {}) });
  }
}
