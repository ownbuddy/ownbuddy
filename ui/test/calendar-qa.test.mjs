// QA: "I have deleted it" answers one warning. It must not forget the file saved for the next check-in. All data is made up.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { html } from '../src/html.mjs';
import { checkPage } from '../src/pages/calendar.mjs';
import { setModule } from '../src/modules.mjs';
import { onOf } from '../src/data/calendar-events.mjs';

const TOKEN = 'b'.repeat(64);

function post(port, path, fields = {}) {
  return new Promise((ok, fail) => {
    const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const headers = { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, Cookie: `lo_csrf=${TOKEN}`,
      'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(data) };
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
    req.on('error', fail);
    req.end(data);
  });
}

test('"I have deleted it" for an old check-in keeps the file saved for the new one', async (t) => {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'career/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | Notes |\n|---|---|---|---|---|---|---|\n| 14 | 2026-12-21 | Sample Ltd | Cook | 4.0/5 | Applied |  |\n' });
  let date = '2026-12-28';
  const scriptReads = { followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: [{ num: 14, company: 'Sample Ltd', role: 'Cook', status: 'Applied', urgency: 'waiting', nextFollowupDate: date, daysSinceApplication: 5, followupCount: 0 }] } }), clear() {} };
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today: '2026-12-26', scriptReads });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const address = '/career/applications/14/calendar?what=checkin';
  const save = async () => {
    const page = await get(app.port, address);
    const seen = /name="seen" value="([0-9a-f]+)"/.exec(page.body)[1];
    assert.equal(await post(app.port, address, { seen }), 303);
  };
  const events = () => JSON.parse(readFileSync(join(temp.dataDir, 'ui-state', 'calendar.json'), 'utf8')).events;

  await save();
  writeFiles(temp.dataDir, { 'career/data/follow-ups.md': '# Follow-ups\n\n| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 1 | 14 | 2026-12-26 | Sample Ltd | Cook | Other |  |  |\n' });
  date = '2027-01-02';
  await save();
  assert.equal(events().length, 2);
  assert.equal(await post(app.port, `/career/applications/14/calendar/gone?what=checkin&on=${onOf(events()[0].key)}`), 303);
  assert.deepEqual(events().map((e) => e.saved?.date), ['2027-01-02']);
});

test('a data file that cannot be read is named, not called a date that is gone', async (t) => {
  const temp = makeTemp();
  mkdirSync(join(temp.dataDir, 'reminders.md'), { recursive: true });
  mkdirSync(join(temp.dataDir, 'career', 'applications.md'), { recursive: true });
  for (const key of ['career', 'reminders']) setModule(temp.dataDir, key, true);
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today: '2026-12-26' });
  t.after(async () => { await app.close(); temp.cleanup(); });
  for (const [path, file] of [['/reminders/a/calendar', 'reminders'], ['/career/applications/14/calendar?what=interview&on=0123456789ab', 'applications']]) {
    const page = await get(app.port, path);
    assert.match(page.body, new RegExp(`Ownbuddy could not read <span class="private">${file}\\.md</span>`));
    assert.doesNotMatch(page.body, /not there any more/);
  }
});

test('Hide private details leaves the fixed line about what is not in the file readable', () => {
  const event = { kind: 'interview', company: 'Sample Ltd', role: 'Cook', round: '', place: '', date: '2026-12-29', time: '', zone: 'Europe/Berlin', now: Date.UTC(2026, 11, 26), private: false };
  const body = html`${checkPage({ event, csrf: TOKEN, action: '/x', seen: 's', from: 'job', backHref: '/y', today: '2026-12-26', listState: 'ok' }).body}`.__html;
  assert.match(body, /<p class="note safe">Not in the file: salary, your notes/);
});
