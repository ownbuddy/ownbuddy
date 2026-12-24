// Type in an interview date: the job page form, the confirm page, the tracker note, Reminders and the alert script.
// The real set-status script runs on a made-up data folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { spawnSync } from 'node:child_process';
import { readFileSync, symlinkSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';

const JOBS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const TOKEN = 'a'.repeat(64);
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function post(port, path, fields) {
  return new Promise((ok, fail) => {
    const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `http://localhost:${port}`, Host: `localhost:${port}`, Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}

test('an interview date is added, changed and removed, and follows everywhere', async () => {
  const t = makeTemp();
  cpSync(JOBS, join(t.rootDir, 'job-search'), { recursive: true, filter: (p) => !/\/(node_modules|tests|test)(\/|$)/.test(p) }); // only temp programs run under tests
  symlinkSync(join(JOBS, 'node_modules'), join(t.rootDir, 'job-search', 'node_modules'));
  writeFiles(t.dataDir, {
    'ui-state/settings.json': '{"alerts":{"on":false}}',
    'career/data/applications.md': `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n| 1 | ${day(-3)} | Examplia | Developer | 4.2/5 | Applied | ❌ | | hello |\n`,
  });
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, today: day(0) });
  const tracker = () => readFileSync(join(t.dataDir, 'career', 'data', 'applications.md'), 'utf8');
  const reminders = () => { try { return readFileSync(join(t.dataDir, 'reminders.md'), 'utf8').split('## History')[0]; } catch { return ''; } };
  const confirm = async (action, fields) => {
    const made = await post(app.port, `/career/do/${action}`, { n: '1', back: '/career/applications/1', ...fields });
    assert.equal(made.status, 303, made.body);
    const page = await get(app.port, made.to);
    assert.match(page.body, /Yes, do it/);
    const done = await post(app.port, made.to, {});
    assert.equal(done.status, 303, done.body);
    const result = (await get(app.port, done.to)).body;
    if (process.env.SHOW) console.log(result.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 900));
    return { page: page.body, result };
  };
  const script = () => spawnSync(process.execPath, [join(JOBS, 'local-jobs', 'interview-reminder.mjs'), '--list'], { encoding: 'utf8', env: { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', OWNBUDDY_ALERTS: '0', OWNBUDDY_DATA_DIR: t.dataDir, JOB_SEARCH_DATA_DIR: join(t.dataDir, 'career') } }).stdout;
  try {
    assert.match((await get(app.port, '/career/applications/1')).body, /Add an interview date/);
    const bad = await post(app.port, '/career/do/interview-date', { n: '1', date: day(2), time: '25:99' });
    assert.notEqual(bad.status, 303);

    const past = await post(app.port, '/career/do/interview-date', { n: '1', date: day(-20) });
    assert.match((await get(app.port, past.to)).body, /is in the past\. Check the date\./);
    const added = await confirm('interview-date', { date: day(2), time: '14:00', round: 'Second; |round|' });
    assert.match(added.page, /The status changes from Applied to Interview/);
    assert.ok(tracker().includes(`| Interview | ❌ | | hello; interview booked ${day(2)} 14:00 (round: Second round) |`), tracker());
    assert.equal(reminders().split('Interview with Examplia').length - 1, 1);
    assert.match((await get(app.port, '/career/applications/1')).body, /Second round/);
    assert.match((await get(app.port, '/career')).body, new RegExp(`${day(2)}[\\s\\S]{0,400}14:00 · Second round`));
    assert.match((await get(app.port, '/')).body, /[Ii]nterview/);
    assert.match(script(), new RegExp(`${day(2)} 14:00 {2}#1 Examplia`));

    const old = `interview booked ${day(2)} 14:00 (round: Second round)`;
    await confirm('interview-date', { old, date: day(3), time: '', round: '' });
    assert.ok(tracker().includes(`hello; interview booked ${day(3)} |`), tracker());
    assert.equal(reminders().split('Interview with Examplia').length - 1, 1);
    assert.ok(reminders().includes(`| ${day(3)} | Interview with Examplia |`), reminders());

    await confirm('interview-remove', { old: `interview booked ${day(3)}` });
    assert.doesNotMatch(tracker(), /interview booked/);
    assert.doesNotMatch(reminders(), /Interview with Examplia/);
    assert.match(script(), /No interviews booked/);

    const status = await confirm('status', { status: 'Offer' });
    assert.doesNotMatch(status.result, /Add the interview date/);
    const back = await confirm('status', { status: 'Interview' });
    assert.match(back.result, /href="\/career\/applications\/1#interview-date">Add the interview date/);
  } finally { await app.close(); }
});
