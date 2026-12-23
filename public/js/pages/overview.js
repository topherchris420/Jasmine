import { api } from '../api.js';
import { blossom } from '../blossom.js';
import { describeModel, placeOfModel } from '../bring-model.js';
import { composer } from '../planner.js';
import { lifecycleBadge, triggerChip } from '../shared.js';
import { button, fill, h, icon, ms, num, timeAgo } from '../ui.js';
import { plant, trainVine, vineCanvas } from '../vine.js';
import { openCreate } from './flows.js';

const some = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
/* An open flower is a run that worked, a bud is one that didn't get there. The words say it too. */
const RUNS = { success: ['open', 'Worked'], running: ['working', 'Running'], failed: ['bud', 'Failed'], cancelled: ['bud', 'Stopped'], queued: ['working', 'Waiting'] };

export async function render(container, _params, { navigate, query }) {
  const overview = await api.get('/api/overview');
  const model = h('div', { class: 'home-model' });
  const steps = h('div', { class: 'home-steps' });
  const attention = h('div');
  const flowsBox = h('div');
  const vine = vineCanvas('home-vine');
  const runsVine = vineCanvas('vine-ink');
  const w = overview.week;
  const runs = overview.recent.slice(0, 6);
  const runList = h('ul', {}, runs.map((r) => {
    const [state, word] = RUNS[r.status] ?? ['bud', r.status];
    return h('li', {}, h('a', { href: `/logs/${r.id}`, 'data-link': '' }, blossom({ size: 62, state }),
      h('span', {}, h('strong', { dataset: { flow: r.flowId } }, r.flowId), h('small', {}, `${word} ${timeAgo(r.startedAt)}${r.durationMs ? `, in ${ms(r.durationMs)}` : ''}`))));
  }));

  container.append(h('div', { class: 'home-page' },
    h('section', { class: 'home-print print print-brushed-bottom', 'aria-labelledby': 'home-title' }, vine,
      h('h1', { id: 'home-title', class: 'display' }, 'What should ', h('span', {}, 'Jasmine do?')),
      h('div', { class: 'home-compose' }, composer({ navigate, initial: query?.get('describe') || undefined })),
      h('p', { class: 'home-ways' }, 'Or ', h('a', { href: '/ask', 'data-link': '' }, 'ask your handbook'), ', ', h('a', { href: '/templates', 'data-link': '' }, 'start from a template'), ', or ',
        h('button', { type: 'button', class: 'linkish', onClick: () => void openCreate(navigate, 'blank') }, 'open a blank canvas'), '.'),
      model),
    h('div', { class: 'page home-body' },
      steps,
      h('section', { class: 'home-runs', 'aria-labelledby': 'runs-title' },
        h('div', { class: 'home-title' }, h('h2', { id: 'runs-title', class: 'display' }, 'Lately'), runs.length ? h('a', { href: '/logs', 'data-link': '' }, 'See every run') : null),
        h('p', { class: 'home-week' }, week(w)),
        runs.length ? h('div', { class: 'on-vine' }, runsVine, runList) : null),
      h('section', { class: 'home-flows', 'aria-labelledby': 'flows-title' },
        h('div', { class: 'home-title' }, h('h2', { id: 'flows-title', class: 'display' }, 'Your workflows'), overview.flows ? h('a', { href: '/flows', 'data-link': '' }, overview.flows === 1 ? 'See it' : `See all ${overview.flows}`) : null),
        flowsBox, attention))));

  plant(vine, (width, height) => (width < 940 ? [] : [
    { d: `M${width * 0.9} ${height + 20}C${width * 0.84} ${height * 0.86} ${width * 0.99} ${height * 0.7} ${width * 0.91} ${height * 0.46}S${width * 0.99} ${height * 0.16} ${width * 0.95} -24`, width: 4, leaf: 1.15, step: 52, sprays: [{ at: 0.36, side: -1, open: 1, buds: 2, scale: 1.25 }, { at: 0.62, side: 1, open: 2, buds: 2, scale: 1.4 }, { at: 0.84, side: -1, open: 2, buds: 1, scale: 1.2 }] },
  ]), { seed: 9, now: true });
  if (runs.length) trainVine(runList, runsVine, { seed: 21 });

  // Slower checks (is the model answering?) fill in once the page is usable.
  let gone = false;
  void Promise.all([
    api.get('/api/flows').catch(() => []),
    api.get('/api/models').catch(() => []),
    api.get('/api/models/starter').catch(() => null),
    api.get('/api/alerts?unread=true&limit=50').catch(() => ({ events: [] })),
  ]).then(([flows, models, starter, alerts]) => {
    if (gone) return;
    const real = models.filter((m) => m.kind !== 'builtin' && m.kind !== 'mock');
    const answers = starter ? starter.state === 'ready' : real.some((m) => m.ok && m.models.some((x) => x.kind === 'chat'));
    for (const name of runList.querySelectorAll('[data-flow]')) name.textContent = flows.find((f) => f.id === name.dataset.flow)?.name ?? name.textContent;

    if (starter) {
      const view = describeModel(starter);
      fill(model, blossom({ size: 46, state: view.mark }), h('p', {}, answers ? [h('strong', {}, starter.server.model), ` answers ${placeOfModel(starter)}.`] : [h('strong', {}, view.title), starter.download?.running ? '' : ' Nothing can answer until there is one.']),
        h('a', { href: answers ? '/models' : '/setup', 'data-link': '', class: answers ? undefined : 'btn btn-primary' }, answers ? 'Change it' : starter.download?.running ? 'See the download' : 'Set up your model'));
    }

    const ran = overview.recent.some((r) => r.status === 'success') || (w.success ?? 0) > 0;
    const list = [
      { done: answers, label: 'Bring a model', href: '/setup' },
      { done: flows.length > 0, label: 'Make a workflow', href: '/templates' },
      { done: ran, label: 'Run it', href: flows[0] ? `/flows/${encodeURIComponent(flows[0].id)}?panel=test` : '/setup?path=explore' },
      { done: overview.deployed > 0, label: 'Put it to work', href: '/deployments' },
    ];
    const done = list.filter((s) => s.done).length;
    if (done < list.length) fill(steps, h('ol', { 'aria-label': `Getting going: ${done} of ${list.length} done` }, list.map((s) => h('li', { class: s.done ? 'done' : undefined }, blossom({ size: 40, state: s.done ? 'open' : 'bud' }), h('a', { href: s.href, 'data-link': '' }, s.label), h('small', {}, s.done ? 'Done' : 'Not yet')))));

    const items = [];
    for (const f of flows.filter((x) => x.lifecycle?.state === 'failed')) items.push({ kind: 'danger', icon: 'alert', title: `${f.name} needs attention`, detail: f.lifecycle.detail, href: f.lifecycle.runId ? `/logs/${f.lifecycle.runId}` : `/flows/${encodeURIComponent(f.id)}`, action: f.lifecycle.runId ? 'See what failed' : 'Open' });
    // The default model has its own line at the top of the page.
    for (const m of real.filter((x) => !x.ok && x.connection !== overview.defaults.chat)) items.push({ kind: 'warning', icon: 'wifiOff', title: `${m.name} isn’t answering`, detail: m.error, href: `/models?diagnose=${encodeURIComponent(m.connection)}`, action: 'Find out why' });
    if (alerts.events?.length) items.push({ kind: 'warning', icon: 'logs', title: some(alerts.events.length, 'unread alert'), detail: alerts.events[0]?.ruleName ? `Latest: ${alerts.events[0].ruleName}` : '', href: '/alerts', action: 'Review' });
    for (const f of flows.filter((x) => x.lifecycle?.state === 'deployed' && x.draftChanged)) items.push({ kind: 'info', icon: 'deploy', title: `${f.name} has changes that aren’t live`, detail: 'Callers get the live version until you deploy the draft.', href: `/flows/${encodeURIComponent(f.id)}`, action: 'Review' });
    fill(attention, items.length ? [h('h3', { class: 'attention-title' }, 'Needs a look'), h('div', { class: 'attention' }, items.slice(0, 8).map((i) => h('div', { class: ['attention-item', i.kind] }, h('span', { class: 'icon-wrap' }, icon(i.icon, 16)), h('div', { class: 'grow' }, h('strong', {}, i.title), i.detail ? h('div', { class: 'small muted', title: i.detail }, i.detail) : null), h('a', { href: i.href, 'data-link': '', class: 'btn btn-sm' }, i.action))))] : null);

    const recent = [...flows].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 5);
    fill(flowsBox, recent.length
      ? h('ul', { class: 'home-list' }, recent.map((f) => h('li', {}, h('a', { href: `/flows/${encodeURIComponent(f.id)}`, 'data-link': '' }, f.name), h('small', {}, triggerChip(f.trigger), `edited ${timeAgo(f.updatedAt)}`), lifecycleBadge(f))))
      : [h('p', { class: 'home-week' }, 'Nothing here yet. Describe a job above, or take a finished one and make it yours.'), button('Browse templates', { onClick: () => navigate('/templates') })]);
  });
  return () => { gone = true; };
}

/** The week in a sentence. */
function week(w) {
  if (!w.runs) return 'Nothing has run this week. Runs show up here the moment a workflow is tested or called.';
  const tokens = w.inputTokens + w.outputTokens;
  const worked = Math.round((w.successRate ?? 0) * 100);
  return [
    `${some(w.runs, 'run')} this week, ${w.runs === 1 ? (worked ? 'and it worked' : 'and it didn’t finish') : worked === 100 ? 'and every one worked' : worked === 0 ? 'and none finished' : `and ${worked}% of them worked`}.`,
    w.p50Ms && w.runs > 1 ? ` Half finished within ${ms(w.p50Ms)}.` : '',
    w.llmCalls ? ` Your model was asked ${w.llmCalls === 1 ? 'once' : `${num(w.llmCalls)} times`} and handled ${num(tokens)} tokens.` : '',
  ].join('');
}
