import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { routeAsk, trayCount, stateOf, groupTasks, needsYou, createDecisions } from '../src/tasks/tasks.mjs';
import { taskCard } from '../src/pages/task-card.mjs';
import { askBox } from '../src/pages/ask-box.mjs';
import { parseDraft, runKind } from '../src/run/run-kinds/reminder-draft.mjs';
import { createTasksWiring } from '../src/tasks/wiring.mjs';
import { tasksLink } from '../src/shell.mjs';

const ID = '20261218-090000-abcdef12';
const run = (over = {}) => ({ id: ID, kind: 'reminder-draft', label: 'Reminders: call the dentist', status: 'done', params: { text: 'x' }, createdAt: '2026-12-18T08:00:00.000Z', startedAt: '2026-12-18T08:00:00.000Z', endedAt: '2026-12-18T08:00:12.000Z', ...over });

test('router: tab and preset to a run kind, unknown tab, empty text', () => {
  assert.deepEqual(routeAsk({ tab: 'reminders', preset: 'add-reminder', text: ' dentist Friday ' }), { kind: 'reminder-draft', params: { text: 'dentist Friday' }, href: '/reminders' });
  assert.equal(routeAsk({ tab: 'reminders', text: 'pay rent on the 1st' }).kind, 'reminder-draft');
  assert.equal(routeAsk({ tab: 'nope', text: 'x' }).error, 'pick-tab');
  assert.equal(routeAsk({ tab: 'reminders', preset: 'bad', text: 'x' }).error, 'pick-tab');
  assert.equal(routeAsk({ tab: 'reminders', text: '  ' }).error, 'empty');
});

test('tray count: waiting, working and needs you count; done, failed, stopped and skipped do not', () => {
  const runs = [run({ id: 'a', status: 'queued' }), run({ id: 'b', status: 'running' }), run({ id: 'c' }), run({ id: 'd', kind: 'evaluate' }),
    run({ id: 'e', status: 'failed' }), run({ id: 'f', status: 'cancelled' }), run({ id: 'g', kind: 'evaluate', hasProposal: true })];
  assert.equal(trayCount(runs), 4);
  assert.equal(trayCount(runs, { c: 'skipped', g: 'applied' }), 2);
  assert.deepEqual(runs.map((r) => stateOf(r)), ['waiting', 'working', 'needs-you', 'done', 'failed', 'stopped', 'needs-you']);
  const g = groupTasks(runs, {}, { today: '2026-12-18' });
  assert.deepEqual([g.needs.length, g.working.length, g.today.length, g.earlier.length], [2, 2, 3, 0]);
  assert.equal(groupTasks(runs, {}, { today: '2026-12-18', tab: 'notes' }).needs.length, 0);
});

test('task card: key text for every state', () => {
  const ctx = { csrf: 't', decisions: {} };
  const t = (r, c = ctx) => taskCard(r, c).__html;
  assert.match(t(run({ status: 'queued', position: 2 })), /Waiting[\s\S]*Number 2 in line[\s\S]*\/tasks\/cancel\//);
  assert.match(t(run({ status: 'running' })), /Working[\s\S]*>Stop</);
  assert.match(t(run()), /Needs you[\s\S]*href="\/tasks\/confirm\/[^"]+"[\s\S]*\/tasks\/skip\//);
  assert.match(t(run(), { ...ctx, decisions: { [ID]: 'applied' } }), /Done[\s\S]*Open result/);
  assert.match(t(run({ status: 'failed', error: 'boom' }), { ...ctx, hint: { text: 'Claude is not signed in.' } }), /Failed[\s\S]*Claude is not signed in\.[\s\S]*Try again/);
  assert.match(t(run({ status: 'cancelled' })), /Stopped[\s\S]*Run again/);
  assert.match(t(run({ status: 'running' })), /aria-label="Stop: Reminders: call the dentist"/);
  assert.match(t(run()), /Time used: 12 s/);
});

test('ask box: field, preset button, notices', () => {
  const h = askBox('reminders', { csrf: 't', query: new URLSearchParams('ask=claude') }).__html;
  assert.match(h, /action="\/tasks\/ask"/);
  assert.match(h, /Ask Claude to\.\.\./);
  assert.match(h, /name="preset" value="add-reminder"/);
  assert.match(h, /href="\/getting-ready"/);
  assert.equal(askBox('nope', {}), '');
});

test('header link: count in words, number hidden from screen readers', () => {
  assert.match(tasksLink(3).__html, /aria-label="Tasks, 3 need attention"[\s\S]*aria-hidden="true">3</);
  assert.doesNotMatch(tasksLink(0).__html, /task-badge/);
});

test('reminder draft: good answer, junk, missing date', () => {
  assert.deepEqual(parseDraft('Sure: {"what":"Call the dentist","due":"2026-12-19","repeat":"weekly"}'), { what: 'Call the dentist', due: '2026-12-19', repeat: 'weekly' });
  assert.equal(parseDraft('{"what":"Pay | rent","due":"2027-01-01","repeat":"often"}').repeat, 'none');
  assert.equal(parseDraft('{"what":"Pay | rent","due":"2027-01-01"}').what, 'Pay rent');
  assert.match(parseDraft('no idea').error, /expected shape/);
  assert.match(parseDraft('{"what":"Call","due":""}').error, /date/);
  assert.match(parseDraft('{"what":"Call","due":"2026-02-30"}').error, /date/);
  assert.match(parseDraft('{"due":"2026-12-19"}').error, /what to remind/);
  const b = runKind.build({ text: 'call mum tomorrow' }, { today: '2026-12-18' });
  assert.equal(b.scope, 'noTools');
  assert.match(b.prompt, /Today is 2026-12-18/);
  assert.ok(runKind.build({ text: ' ' }, {}).error);
  assert.match(runKind.finalize('{"what":"Call","due":"2026-12-19","repeat":"none"}').artifacts['draft.json'], /2026-12-19/);
});

// A fake runs manager and a fake request, enough for the wiring.
function fakeRuns(list) {
  const started = [];
  return {
    started,
    list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, events: () => [], hint: () => null,
    readFile: (id, name) => (name === 'draft.json' ? '{"what":"Call the dentist","due":"2026-12-19","repeat":"none"}' : null),
    start: (kind, params) => { started.push([kind, params]); return { ok: true, run: { id: 'x' } }; },
    cancel: (id) => { started.push(['cancel', id]); return { ok: true }; },
  };
}
function fakePost(path, body, csrf = 'tok') {
  const buf = Buffer.from(`${body}&csrf=${csrf}`);
  const req = Readable.from([buf]);
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(buf.length), cookie: `lo_csrf=${csrf}` };
  req.socket = { localPort: 4000 };
  const out = {};
  const res = { writeHead: (s, h) => { out.status = s; out.headers = h; }, end: () => {}, setHeader() {} };
  return { req, res, out };
}
async function post(w, path, body) {
  const { req, res, out } = fakePost(path, body);
  let sent = null;
  await w.post(req, res, path, { csrf: 'tok', headers: {}, send: (s, t) => { sent = [s, t]; }, page: (s) => { out.status = s; } });
  return sent ? { status: sent[0], text: sent[1] } : { status: out.status, location: out.headers?.Location ?? out.headers?.location };
}

test('wiring: Ask starts a run; Claude not set up still keeps the words; Skip clears Needs you; apply adds the reminder once', async () => {
  const d = mkdtempSync(join(tmpdir(), 'tasks-'));
  const runs = fakeRuns([run()]);
  let ready = false;
  const w = createTasksWiring({ dataDir: d, stateDir: join(d, 'ui-state'), getRuns: () => runs, claudeReady: () => ready, today: () => '2026-12-18' });
  let r = await post(w, '/tasks/ask', 'tab=reminders&text=call+the+dentist+friday');
  assert.equal(r.location, '/tasks/confirm/x', 'the run stops before any program starts, and its page keeps the words');
  runs.started.length = 0;
  ready = true;
  r = await post(w, '/tasks/ask', 'tab=reminders&text=call+the+dentist+friday&preset=add-reminder');
  assert.equal(r.location, '/tasks/confirm/x', 'a reminder draft opens its own page: working, then the draft or a question');
  const [kind, { at, ...params }] = runs.started[0];
  assert.deepEqual([kind, params, at.date], ['reminder-draft', { text: 'call the dentist friday', links: [] }, '2026-12-18']);
  assert.equal((await post(w, '/tasks/ask', 'tab=zzz&text=x')).location, '/tasks?ask=pick');
  assert.equal(w.count(), 1);
  const shown = w.route(`/tasks/confirm/${ID}`).render({ csrf: 'tok', params: { runId: ID }, query: new URLSearchParams() }).body.__html;
  assert.match(shown, /Add this reminder\?[\s\S]*Call the dentist[\s\S]*Save only/);
  const boxes = `seen=${/name="seen" value="([0-9a-f]+)"/.exec(shown)[1]}&date=2026-12-19&what=Call+the+dentist&repeat=none&go=only`;
  assert.equal((await post(w, `/tasks/apply/${ID}`, boxes)).location, `/reminders?said=${ID}`);
  assert.match(readFileSync(join(d, 'reminders.md'), 'utf8'), /\| 2026-12-19 \| Call the dentist \| reminders \| Asked Claude \| open \|/);
  assert.deepEqual(await post(w, `/tasks/apply/${ID}`, boxes), { status: 200, location: undefined }, 'already saved: a page that says so, nothing twice');
  assert.equal(readFileSync(join(d, 'reminders.md'), 'utf8').match(/Call the dentist/g).length, 1);
  assert.equal(w.count(), 0);
  assert.equal(needsYou(run(), w.decisions.all()), false);
});

test('wiring: Skip clears Needs you, list page and empty state', async () => {
  const d = mkdtempSync(join(tmpdir(), 'tasks-'));
  const runs = fakeRuns([run(), run({ id: '20261218-090001-abcdef13', status: 'running' })]);
  const w = createTasksWiring({ dataDir: d, stateDir: join(d, 'ui-state'), getRuns: () => runs, today: () => '2026-12-18' });
  assert.equal(w.count(), 2);
  const list = w.route('/tasks').render({ csrf: 'tok', query: new URLSearchParams(), today: '2026-12-18' }).body.__html;
  assert.match(list, /Needs you \(1\)[\s\S]*Working \(1\)/);
  assert.equal((await post(w, `/tasks/skip/${ID}`, '')).location, '/tasks');
  assert.equal(w.count(), 1);
  assert.deepEqual(createDecisions(join(d, 'ui-state')).all(), { [ID]: 'skipped' });
  const empty = createTasksWiring({ dataDir: d, stateDir: join(d, 'none'), getRuns: () => fakeRuns([]) }).route('/tasks').render({ query: new URLSearchParams(), today: '2026-12-18' }).body.__html;
  assert.match(empty, /No tasks yet\.[\s\S]*Ask Claude from any tab\./);
});
