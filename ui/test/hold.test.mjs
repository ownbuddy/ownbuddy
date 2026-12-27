// The hold while a backup is put back: posts are refused, nothing starts, nothing in the data folder changes, and the
// hold is always let go again. Made-up data in temp folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { startApp, get, withCv } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { createHold } from '../src/run/hold.mjs';
import { held, HELD, holdWrites } from '../src/run/hold-state.mjs';
import { isWriteBusy, runWrite, runWriteSequence } from '../src/run/exec.mjs';
import { DEFINITIONS, DRAFT_NAMES } from '../src/actions/registry.mjs';
import { NOTE_ACTIONS } from '../src/actions/notes.mjs';
import { actions as updateActions, lastResult, updating } from '../src/actions/update.mjs';
import { createAlerts } from '../src/tasks/alerts.mjs';
import { beginJob } from '../../job-search/lib/own-job.mjs';
import { kindOf } from '../../scripts/care/kinds.mjs';

const TOKEN = 'h'.repeat(64);
const RUN = '20260101-010101-0000000a';
const FILLED = {
  contact: { full_name: 'Alex Example', email: 'alex@example.invalid', phone: '+491512345678', city: 'Berlin', country: 'Germany', linkedin: 'https://www.linkedin.com/in/alex-example/', github: '', portfolio_url: '' },
  rights: { authorized_in: ['Germany'], visa_status: 'EU citizen', needs_sponsorship: false },
  availability: { notice_period: '3 months', earliest_start: '2027-02-01' },
  pay: { target_range: '85000-100000', currency: 'EUR', current: '' },
  where: { work_modes: ['remote'], cities: [], willing_to_relocate: false },
  languages: ['English C2'],
  targets: { roles: ['Engineer'], seniority: 'senior', avoid_industries: [] },
  answers: { heard_about_us: '', driving_licence: '', travel: '', eeo_default: '' },
  cover: { tone: '' },
};
const READY = { claudeFound: true, claudeState: { state: 'ok' }, cvExists: true, doctor: { missing: [], unpersonalized: [] }, apply: FILLED, example: [], portalsExists: false, rulesExist: false };

function put(dir, rel, text = `made up ${rel}\n`) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}
const hold = (dataDir) => put(dataDir, '.restore/hold', '');
const unhold = (dataDir) => rmSync(join(dataDir, '.restore'), { recursive: true, force: true });

// Every file a restore would replace, with its content: a change in any of them would spoil it.
function snapshot(dataDir) {
  const out = {};
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else {
        const rel = relative(dataDir, path).split('\\').join('/');
        if (kindOf(rel) === 'copy') out[rel] = createHash('sha256').update(readFileSync(path)).digest('hex');
      }
    }
  };
  walk(dataDir);
  return out;
}

function world(t) {
  const f = makeFakeRoot();
  withCv(f.dataDir);
  t.after(() => { holdWrites(false); rmSync(f.root, { recursive: true, force: true, maxRetries: 10 }); });
  return f;
}

async function start(t, f, opts = {}) {
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, csrfToken: TOKEN, ...opts });
  t.after(() => app.close());
  return app;
}

function post(port, path, body = '', headers = {}) {
  return new Promise((ok, fail) => {
    const b = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`, Cookie: `lo_csrf=${TOKEN}`,
      'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(b), ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', fail);
    req.end(b);
  });
}

const ID = '0'.repeat(8);
const POSTS = [
  ...Object.keys(DEFINITIONS).map((n) => `/career/do/${n}`), ...DRAFT_NAMES.map((n) => `/career/draft/${n}`), `/career/confirm/${ID}`,
  ...Object.keys(NOTE_ACTIONS).map((n) => `/notes/do/${n}`), `/notes/confirm/${ID}-0000-0000-0000-${ID}0000`, '/notes/made-up/ask',
  '/tasks/ask', '/tasks/today', `/tasks/retry/${RUN}`, `/tasks/cancel/${RUN}`, `/tasks/apply/${RUN}`, `/tasks/claude/${RUN}`,
  '/reminders/new', '/letters/new', '/letters/upload', '/people/new', '/learn/new', '/expenses/new', '/speak/fill', '/report',
  '/career/applications/1/calendar', '/reminders/made-up/calendar', '/nothing/here',
];

test('every post is refused while a hold stands, and no action runs', async (t) => {
  const f = world(t);
  let ran = 0;
  const spy = () => { ran += 1; return { redirect: '/' }; };
  const app = await start(t, f, { actions: Object.fromEntries(Object.keys(DEFINITIONS).map((n) => [n, spy])), drafts: Object.fromEntries(DRAFT_NAMES.map((n) => [n, spy])), confirmPlan: spy });
  hold(f.dataDir);
  const before = snapshot(f.dataDir);
  for (const path of POSTS.filter((p) => p !== '/career/do/restore-stop')) { // Stop on the restore itself is let through
    const r = await post(app.port, path, 'text=made+up&what=made+up');
    assert.equal(r.status, 409, path);
    assert.equal(r.body, HELD, path);
  }
  const speak = await post(app.port, '/speak/record');
  assert.deepEqual([speak.status, JSON.parse(speak.body)], [409, { error: HELD }]);
  assert.equal(ran, 0);
  assert.deepEqual(snapshot(f.dataDir), before);
  unhold(f.dataDir);
  assert.equal((await post(app.port, '/career/do/look-set', 'look=classic')).status, 303, 'without a hold nothing changes');
  assert.equal(ran, 1);
});

test('the refusal is a whole page in both looks, readable without JavaScript', async (t) => {
  for (const look of ['classic', 'route']) {
    const f = world(t);
    const app = await start(t, f, { look });
    hold(f.dataDir);
    const r = await post(app.port, '/reminders/new', 'what=x', { Accept: 'text/html' });
    assert.equal(r.status, 409);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.match(r.body, /<p role="alert">Your files are being put back\. Wait for that to finish\.<\/p>/);
  }
});

const PAGES = ['/', '/career', '/career/applications', '/career/applications/1', '/career/inbox', '/career/compare', '/career/selection', '/career/actions', '/career/follow-ups', '/career/history',
  '/career/runs', `/career/runs/${RUN}`, '/career/settings', '/career/cv', '/career/scan', '/career/scan?tab=scheduled', '/career/apply-helper', '/career/analytics', '/career/portals', '/career/one-click', '/career/documents',
  '/career/design', '/career/assistant', '/career/skills', '/career/pitch', '/notes', '/getting-ready', '/sign-in', '/settings', '/settings/jobs', '/settings/backups', '/reminders', '/project',
  '/tasks', `/tasks/confirm/${RUN}`, '/tasks/count', `/speak/status/${RUN}`, '/letters', '/letters/new', '/people', '/people/new', '/people/birthdays', '/learn', '/learn/new', '/learn/review', '/expenses', '/expenses/new',
  '/expenses/bills', '/expenses/owed', `/expenses/ask/${RUN}`, '/report', '/career/applications.csv', '/reminders/made-up', '/?probe=1'];

test('starting the app and opening every page under a hold changes nothing a restore replaces', async (t) => {
  for (const look of ['classic', 'route']) {
    const f = world(t);
    put(f.dataDir, 'reminders.md', '# Reminders\n\n## Open\n\n| Due | What | Repeat | Module |\n|---|---|---|---|\n| 2026-01-02 | made up | | other |\n');
    put(f.dataDir, 'ui-state/settings.json', JSON.stringify({ morning: { on: true, hour: 0 }, backup: { weekly: true } }));
    put(f.dataDir, `ui-state/runs/${RUN}/meta.json`, JSON.stringify({ id: RUN, kind: 'reminder-draft', status: 'running', params: {} }));
    put(f.dataDir, `ui-state/runs/${RUN}/result.json`, '{}');
    put(f.dataDir, 'ui-state/speak/speak-0a0a0a0a0a0a.webm', 'sound');
    utimesSync(join(f.dataDir, 'ui-state/speak/speak-0a0a0a0a0a0a.webm'), new Date(0), new Date(0)); // old: a sweep would take it
    hold(f.dataDir);
    const before = snapshot(f.dataDir);
    const app = await start(t, f, { look, gettingReadyFacts: async () => READY });
    for (const path of PAGES) assert.ok((await get(app.port, path)).status < 500, path);
    assert.deepEqual(snapshot(f.dataDir), before, look);
    unhold(f.dataDir);
    await get(app.port, '/'); // the same visit without a hold notes "You are ready": the check above can see a write
    assert.match(readFileSync(join(f.dataDir, 'ui-state', 'settings.json'), 'utf8'), /readyShownAt/);
  }
});

test('no exchange rate is fetched or written while a hold stands', async (t) => {
  const f = world(t);
  let asked = 0;
  const runs = {
    get: () => ({ id: RUN, kind: 'expense-ask', status: 'done', params: {} }),
    readFile: () => JSON.stringify({ title: 'made up', rows: [{ date: '2026-01-02', cents: 100, currency: 'USD', merchant: 'made up' }] }),
    list: () => [], events: () => [], hint: () => null,
  };
  const app = await start(t, f, { runs, fetchRates: async () => { asked += 1; return ''; } });
  hold(f.dataDir);
  await get(app.port, `/expenses/ask/${RUN}`);
  assert.equal(asked, 0);
  unhold(f.dataDir);
  await get(app.port, `/expenses/ask/${RUN}`);
  assert.equal(asked, 1);
});

test('script writes: the hold refuses, the short wait for requests under way does not', async (t) => {
  const f = world(t);
  const opts = { jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kind: 'setStatus', params: { num: 1, status: 'Applied' } };
  const refused = async () => {
    const one = await runWrite(opts);
    const many = await runWriteSequence([{ kind: opts.kind, params: opts.params }], opts);
    assert.deepEqual([one.busy, one.message, many.busy, many.failed.message], [true, HELD, true, HELD]);
  };
  hold(f.dataDir);
  await refused(); // a second server: only the file tells it
  holdWrites('drain');
  assert.equal(isWriteBusy(), false);
  assert.equal((await runWrite(opts)).busy, undefined);
  holdWrites(true);
  unhold(f.dataDir);
  assert.equal(isWriteBusy(), true);
  await refused();
  holdWrites(false);
  assert.equal(isWriteBusy(), false);
  assert.equal((await runWrite(opts)).busy, undefined);
});

const fakeKind = (name, more = {}) => ({ name, lane: 'scan', timeoutMs: 20000, build: () => ({ program: 'node', key: 'scanAtsFull', args: ['--x'], label: 'made up' }), finalize: () => ({}), ...more });

function manager(f, more = {}) {
  const waiting = new Map();
  const runs = createRuns({
    stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, killGraceMs: 200,
    kinds: { ...RUN_KINDS, made: fakeKind('made'), restore: fakeKind('restore', more.restore) },
    onSettled: (r) => { more.onSettled?.(r); waiting.get(r.id)?.(r); },
  });
  const settled = (id) => new Promise((done) => {
    const r = runs.get(id);
    if (['queued', 'running'].includes(r.status)) waiting.set(id, done); else done(r);
  });
  return { runs, settled };
}

test('under a hold only a restore run starts: every other kind is refused', async (t) => {
  const f = world(t);
  const { runs, settled } = manager(f);
  t.after(() => runs.shutdown());
  hold(f.dataDir);
  for (const kind of [...Object.keys(RUN_KINDS).filter((k) => k !== 'restore'), 'made']) {
    assert.deepEqual(runs.start(kind, {}), { ok: false, error: HELD, held: true }, kind);
  }
  assert.deepEqual(runs.list(), []);
  const r = runs.start('restore', {});
  assert.equal(r.ok, true, r.error);
  assert.equal((await settled(r.run.id)).status, 'done');
});

test('a queued run waits for the hold to go; a server started under a hold rewrites no old run', async (t) => {
  const f = world(t);
  f.setMode('delay');
  const { runs, settled } = manager(f);
  t.after(() => runs.shutdown());
  const first = runs.start('made', {}).run;
  const second = runs.start('made', {}).run;
  hold(f.dataDir);
  await settled(first.id);
  assert.equal(runs.get(second.id).status, 'queued');
  const meta = join(f.dataDir, 'ui-state', 'runs', second.id, 'meta.json');
  const before = readFileSync(meta, 'utf8');
  const other = manager(f);
  assert.equal(other.runs.get(second.id).status, 'interrupted');
  assert.equal(readFileSync(meta, 'utf8'), before);
  unhold(f.dataDir);
  runs.resume();
  assert.equal((await settled(second.id)).status, 'done');
});

test('the jobs and the app mean the same file by the hold', (t) => {
  const f = world(t);
  const env = { OWNBUDDY_DATA_DIR: f.dataDir };
  hold(f.dataDir);
  assert.equal(held(f.dataDir), true);
  assert.equal(beginJob('workable-watch', { env }), false);
  unhold(f.dataDir);
  assert.equal(held(f.dataDir), false);
});

const gate = (f, more = {}) => createHold({ dataDir: f.dataDir, getRuns: () => more.runs ?? null, care: more.care, signIn: more.signIn, waitMs: more.waitMs ?? 5000, alive: more.alive });
const free = (f) => { assert.equal(existsSync(join(f.dataDir, '.restore')), false); assert.equal(isWriteBusy(), false); };

test('take and release; old files after a swap are never removed', async (t) => {
  const f = world(t);
  const g = gate(f);
  const h = await g.take();
  assert.equal(h.ok, true);
  assert.deepEqual([g.on(), isWriteBusy()], [true, true]);
  assert.deepEqual(await g.take(), { ok: false, why: 'held' });
  h.release();
  free(f);
  h.release(); // twice is harmless
  const again = await g.take();
  h.release(); // an older hold lets nothing go
  assert.equal(g.on(), true);
  put(f.dataDir, '.restore/old/reminders.md');
  again.release();
  assert.equal(existsSync(join(f.dataDir, '.restore', 'old', 'reminders.md')), true);
  assert.equal(isWriteBusy(), false);
});

test('a hold that was there already is left alone', async (t) => {
  const f = world(t);
  hold(f.dataDir);
  assert.deepEqual(await gate(f).take(), { ok: false, why: 'held' });
  assert.equal(held(f.dataDir), true);
});

test('work that is going on: not now, and nothing stays held', async (t) => {
  const f = world(t);
  const running = { list: () => [{ status: 'running' }] };
  for (const [why, more] of [['task', { runs: running }], ['backup', { care: { busy: () => true } }], ['signin', { signIn: { get: () => ({ phase: 'waiting' }) } }],
    ['failed', { runs: { list: () => { throw new Error('made up'); } } }]]) {
    assert.deepEqual(await gate(f, more).take(), { ok: false, why }, why);
    free(f);
  }
  updating.value = true;
  t.after(() => { updating.value = false; });
  assert.deepEqual(await gate(f).take(), { ok: false, why: 'update' });
  updating.value = false;
  free(f);
  const mark = { pid: 4242, start: new Date().toISOString() };
  put(f.dataDir, 'ui-state/jobs/workable-watch.json', JSON.stringify(mark));
  assert.deepEqual(await gate(f, { alive: () => true }).take(), { ok: false, why: 'job' });
  free(f);
  for (const [m, alive] of [[mark, false], [{ ...mark, end: mark.start }, true], [{ ...mark, start: '2020-01-01T00:00:00Z' }, true]]) {
    put(f.dataDir, 'ui-state/jobs/workable-watch.json', JSON.stringify(m));
    const h = await gate(f, { alive: () => alive }).take();
    assert.equal(h.ok, true);
    h.release();
  }
});

test('a request under way finishes, with its write, before the hold counts as in place', async (t) => {
  const f = world(t);
  let arrived;
  let go;
  const here = new Promise((ok) => { arrived = ok; });
  const wait = new Promise((ok) => { go = ok; });
  const got = {};
  const app = await start(t, f, { actions: {
    'look-set': async (ctx) => {
      arrived();
      await wait;
      got.write = await runWrite({ jobSearchDir: f.jobSearchDir, dataDir: ctx.dataDir, kind: 'setStatus', params: { num: 1, status: 'Applied' } });
      return { redirect: '/' };
    },
    'morning-set': async (ctx) => {
      const taking = ctx.hold.take({ inside: true });
      got.during = await post(app.port, '/career/do/look-set');
      got.locked = isWriteBusy();
      go();
      got.hold = await taking;
      got.after = isWriteBusy();
      got.hold.release();
      return { redirect: '/' };
    },
  } });
  const slow = post(app.port, '/career/do/look-set');
  await here;
  await post(app.port, '/career/do/morning-set');
  assert.equal((await slow).status, 303);
  assert.equal(got.write.busy, undefined);
  assert.deepEqual([got.during.status, got.locked, got.hold.ok, got.after], [409, false, true, true]);
  free(f);
});

test('a request that never ends does not hold the app for ever', async (t) => {
  const f = world(t);
  const g = gate(f, { waitMs: 20 });
  let end;
  const hanging = g.wrap(() => new Promise((ok) => { end = ok; }))({}, {});
  assert.deepEqual(await g.take(), { ok: false, why: 'requests' });
  free(f);
  end();
  await hanging;
  const h = await g.take();
  assert.equal(h.ok, true);
  h.release();
});

// One restore run under a hold, to its end. Gives the run and whether the hold still stands.
async function restore(t, f, { mode = 'ok', done, kind = {}, cancel = false } = {}) {
  f.setMode(mode);
  let g;
  const m = manager(f, { restore: kind, onSettled: (r) => g.onSettled(r) });
  t.after(() => m.runs.shutdown());
  g = gate(f, { runs: m.runs });
  const h = await g.take({ done });
  assert.equal(h.ok, true);
  const s = m.runs.start('restore', {});
  assert.equal(s.ok, true, s.error);
  if (cancel) m.runs.cancel(s.run.id);
  const run = await m.settled(s.run.id);
  await new Promise((ok) => setImmediate(ok)); // done() is called just after
  return { status: run.status, held: g.on(), release: h.release };
}

test('the restore run lets the hold go when it fails, is cancelled, is killed or has no next step', async (t) => {
  for (const [name, options, status] of [
    ['failed', { mode: 'fail', done: () => {} }, 'failed'], ['cancelled', { mode: 'slow', cancel: true, done: () => {} }, 'cancelled'],
    ['killed', { mode: 'stubborn', kind: { timeoutMs: 100 }, done: () => {} }, 'failed'], ['cannot be prepared', { kind: { build: () => { throw new Error('made up'); } }, done: () => {} }, 'failed'],
    ['no next step', {}, 'done'], ['next step throws', { done: () => { throw new Error('made up'); } }, 'done'],
    ['next step rejects', { done: async () => { throw new Error('made up'); } }, 'done'],
  ]) {
    const f = world(t);
    const r = await restore(t, f, options);
    assert.deepEqual([r.status, r.held], [status, false], name);
    free(f);
  }
});

test('after a good restore run the hold stays for the new start of the app', async (t) => {
  const f = world(t);
  let saw;
  const r = await restore(t, f, { done: (run) => { saw = run.kind; } });
  assert.deepEqual([r.status, r.held, saw], ['done', true, 'restore']);
  r.release(); // a finally of the caller changes nothing
  assert.equal(held(f.dataDir), true);
});

test('no update while a hold stands', async (t) => {
  const f = world(t);
  hold(f.dataDir);
  let ran = 0;
  const ctx = { rootDir: f.root, dataDir: f.dataDir, runUpdater: async () => { ran += 1; return { ok: true }; } };
  for (const name of ['update-now', 'update-undo']) {
    lastResult.value = null;
    await updateActions[name].runDirect({}, ctx);
    assert.equal(lastResult.value.reason, HELD);
  }
  await assert.rejects(updateActions['update-connect'].confirmed({}, ctx), { status: 409 });
  assert.equal(ran, 0);
  lastResult.value = null;
});

test('no Mac alert is noted or shown while a hold stands', async (t) => {
  const f = world(t);
  const shown = [];
  const alerts = createAlerts({ dataDir: f.dataDir, wait: 1, send: (a) => shown.push(a) });
  hold(f.dataDir);
  alerts.notify('made-up', 'made up');
  assert.equal(existsSync(join(f.dataDir, 'ui-state', 'alerts-sent.json')), false);
  assert.deepEqual(shown, []);
});
