/** Downloads models through Ollama. No dependencies: “Start Jasmine” runs this before anything is installed. */

/** The free models Jasmine suggests to someone who has none: one writes answers, one finds passages by meaning. */
export const STARTER_MODEL = 'granite4:3b';
export const STARTER_SEARCH_MODEL = 'nomic-embed-text';

interface PullOptions { signal?: AbortSignal; fetch?: typeof globalThis.fetch }

/** Resolves when Ollama says the whole model is there, reporting whole percents on the way. */
export async function pullModel(base: string, model: string, onPercent?: (percent: number) => void, options: PullOptions = {}): Promise<void> {
  const res = await (options.fetch ?? fetch)(`${base.replace(/\/+$/, '')}/api/pull`, { method: 'POST', body: JSON.stringify({ model }), ...(options.signal ? { signal: options.signal } : {}) });
  if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}`);
  let rest = '';
  let done = false;
  const sizes = new Map<string, [number, number]>();
  const line = (text: string) => {
    if (!text.trim()) return;
    const event = JSON.parse(text) as { error?: string; status?: string; digest?: string; total?: number; completed?: number };
    if (event.error) throw new Error(event.error);
    if (event.total) {
      sizes.set(event.digest ?? '', [event.completed ?? 0, event.total]);
      const [got, total] = [...sizes.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
      onPercent?.(Math.floor((got / total) * 100));
    }
    if (event.status === 'success') done = true;
  };
  const decoder = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop()!;
    lines.forEach(line);
  }
  line(rest);
  if (!done) throw new Error('The download stopped before it finished');
}
