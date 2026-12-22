/**
 * The rules that keep an answer tied to its documents. Nothing here calls a model or touches storage: a model proposes
 * an outcome and quotes, and these functions decide what may be shown. A quote that is not in its passage is dropped,
 * an answer without a surviving quote is not shown, and two passages that give different figures for the same thing are
 * reported as a conflict whether or not the model noticed.
 */

export type Outcome = 'answered' | 'conflict' | 'not_found';

/** A retrieved piece of a document, exactly as indexed. */
export interface Passage {
  id: string;
  documentId: string | null;
  title: string;
  text: string;
  /** Only what the file really recorded; null when it has no pages, slides, rows or headings. */
  location: Location | null;
}

export interface Location {
  label: string;
  page?: number;
  unit?: 'page' | 'slide' | 'sheet' | 'row';
  section?: string;
}

export interface Citation {
  passageId: string;
  documentId: string | null;
  title: string;
  location: Location | null;
  /** The whole passage. `passage.slice(start, end)` is `quote`. */
  passage: string;
  quote: string;
  start: number;
  end: number;
}

/** What the model is asked to return. Everything in it is a claim to check. */
export interface ModelClaim {
  outcome?: unknown;
  answer?: unknown;
  quotes?: unknown;
}

export interface GroundedAnswer {
  outcome: Outcome;
  /** Why this outcome, for the interface and the run log. */
  reason: 'supported' | 'different_figures' | 'model_reported_conflict' | 'no_passages' | 'not_in_documents' | 'unverified';
  /** Empty unless the outcome is `answered`. */
  answer: string;
  /** `source` when the model's wording was replaced by the quoted text, because it did not say the same as the source. */
  wording: 'model' | 'source' | null;
  citations: Citation[];
  /** Quotes the model gave that are not in the passage it named. Counted, never shown as evidence. */
  rejectedQuotes: number;
}

/* ---------------- locating a quote ---------------- */

const SAME: Record<string, string> = { '‘': "'", '’': "'", '‚': "'", '′': "'", '“': '"', '”': '"', '„': '"', '″': '"', '–': '-', '—': '-', '‑': '-', '−': '-', '•': '-' };

/** Lowercase text with typographic variants, Markdown marks and runs of whitespace evened out, plus where each character came from. */
function normalize(text: string): { text: string; at: number[] } {
  let out = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let ch = SAME[text[i]!] ?? text[i]!;
    if (/[*`#_]/.test(ch)) continue;
    if (/\s/.test(ch)) {
      if (out === '' || out.endsWith(' ')) continue;
      ch = ' ';
    }
    // Lowercasing can change a character's length (İ); keep one entry per output character.
    for (const c of ch.toLowerCase()) {
      out += c;
      for (let k = 0; k < c.length; k++) at.push(i);
    }
  }
  return { text: out, at };
}

const MIN_QUOTE = 8;

/**
 * Finds `quote` in `passage` and widens it to whole sentences, so a cut such as “send a text message” from “Do not send
 * a text message” cannot be shown without its first two words. Returns undefined when the words are not there.
 */
export function locateQuote(passage: string, quote: string): { start: number; end: number } | undefined {
  const wanted = normalize(quote).text.replace(/^[\s"'.…-]+|[\s"'.…,;:-]+$/g, '');
  if (wanted.length < MIN_QUOTE) return undefined;
  const source = normalize(passage);
  const letter = /[\p{L}\p{N}]/u;
  for (let from = source.text.indexOf(wanted); from >= 0; from = source.text.indexOf(wanted, from + 1)) {
    const before = source.text[from - 1];
    const after = source.text[from + wanted.length];
    if ((before && letter.test(before) && letter.test(wanted[0]!)) || (after && letter.test(after) && letter.test(wanted.at(-1)!))) continue;
    const start = source.at[from]!;
    const end = source.at[from + wanted.length - 1]! + 1;
    const spans = sentences(passage).filter((s) => s.start < end && s.end > start);
    // A heading line that came along with the sentence under it is not part of the instruction.
    while (spans.length > 1 && isHeading(spans[0]!.text) && passage[spans[0]!.end] === '\n') spans.shift();
    return spans.length ? { start: spans[0]!.start, end: spans.at(-1)!.end } : { start, end };
  }
  return undefined;
}

/** A short line that starts like a title and does not end like a sentence. */
export const isHeading = (line: string) => line.split(/\s+/).length <= 6 && /^\p{Lu}/u.test(line) && !/[.?!:;,]["'”’)]?$/.test(line);

/* ---------------- sentences ---------------- */

/** Joins lines a PDF wrapped mid-sentence. Each newline becomes one space, so positions in the text do not move. */
export function unwrapLines(text: string): string {
  const lines = text.split('\n');
  const longest = Math.max(...lines.map((l) => l.length));
  if (longest < 50) return text;
  let out = lines[0]!;
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1]!;
    const line = lines[i]!;
    // A title after a finished sentence starts something new, however full the line above it is.
    const title = isHeading(line.trim()) && /[.?!:]["'”’)]?$/.test(prev.trim());
    const wrapped = !title && prev.trim() !== '' && line.trim() !== '' && prev.length >= longest * 0.6 && !/^\s*([-*•–]|\d+[.)])\s/.test(line);
    // A full line can still end a paragraph; a sentence that starts on the next line is safe to join either way.
    out += (wrapped ? ' ' : '\n') + line;
  }
  return out;
}

interface Span { start: number; end: number; text: string }

export function sentences(text: string): Span[] {
  const out: Span[] = [];
  const push = (start: number, end: number) => {
    while (start < end && /[\s]/.test(text[start]!)) start++;
    while (end > start && /[\s]/.test(text[end - 1]!)) end--;
    if (end > start) out.push({ start, end, text: text.slice(start, end) });
  };
  let start = 0;
  // A sentence ends at a line break, or at . ? ! followed by a space and a capital, digit or quote.
  for (const m of text.matchAll(/\n|[.?!]["'”’)]?(?=\s+["'“‘(]?[\p{Lu}\p{N}])/gu)) {
    const end = m.index + m[0].length;
    if (m[0] !== '\n' && /\b(?:e\.g|i\.e|approx|vs|no|mr|mrs|ms|dr|st|a\.m|p\.m)\.$/i.test(text.slice(start, end))) continue;
    push(start, end);
    start = end;
  }
  push(start, text.length);
  return out;
}

/* ---------------- figures ---------------- */

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const TENS: Record<string, number> = { thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const UNITS: Record<string, string> = {
  minute: 'minute', min: 'minute', hour: 'hour', hr: 'hour', day: 'day', night: 'night', week: 'week', month: 'month', year: 'year',
  percent: '%', '%': '%', dollar: '$', euro: '€', pound: '£', person: 'person', people: 'person', time: 'time', shift: 'shift',
  mile: 'mile', km: 'km', kg: 'kg', metre: 'metre', meter: 'metre', foot: 'foot', feet: 'foot', step: 'step', degree: 'degree',
};

export interface Figure { value: string; unit: string }

/** Amounts, durations, percentages and clock times. “one” is left out: it is usually not a number (“no one”, “one of”). */
export function figures(text: string): Figure[] {
  const out: Figure[] = [];
  const clean = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1');
  const words = [...NUMBER_WORDS.slice(2), ...Object.keys(TENS)].join('|');
  const pattern = new RegExp(`([$€£])\\s?(\\d+(?:\\.\\d+)?)|\\b(\\d{1,2}):(\\d{2})\\s*(am|pm|a\\.m|p\\.m)?|\\b(\\d+(?:\\.\\d+)?|${words})(?:\\s*(am|pm|a\\.m|p\\.m)\\b|(%)|[\\s-]+(?:(?:business|working|calendar|paid|unused|full|more|consecutive)\\s+)*([a-z]+))?`, 'g');
  for (const m of clean.matchAll(pattern)) {
    if (m[1]) out.push({ value: String(Number(m[2])), unit: m[1] });
    else if (m[3]) out.push(clock(Number(m[3]), Number(m[4]), m[5]));
    else {
      const word = m[6]!;
      const index = NUMBER_WORDS.indexOf(word);
      const value = index >= 0 ? index : TENS[word] ?? Number(word);
      if (m[7]) out.push(clock(value, 0, m[7]));
      else out.push({ value: String(value), unit: m[8] ? '%' : UNITS[(m[9] ?? '').replace(/s$/, '')] ?? UNITS[m[9] ?? ''] ?? '' });
    }
  }
  return out;
}

function clock(hour: number, minute: number, half: string | undefined): Figure {
  const pm = half?.startsWith('p');
  const h = half ? (hour % 12) + (pm ? 12 : 0) : hour;
  return { value: `${h}:${String(minute).padStart(2, '0')}`, unit: 'clock' };
}

/** Figures in `answer` that appear in none of `sources`. A unit difference alone (“30” for “30 days”) is not an invention. */
export function unsupportedFigures(answer: string, sources: string[]): Figure[] {
  const known = new Set(sources.flatMap(figures).map((f) => f.value));
  // List numbers and citation marks are layout, not claims.
  const stated = answer.replace(/^\s*\d+[.)]\s+/gm, '').replace(/\[\d+\]/g, '');
  return figures(stated).filter((f) => !known.has(f.value));
}

/* ---------------- disagreement ---------------- */

const STOP = new Set(('a an and any are as at be been before after but by can could do does did for from had has have he her his how i if in into is it its may me more must my no not of off on or our out she should so than that the their them then there they this to until up us was we were what when where which who will with within would you your each every least during while also only just get got').split(' '));

/** Content words cut to a rough stem, without figures or units, for “are these two sentences about the same thing?” */
export function topicWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}]+/gu) ?? []) {
    if (word.length < 3 || STOP.has(word) || NUMBER_WORDS.includes(word) || TENS[word] || UNITS[word] || UNITS[word.replace(/s$/, '')]) continue;
    out.add(stem(word));
  }
  return out;
}

const stem = (word: string) => (word.length > 4 ? word.replace(/(?:ies|ied)$/, 'y').replace(/(?:ing|ed|es|s|e)$/, '') : word);

const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;

/** Two sentences about the same thing that give different values for the same unit. */
export function disagree(a: string, b: string): boolean {
  const topicA = topicWords(a);
  const topicB = topicWords(b);
  const common = shared(topicA, topicB);
  if (common < 3 || common / Math.min(topicA.size, topicB.size) < 0.5) return false;
  const inA = figures(a).filter((f) => f.unit);
  const inB = figures(b).filter((f) => f.unit);
  return [...new Set(inA.map((f) => f.unit))].some((unit) => {
    const left = new Set(inA.filter((f) => f.unit === unit).map((f) => f.value));
    const right = inB.filter((f) => f.unit === unit).map((f) => f.value);
    return right.length > 0 && !right.some((value) => left.has(value));
  });
}

/* ---------------- the decision ---------------- */

const cite = (passage: Passage, span: { start: number; end: number }): Citation => ({
  passageId: passage.id, documentId: passage.documentId, title: passage.title, location: passage.location,
  passage: passage.text, quote: passage.text.slice(span.start, span.end), start: span.start, end: span.end,
});

const plain = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max) : '');

/** The quotes that are really there, widened to whole sentences, once each. */
function verified(claim: ModelClaim, passages: Passage[]): { citations: Citation[]; rejected: number } {
  const citations: Citation[] = [];
  let rejected = 0;
  for (const raw of Array.isArray(claim.quotes) ? claim.quotes.slice(0, 10) : []) {
    const { passage: number, quote } = (raw ?? {}) as { passage?: unknown; quote?: unknown };
    // Small models sometimes list every passage and leave the ones they did not use blank.
    if (typeof quote === 'string' && !quote.trim()) continue;
    // A quote copied word for word under the wrong number is still evidence, cited to the passage it is really in.
    const passage = typeof quote === 'string' ? [passages[Number(number) - 1], ...passages].find((p) => p && locateQuote(p.text, quote)) : undefined;
    const span = passage && locateQuote(passage.text, quote as string);
    if (!passage || !span) {
      rejected++;
      continue;
    }
    const next = cite(passage, span);
    // Overlapping chunks repeat sentences; the same words from the same document are one source.
    if (!citations.some((c) => (c.passageId === passage.id && c.start < span.end && c.end > span.start) || (c.documentId === next.documentId && c.title === next.title && c.quote === next.quote))) citations.push(next);
  }
  return { citations, rejected };
}

/** A quote and a sentence elsewhere in what the model was shown that give different figures for the same thing. */
function differentFigures(citations: Citation[], passages: Passage[]): [Citation, Citation] | undefined {
  for (const known of citations) {
    for (const passage of passages) {
      if (passage.id === known.passageId) continue;
      const other = sentences(passage.text).find((s) => disagree(known.quote, s.text));
      if (other) return [known, citations.find((c) => c.passageId === passage.id && c.start < other.end && c.end > other.start) ?? cite(passage, other)];
    }
  }
  return undefined;
}

/**
 * Two verified quotes on the same subject from different passages that figures alone cannot settle: the model called them
 * a conflict, or they come from different documents. Whether they contradict each other is worth a question of its own.
 */
export function possibleConflict(claim: ModelClaim, passages: Passage[]): [Citation, Citation] | undefined {
  if (claim.outcome === 'not_found') return undefined;
  const { citations } = verified(claim, passages);
  if (differentFigures(citations, passages)) return undefined;
  const from = (c: Citation) => (claim.outcome === 'conflict' ? c.passageId : `${c.documentId}\0${c.title}`);
  for (const [i, a] of citations.entries()) {
    const b = citations.slice(i + 1).find((c) => from(c) !== from(a) && shared(topicWords(c.quote), topicWords(a.quote)) >= 2);
    if (b) return [a, b];
  }
  return undefined;
}

/** The quotes the answer rests on, best first. One that adds nothing to what the answer says is not evidence for it. */
function supporting(answer: string, citations: Citation[]): Citation[] {
  const open = topicWords(answer);
  for (const { value, unit } of figures(answer)) open.add(`${value} ${unit}`);
  const rest = citations.map((citation) => ({ citation, words: new Set([...topicWords(citation.quote), ...figures(citation.quote).map((f) => `${f.value} ${f.unit}`)]) }));
  const kept: Citation[] = [];
  while (rest.length) {
    rest.sort((a, b) => shared(b.words, open) - shared(a.words, open));
    const best = rest.shift()!;
    if (kept.length && shared(best.words, open) < 2) break;
    kept.push(best.citation);
    for (const word of best.words) open.delete(word);
  }
  // Steps read in the order they were written.
  return citations.filter((c) => c.passageId === kept[0]!.passageId && kept.includes(c)).concat(kept.filter((c) => c.passageId !== kept[0]!.passageId));
}

/** Without an answer to go by: the passage nearest the question, with every quote taken from it. */
function closestTo(question: string, citations: Citation[]): Citation[] {
  const asked = topicWords(question);
  const score = (c: Citation) => shared(topicWords(`${c.location?.section ?? ''} ${c.passage}`), asked);
  const best = citations.reduce((a, b) => (score(b) > score(a) ? b : a));
  return citations.filter((c) => c.passageId === best.passageId);
}

const LIST_ITEM = /^\s*(?:[-*•–]|\d{1,2}[.)])\s+\S/;

/**
 * Steps are shown as written and in full. When quotes cover two or more items of a list, this returns the whole list with
 * the line that introduces it: a summary that drops step three of five is worse than no summary.
 */
function wholeList(question: string, citations: Citation[]): Citation | undefined {
  const near = closestTo(question, citations);
  const { passage } = near[0]!;
  const lines = passage.split('\n');
  let offset = 0;
  const spans = lines.map((text) => { const start = offset; offset += text.length + 1; return { text, start, end: start + text.length }; });
  const quoted = spans.filter((l) => LIST_ITEM.test(l.text) && near.some((c) => c.start < l.end && c.end > l.start));
  if (quoted.length < 2) return undefined;
  const inList = (l: { text: string } | undefined) => !!l && (LIST_ITEM.test(l.text) || !l.text.trim());
  let first = spans.indexOf(quoted[0]!);
  let last = spans.indexOf(quoted.at(-1)!);
  while (inList(spans[first - 1])) first--;
  while (inList(spans[last + 1])) last++;
  if (spans[first - 1] && !isHeading(spans[first - 1]!.text.trim())) first--;
  while (!spans[first]!.text.trim()) first++;
  while (!spans[last]!.text.trim()) last--;
  const [start, end] = [spans[first]!.start, spans[last]!.end];
  return { ...near[0]!, start, end, quote: passage.slice(start, end) };
}

/** “Yes” and “no” are not in any document, and are the word a small model most often gets wrong. */
const withoutVerdict = (answer: string) => answer.replace(/^(?:yes|no)\s*[,.;:–—-]\s*(\p{L})/iu, (_, first: string) => first.toUpperCase());

const NEGATION = /\b(?:not|never|no|cannot|without|don['’]t|can['’]t|mustn['’]t|won['’]t|isn['’]t|aren['’]t)\b/i;

/** True when the answer repeats something a quote forbids and leaves out the “not”. */
export function dropsNegation(answer: string, quotes: string[]): boolean {
  const claims = sentences(answer).filter((s) => !NEGATION.test(s.text)).map((s) => topicWords(s.text));
  return quotes.flatMap((q) => sentences(q)).some((s) => {
    const forbidden = /\b(?:do not|never|don['’]t|must not|may not|cannot|can['’]t)\b([^.;,:]*)/i.exec(s.text);
    const words = topicWords(forbidden?.[1] ?? '');
    return words.size >= 2 && claims.some((c) => shared(words, c) / words.size > 0.5);
  });
}

/** True when the answer says someone may do something and the sentence it comes from only says what they must do. */
export function addsPermission(answer: string, quotes: string[]): boolean {
  const allows = /\b(?:can|may|(?:is|are) (?:allowed|permitted|free) to)\b(?!\s+(?:not|only)\b)/i;
  const rules = quotes.flatMap((q) => sentences(q)).map((s) => ({ text: s.text, words: topicWords(s.text) }));
  return answer.split(/[.;]\s+/).filter((clause) => allows.test(clause)).some((clause) => {
    const words = topicWords(clause);
    const source = rules.reduce<(typeof rules)[number] | undefined>((best, r) => (!best || shared(r.words, words) > shared(best.words, words) ? r : best), undefined);
    return !!source && shared(source.words, words) >= 2 && !allows.test(source.text);
  });
}

/** True when a sentence of the answer is mostly about something the quotes do not mention. */
export function goesBeyond(answer: string, quotes: string[]): boolean {
  const known = topicWords(quotes.join('\n'));
  return sentences(answer).some((s) => {
    const words = topicWords(s.text);
    return words.size >= 4 && shared(words, known) / words.size < 0.35;
  });
}

/**
 * Turns a model's claim into something that can be shown. Passages are numbered from 1, in the order the model saw them.
 * `contradicts` is the reply to the question `possibleConflict` raised, if it raised one.
 */
export function judge(claim: ModelClaim, passages: Passage[], question = '', contradicts = false): GroundedAnswer {
  const none = (reason: GroundedAnswer['reason'], rejectedQuotes = 0): GroundedAnswer => ({ outcome: 'not_found', reason, answer: '', wording: null, citations: [], rejectedQuotes });
  if (!passages.length) return none('no_passages');
  if (claim.outcome === 'not_found') return none('not_in_documents');
  const { citations, rejected } = verified(claim, passages);
  if (!citations.length) return none('unverified', rejected);

  const clash = differentFigures(citations, passages);
  if (clash) return { outcome: 'conflict', reason: 'different_figures', answer: '', wording: null, citations: clash, rejectedQuotes: rejected };
  const pair = contradicts ? possibleConflict(claim, passages) : undefined;
  if (pair) return { outcome: 'conflict', reason: 'model_reported_conflict', answer: '', wording: null, citations: pair, rejectedQuotes: rejected };

  const list = wholeList(question, citations);
  if (list) return { outcome: 'answered', reason: 'supported', answer: list.quote, wording: 'source', citations: [list], rejectedQuotes: rejected };

  // A conflict that did not hold up is not an answer in the model's words either; the quotes speak for themselves.
  const answer = claim.outcome === 'conflict' ? '' : withoutVerdict(plain(claim.answer, 2000));
  const quotes = citations.map((c) => c.quote);
  const faithful = !!answer && !unsupportedFigures(answer, [...quotes, question]).length && !dropsNegation(answer, quotes) && !addsPermission(answer, quotes) && !goesBeyond(answer, [...quotes, question]);
  const best = faithful ? supporting(answer, citations) : closestTo(question, citations);
  return { outcome: 'answered', reason: 'supported', answer: faithful ? answer : best.map((c) => c.quote).join('\n'), wording: faithful ? 'model' : 'source', citations: best, rejectedQuotes: rejected };
}

/* ---------------- where a passage came from ---------------- */

/** A page or section reference from what ingestion recorded, or null. Older records did not say whether `page` was a page, slide or row. */
export function locationOf(metadata: Record<string, unknown>): Location | null {
  const section = typeof metadata['section'] === 'string' ? metadata['section'].trim() : '';
  const page = typeof metadata['page'] === 'number' && metadata['page'] > 0 ? metadata['page'] : undefined;
  const extension = /\.([a-z0-9]+)$/i.exec(String(metadata['source'] ?? ''))?.[1]?.toLowerCase();
  const recorded = metadata['unit'];
  const unit = recorded === 'page' || recorded === 'slide' || recorded === 'sheet' || recorded === 'row' ? recorded
    : extension === 'pdf' ? 'page' : extension === 'pptx' ? 'slide' : extension === 'xlsx' ? 'sheet' : extension === 'csv' ? 'row' : undefined;
  const at = page && unit ? `${unit[0]!.toUpperCase()}${unit.slice(1)} ${page}` : '';
  if (!at && !section) return null;
  return { label: [at, section].filter(Boolean).join(', '), ...(at ? { page: page!, unit: unit! } : {}), ...(section ? { section } : {}) };
}
