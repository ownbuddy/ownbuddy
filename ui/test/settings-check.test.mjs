// Settings, Check everything works: the sentence on top, the page and the card, and the press over HTTP. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { writeFiles, startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { render, checkCard, summary, reportLine } from '../src/pages/settings-check.mjs';
import { render as settings } from '../src/pages/settings.mjs';
import { ALL_ON } from '../src/modules.mjs';

const AT = '2026-12-27T10:00:00.000Z';
const line = (key, state = 'good', code = 'ok', more = {}) => ({ key, state, code, ...more });
const ctx = ({ lines = null, running = false, at = AT, after = 0, modules = ALL_ON } = {}) => ({
  csrf: 'tok', query: new URLSearchParams(), modules, jobs: { zone: 'UTC', now: () => Date.parse(AT) + after },
  health: { running: () => running, last: () => (lines ? { at, lines } : null), now: () => new Date(Date.parse(AT) + after) },
});
const words = (html) => html.replace(/<input type="hidden"[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const page = (c) => render(c).body.__html;

test('the sentence on top: the first that fits', () => {
  const need = line('parts', 'needs');
  const worth = line('pdf', 'look', 'missing');
  const missed = line('jobs', 'unchecked', 'late');
  const unset = line('cv', 'notset', 'none');
  for (const [lines, text, look] of [
    [[need, need, worth, missed], '2 things need you. 1 more is worth a look. 1 could not be checked.', 'warning'],
    [[need], '1 thing needs you.', 'warning'],
    [[line('files', 'needs', 'closed')], '1 thing needs you.', 'notice notice-danger'],
    [[missed, unset], '1 thing could not be checked. The rest is good.', 'warning'],
    [[missed, worth], '1 thing could not be checked. 1 thing is worth a look.', 'warning'],
    [[worth, unset], 'Nothing is broken. 1 thing is worth a look.', 'warning'],
    [[line('files'), unset, unset], 'Everything works. 2 things are not set up yet.', 'notice notice-success'],
    [[line('update', 'skipped', 'offline')], 'Everything works. You are offline, so new versions were not looked up.', 'notice notice-success'],
    [[line('ai:claude', 'skipped', 'unknown')], 'Everything works. Your AI sign in was not checked.', 'notice notice-success'],
    [[line('files')], 'Everything works.', 'notice notice-success'],
  ]) assert.deepEqual(summary(lines), { text, look });
});

test('not checked, running, and a result with its time; an old one says it is old', () => {
  assert.match(words(page(ctx())), /Not checked yet\. Check now/);
  const running = page(ctx({ running: true, lines: [line('files')] }));
  assert.match(words(running), /Checking\. This takes up to a minute\. This page refreshes by itself\./);
  assert.match(running, /http-equiv="refresh" content="3"/);
  assert.doesNotMatch(running, /check-run|Everything works\./);
  const done = words(page(ctx({ lines: [line('files')] })));
  assert.match(done, /Everything works\. Checked today, 27 December, 10:00\. Your files Good They can be opened and saved\. Check again Still stuck\? Report a problem/);
  assert.doesNotMatch(done, /old result/);
  const old = words(page(ctx({ lines: [line('files')], after: 3 * 86400000 })));
  assert.match(old, /Checked Sunday 27 December, 10:00\./);
  assert.match(old, /This is an old result\. Press Check again/);
});

test('every line has plain words, and one button when something can be done', () => {
  const lines = [
    line('parts', 'needs', 'old-node'), line('ai:claude', 'needs', 'signed-out'), line('ai:codex', 'needs', 'not-found'), line('files', 'needs', 'closed'), line('settings', 'needs', 'unreadable'),
    line('space', 'needs', 'low', { n: 4e8 }), line('tracker', 'needs', 'line'), line('cv', 'notset', 'none'), line('profile', 'notset', 'none'), line('pdf', 'look', 'missing'),
    line('jobs', 'needs', 'moved', { job: 'scheduled-scan' }), line('backup', 'look', 'old', { n: 20 }), line('update', 'skipped', 'offline'),
  ];
  const html = page(ctx({ lines }));
  const rows = [...html.matchAll(/<li class="mod-row[\s\S]*?<\/li>/g)].map((m) => m[0]);
  assert.equal(rows.length, 13);
  const buttons = rows.map((r) => [...r.matchAll(/class="btn[^"]*" href="([^"]+)"/g)].map((m) => m[1]));
  const report = (key, code) => `/report?from=%2Fsettings%2Fcheck&amp;line=${key}&amp;code=${code}`;
  assert.deepEqual(buttons, [[report('parts', 'old-node')], ['/getting-ready'], ['/settings#ai'], [report('files', 'closed')], [report('settings', 'unreadable')], [], [report('tracker', 'line')], ['/getting-ready'], ['/getting-ready'], ['/career/design'], ['/settings/jobs'], ['/settings/backups'], []]);
  const said = words(html);
  assert.match(said, /Only 400 MB free\. Free some space\./);
  assert.match(said, /Saved job searches cannot find the Ownbuddy folder\./);
  assert.match(said, /20 days old\./);
  assert.match(said, /Codex \(Beta\) Needs you Not found\./);
  const broken = words(page(ctx({ lines: [line('jobs', 'unchecked', 'late'), line('backup', 'unchecked', 'broke')] })));
  assert.match(broken, /It took too long\. Press Check again\./);
  assert.match(broken, /It could not be checked\. Press Check again\./);
  assert.doesNotMatch(page(ctx({ lines: [line('files', 'good', '__proto__')] })), /\[object|function /);
});

test('a part turned off since the check is not listed', () => {
  const html = words(page(ctx({ lines: [line('cv', 'notset', 'none'), line('files')], modules: { ...ALL_ON, career: false } })));
  assert.doesNotMatch(html, /Your CV|not set up/);
});

test('the card in Settings, and the button under "Something not working?"', () => {
  assert.match(words(checkCard(ctx()).__html), /Check everything works Not checked yet\. It only reads\. Nothing is changed or sent, and no AI is used\. Check now/);
  assert.match(words(checkCard(ctx({ lines: [line('files')] })).__html), /Last check: today, 27 December, 10:00\. Everything works\..*Check now See the result/);
  const running = checkCard(ctx({ running: true })).__html;
  assert.match(words(running), /Checking\. This takes up to a minute\./);
  assert.doesNotMatch(running, /check-run/);
  const html = settings({ modules: ALL_ON, dataDir: '/no-such-folder', csrf: 't', query: new URLSearchParams(), care: { platform: 'darwin' } }).body.__html;
  assert.match(html, /<a href="#backups">Backups<\/a><a href="#check">Check<\/a><a href="#updates">/);
  assert.match(html, /<h2>Something not working\?<\/h2><div class="row-actions row-actions-start check-actions"><a[^>]*href="\/settings\/check">Check everything works<\/a><a[^>]*>Report a problem</);
});

const TOKEN = 'e'.repeat(64);
const post = (port, path) => new Promise((done, fail) => {
  const headers = { origin: `http://127.0.0.1:${port}`, cookie: `lo_csrf=${TOKEN}`, 'content-type': 'application/x-www-form-urlencoded' };
  const r = request({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => { res.resume(); res.on('end', () => done({ status: res.statusCode, to: res.headers.location })); });
  r.on('error', fail);
  r.end(`csrf=${TOKEN}`);
});
const tree = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => [join(e.parentPath, e.name).slice(dir.length), readFileSync(join(e.parentPath, e.name), 'utf8')]).sort();

test('over HTTP: two presses make one check, which only reads; with Job hunt off too', async (t) => {
  for (const career of [true, false]) {
    const f = makeFakeRoot();
    const data = f.dataDir;
    writeFiles(data, { 'notes/MARKER-note.md': 'MARKER text' });
    let finish;
    const held = new Promise((done) => { finish = done; });
    let waits = 0;
    const app = await startApp({
      csrfToken: TOKEN, dataDir: data, rootDir: f.root, modules: { ...ALL_ON, career },
      jobs: { platform: 'darwin', env: { OWNBUDDY_JOBS: '0' } },
      health: { fs: { statfs: async () => { waits++; await held; return { bavail: 1e10, bsize: 1 }; }, access: async () => {}, readdir: async () => [] } },
    });
    t.after(() => app.close());
    await get(app.port, '/settings/check');
    const before = tree(data);
    assert.deepEqual(await post(app.port, '/career/do/check-run'), { status: 303, to: '/settings/check#result' });
    await post(app.port, '/career/do/check-run');
    assert.match((await get(app.port, '/settings/check')).body, /Checking\./);
    assert.match((await get(app.port, '/settings')).body, /id="check"[\s\S]*Checking\./);
    finish();
    let body = '';
    for (const end = Date.now() + 30000; Date.now() < end && !body.includes('Checked ');) body = (await get(app.port, '/settings/check')).body;
    assert.match(body, /Checked /);
    assert.equal(waits, 1);
    assert.doesNotMatch(body, /MARKER/);
    const after = tree(data);
    const kept = after.find(([path]) => path === '/ui-state/health.json');
    assert.ok(kept);
    assert.doesNotMatch(kept[1], /MARKER|\//);
    assert.deepEqual(after.filter((x) => x !== kept), before);
    assert.deepEqual([...new Set(f.calls().map((c) => c.script))].filter((s) => s !== 'doctor.mjs'), []);
    assert.equal(f.calls().some((c) => c.argv.includes('--strict') || c.argv.includes('--init-templates')), false);
  }
});

const buttonsOf = (html) => [...html.matchAll(/<a class="btn[^"]*" href="([^"]+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]);

test('PDF maker missing: the page with the install button, named as the menu names it in each look', () => {
  for (const [look, label] of [['route', 'Open Look'], ['classic', 'Open Design']]) {
    const html = page({ ...ctx({ lines: [line('pdf', 'look', 'missing')] }), look });
    assert.deepEqual(buttonsOf(html), [['/career/design', label]]);
    assert.match(words(html), /you cannot make a CV or save it as a PDF until you put it in/);
  }
});

test('the applications list: each state leads where something can be seen or done', () => {
  const report = (code) => [`/report?from=%2Fsettings%2Fcheck&amp;line=tracker&amp;code=${code}`, 'Report a problem'];
  for (const [r, look, button, said] of [
    [line('tracker', 'needs', 'line', { n: 2 }), 'route', report('line'), /cannot be read, at application 2\. Ownbuddy cannot put it right\. Report it\./],
    [line('tracker', 'needs', 'unreadable'), 'route', report('unreadable'), /cannot be read\. Report it\./],
    [line('tracker', 'needs', 'job-sites'), 'route', report('job-sites'), /list of job sites cannot be read/],
    [line('tracker', 'look', 'reports', { n: 4 }), 'route', report('reports'), /The saved report of application 4 is missing\. Ownbuddy cannot make it again\. Report it\./],
    [line('tracker', 'look', 'reports-unsure'), 'route', report('reports-unsure'), /does not fit your list/],
    [line('tracker', 'notset', 'none'), 'route', ['/career/applications', 'Open My jobs'], /no list of applications yet/],
    [line('tracker', 'notset', 'none'), 'classic', ['/career/applications', 'Open Pipeline'], /no list/],
  ]) {
    const html = page({ ...ctx({ lines: [r] }), look });
    assert.deepEqual(buttonsOf(html), [button]);
    assert.match(words(html), said);
  }
});

test('damaged settings: AI settings only when it offers the mend there, else a report', () => {
  const lines = [line('settings', 'needs', 'unreadable')];
  const to = (c) => buttonsOf(page({ ...ctx({ lines }), signIn: { hasCodex: true }, ...c }))[0][0];
  assert.equal(to({ runs: { trouble: () => true } }), '/settings#ai');
  assert.match(to({ runs: { trouble: () => false } }), /^\/report\?.*line=settings/);
  assert.equal(to({ ...ctx({ lines: [line('settings', 'needs', 'choice')] }) , signIn: { hasCodex: true } }), '/settings#ai');
});

test('the newer states have words and a button, and no button where nothing is saved', () => {
  for (const [r, button, said] of [
    [line('profile', 'needs', 'unreadable'), /line=profile/, /profile file cannot be read/],
    [line('profile', 'look', 'check'), /^\/career\/settings$/, /needs a look/],
    [line('cv', 'look', 'no-experience'), /^\/career\/cv$/, /heading Experience, and start each job/],
    [line('pdf', 'look', 'design'), /^\/career\/design$/, /chosen design cannot be used/],
    [line('files', 'look', 'away'), /line=files/, /another place that cannot be reached/],
    [line('jobs', 'look', 'alerts-off', { job: 'interview-reminder' }), /^\/settings\/jobs$/, /Interview reminder: Mac alerts are off/],
    [line('jobs', 'skipped', 'other-copy', { job: 'scheduled-scan' }), /^\/settings\/jobs$/, /belongs to your other copy/],
    [line('backup', 'look', 'lost'), /^\/settings\/backups$/, /not in the folder any more/],
    [line('backup', 'look', 'readonly'), /line=backup/, /cannot save into/],
  ]) {
    const html = page(ctx({ lines: [r] }));
    assert.match(buttonsOf(html)[0][0], button);
    assert.match(words(html), said);
  }
  assert.deepEqual(buttonsOf(page(ctx({ lines: [line('files', 'notset', 'none')] }))), []);
});

test('"Report a problem" from a red line opens the form with that line in it, in fixed words only', async (t) => {
  assert.equal(reportLine('tracker', 'line'), 'Check everything works says, under Job hunt files: Your list of applications has a line that cannot be read. Ownbuddy cannot put it right. Report it.');
  for (const [key, code] of [['tracker', 'MARKER'], ['MARKER', 'line'], ['__proto__', 'x'], ['files', 'ok'], ['space', 'low'], [null, null]]) assert.equal(reportLine(key, code), '');
  const f = makeFakeRoot();
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root });
  t.after(() => app.close());
  const form = (await get(app.port, '/report?from=%2Fsettings%2Fcheck&line=files&code=closed')).body;
  assert.match(form, /<textarea id="r-what"[^>]*>\nCheck everything works says, under Your files: Ownbuddy cannot save your files\./);
  assert.doesNotMatch((await get(app.port, '/report?from=%2Fsettings%2Fcheck&line=files&code=MARKER')).body, /MARKER|Check everything works says/);
});
