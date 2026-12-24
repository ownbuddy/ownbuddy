// The switch between the classic and the new look, and the display words. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { layout } from '../src/shell.mjs';
import { html } from '../src/html.mjs';
import { readLook } from '../src/look/look.mjs';
import { statusWord, placeWord, statusOptions, shownPlan, STATUS_WORDS } from '../src/look/words.mjs';
import { STATUS_ORDER } from '../src/data/tracker.mjs';
import { statusDot } from '../src/components.mjs';
import { render as confirmPage } from '../src/pages/confirm.mjs';
import { render as resultPage } from '../src/pages/career-actions.mjs';

const TRACKER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Example Works | Engineer | 4.2/5 | Evaluated | ❌ | | |\n';
const PAGES = ['/', '/career', '/career/applications', '/career/applications/1', '/tasks', '/reminders', '/getting-ready', '/nothing'];

function world(t, settings) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  writeFiles(temp.dataDir, { 'career/data/applications.md': TRACKER, ...(settings === undefined ? {} : { 'ui-state/settings.json': settings }) });
  return temp;
}
async function open(t, opts) {
  const app = await startApp({ csrfToken: 'tok', ...opts });
  t.after(app.close);
  return app;
}
const bodies = async (app) => Promise.all(PAGES.map(async (p) => (await get(app.port, p)).body));

test('a saved classic choice draws the same bytes as asking for classic', async (t) => {
  const temp = world(t);
  const want = await bodies(await open(t, { ...temp, look: 'classic' }));
  writeFiles(temp.dataDir, { 'ui-state/settings.json': '{"look":"classic"}' });
  assert.equal(readLook(temp.dataDir), 'classic');
  const got = await bodies(await open(t, { ...temp, look: null }));
  assert.deepEqual(got, want);
  for (const body of got) assert.doesNotMatch(body, /data-look|route\.css|rt-frame/);
});

test('the new look is the default: nothing saved, an unknown value and a damaged file all draw it', async (t) => {
  for (const settings of [undefined, '{}', '{"look":"neon"}', '{ not json', '[]']) {
    const temp = world(t);
    if (settings !== undefined) writeFiles(temp.dataDir, { 'ui-state/settings.json': settings });
    assert.equal(readLook(temp.dataDir), 'route', String(settings));
    assert.match((await get((await open(t, { ...temp, look: null })).port, '/')).body, /data-look="route"/, String(settings));
  }
});

// The classic frame as it was before the switch existed (hashes taken from that code). Classic pages are frozen until
// the old look is removed; a deliberate change to the classic frame updates these. Last taken with the name and logo of Ownbuddy (version 0.2.0).
test('the classic frame is byte for byte what it was before the new look', () => {
  const want = { '/': '9146a5660780225a', '/career': 'e717c2192778ac23', '/career/applications/3': '36649673741f8748', '/settings': '2696c14f5be8a6bd', '/tasks': '8e8345003096af2d', '/reminders': '783a94ee56810b22' };
  for (const [path, hash] of Object.entries(want)) {
    const out = layout({ title: 'T', path, today: '2026-12-09', tasks: 2, body: html`<header class="page-head"><h1>T</h1></header><p>Text</p>` }).__html;
    assert.equal(createHash('sha256').update(out).digest('hex').slice(0, 16), hash, path);
  }
});

// The Settings form as a browser without JavaScript sends it.
async function press(app, look) {
  const page = await get(app.port, '/settings');
  assert.match(page.body, new RegExp(`action="/career/do/look-set"[^>]*><input type="hidden" name="csrf" value="tok"><input type="hidden" name="look" value="${look}">`));
  const body = new URLSearchParams({ csrf: 'tok', look }).toString();
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: app.port, path: '/career/do/look-set', method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, Cookie: page.headers['set-cookie'][0].split(';')[0],
      'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } }, (res) => { res.resume(); ok(res); });
    req.on('error', fail);
    req.end(body);
  });
}

test('the button on Settings turns the new look on and off, also with Job hunt switched off', async (t) => {
  const temp = world(t, '{"modules":{"career":false,"learn":true},"claudeLanes":2}');
  const app = await open(t, { ...temp, modules: null, look: null });
  await press(app, 'classic'); // nothing saved means the new look
  const on = await press(app, 'route');
  assert.equal(on.statusCode, 303);
  assert.equal(on.headers.location, '/settings?saved=look#look');
  const file = () => JSON.parse(readFileSync(join(temp.dataDir, 'ui-state', 'settings.json'), 'utf8'));
  assert.equal(file().look, 'route');
  assert.equal(file().claudeLanes, 2); // other keys are kept
  const now = await get(app.port, '/settings?saved=look');
  assert.match(now.body, /data-look="route"/);
  assert.match(now.body, /You see the new look/);
  await press(app, 'classic');
  assert.equal(file().look, 'classic');
  assert.doesNotMatch((await get(app.port, '/')).body, /data-look/);
});

test('a damaged settings file is never overwritten by the button', async (t) => {
  const temp = world(t, '{ not json');
  const app = await open(t, temp);
  assert.equal((await press(app, 'route')).statusCode, 500);
  assert.equal(readFileSync(join(temp.dataDir, 'ui-state', 'settings.json'), 'utf8'), '{ not json');
});

test('all eleven statuses have one word each; unknown ones show as written', () => {
  assert.deepEqual(Object.keys(STATUS_WORDS), STATUS_ORDER);
  assert.equal(new Set(Object.values(STATUS_WORDS)).size, STATUS_ORDER.length);
  assert.equal(statusWord('Discarded'), 'Dropped or closed');
  assert.equal(statusWord('SKIP'), 'Not for me');
  assert.equal(statusWord(' evaluated '), 'To decide');
  assert.equal(statusWord('Waiting <x>'), 'Waiting <x>');
  assert.equal(statusWord('constructor'), 'constructor');
  assert.equal(placeWord('Pipeline'), 'My jobs');
  assert.equal(placeWord('toString'), 'toString');
  assert.deepEqual(statusOptions(['SKIP']), [['SKIP', 'Not for me']]);
  assert.match(statusDot('SKIP', 'Not for me').__html, /class="status st-skip"><span class="dot"><\/span>Not for me</);
  assert.match(statusDot('SKIP').__html, />SKIP</);
});

const ARGS = { status: 'SKIP', rows: [{ num: 1, company: 'Applied Offer Ltd', role: 'Engineer', status: 'Evaluated' }] };

test('confirm page: new words in the new look, the company name untouched, the stored plan untouched', async () => {
  const plan = { action: 'status', args: ARGS, sentence: 'Set application 1, Applied Offer Ltd, from Evaluated to SKIP.', rows: ['Row 1, Applied Offer Ltd, Engineer: Evaluated to SKIP'], steps: [], back: '/career/applications' };
  const before = JSON.stringify(plan);
  const ctx = { plans: { peek: () => plan }, params: { planId: 'a' }, csrf: 'tok' };
  const route = (await confirmPage({ ...ctx, look: 'route' })).body.__html;
  assert.match(route, /Set application 1, Applied Offer Ltd, from To decide to Not for me\./);
  assert.match(route, /Row 1, Applied Offer Ltd, Engineer: To decide to Not for me/);
  assert.match((await confirmPage({ ...ctx, look: 'classic' })).body.__html, /from Evaluated to SKIP\./);
  assert.equal(JSON.stringify(plan), before);
  const many = shownPlan('status', { status: 'Discarded', rows: [...ARGS.rows, { ...ARGS.rows[0], num: 2 }] });
  assert.equal(many.sentence, 'Set the status of 2 rows to Dropped or closed.');
  assert.deepEqual(shownPlan('interview-date', { row: { status: 'Applied' } }, ['Interview: x', 'The status changes from Applied to Interview.']).rows, ['Interview: x', 'The status changes from Applied to Interview.']);
});

test('result page: new words in the new look, classic as before', async (t) => {
  const temp = world(t);
  const sentence = 'Set application 1, Applied Offer Ltd, from Evaluated to SKIP.';
  const entry = { id: 'a', ok: true, action: 'status', args: ARGS, sentence, summary: `Done. ${sentence}`, back: '/career', time: '2026-12-09T10:00:00Z', tech: [] };
  const ctx = { dataDir: temp.dataDir, params: { logId: 'a' }, state: { memoryEntry: () => entry }, csrf: 'tok' };
  const route = (await resultPage({ ...ctx, look: 'route' })).body.__html;
  assert.match(route, /You confirmed: Set application 1, Applied Offer Ltd, from To decide to Not for me\./);
  assert.match(route, />My jobs<\/a>/);
  const classic = (await resultPage(ctx)).body.__html;
  assert.match(classic, /You confirmed: Set application 1, Applied Offer Ltd, from Evaluated to SKIP\./);
  assert.match(classic, />Pipeline<\/a>/);
  assert.equal(entry.summary, `Done. ${sentence}`);
});
