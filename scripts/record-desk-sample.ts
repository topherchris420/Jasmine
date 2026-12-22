/**
 * Records the no-account sample: asks a running model the sample questions through the real answer desk workflow and
 * writes what came back to public/sample/desk.json. Answers are saved as returned; nothing is edited by hand.
 *
 *   node scripts/record-desk-sample.ts --url http://127.0.0.1:8080/v1 --model LFM3-1.7B --label "LFM3 1.7B, running locally"
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Jasmine } from '../src/app.ts';
import { SAMPLE_DOCUMENTS } from '../src/service/desk.ts';
import type { GroundedAnswer, Passage } from '../src/service/evidence.ts';

const QUESTIONS = [
  'I’m sick and I’m on shift tomorrow morning. What do I do?',
  'How long do I have to submit an expense claim?',
  'How much parental leave do I get?',
  'What do I do when I close the shop?',
  'I cut my hand at work. What do I do?',
  'Can I use my phone on the shop floor?',
];

const { values } = parseArgs({ options: { url: { type: 'string' }, model: { type: 'string' }, label: { type: 'string' }, kind: { type: 'string', default: 'openai' } } });
if (!values.url || !values.model) throw new Error('Pass --url and --model');

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'jasmine-record-'));
const app = await Jasmine.create({ dataDir, inMemory: true, env: {}, probeModels: false, scheduler: false, seed: false });
try {
  app.connections.upsert({ id: 'recorder', name: 'Recorder', kind: values.kind === 'ollama' ? 'ollama' : 'openai', baseUrl: values.url, chatModel: values.model });
  app.connections.setDefaults({ chat: 'recorder' });
  await app.desk.addSample();
  // Ids are random in a workspace; the sample gets short, stable ones.
  const documents = SAMPLE_DOCUMENTS.map(({ file, title }, d) => {
    const id = app.desk.documents().find((x) => x.title === title)!.id;
    const read = app.desk.read(id);
    return { id: `d${d + 1}`, title, original: `/sample/${file}`, was: id, passages: read.passages.map((p, i) => ({ id: `d${d + 1}-${i + 1}`, was: p.id, text: p.text, location: p.location })) };
  });
  const doc = new Map(documents.map((d) => [d.was, d.id]));
  const passage = new Map(documents.flatMap((d) => d.passages.map((p) => [p.was, p.id] as const)));
  const answers = [];
  for (const question of QUESTIONS) {
    const run = await app.runs.wait(await app.desk.ask(question, app.desk.hosts()));
    if (run.error) throw new Error(`${question}: ${run.error.message}`);
    const a = (run.output as { answer: GroundedAnswer & { closest: Passage[]; considered: Passage[] } }).answer;
    console.log(`${a.outcome.padEnd(10)} ${run.timeTakenInSeconds}s  ${question}\n           ${a.answer || a.citations.map((c) => c.quote).join(' / ')}`);
    answers.push({
      question, outcome: a.outcome, reason: a.reason, answer: a.answer, wording: a.wording, rejectedQuotes: a.rejectedQuotes,
      citations: a.citations.map(({ passage: _text, ...c }) => ({ ...c, passageId: passage.get(c.passageId)!, documentId: doc.get(c.documentId!)! })),
      closest: a.closest.map((p) => passage.get(p.id)!), considered: a.considered.map((p) => passage.get(p.id)!), seconds: run.timeTakenInSeconds,
    });
  }
  const strip = documents.map(({ was: _d, passages, ...d }) => ({ ...d, passages: passages.map(({ was: _p, ...p }) => p) }));
  const recorded = { model: values.label ?? values.model, date: new Date().toISOString().slice(0, 10) };
  await writeFile(new URL('../public/sample/desk.json', import.meta.url), `${JSON.stringify({ recorded, documents: strip, answers }, null, 1)}\n`);
} finally {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}
