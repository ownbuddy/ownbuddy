// Fix round 1, part F2: delete on shared numbers, undo guard, notes out of the log, expect-status, inbox shapes,
// bulk stop, dry runs without the lock, log failure, numeric row numbers, Nothing to change. Made-up data in temp folders.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createActionStack } from '../src/actions/registry.mjs';

const TOKEN = 'c'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const HEAD = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
`;
const row = (n, co, status, report = '') => `| ${n} | 2026-12-0${n} | ${co} | direct | Engineer | 4.0/5 | ${status} | no | ${report} | n |\n`;
const TRACKER = HEAD + row(1, 'Example Co', 'Evaluated', '[001](reports/001-example-2026-12-01.md)') + row(2, 'Sample Ltd', 'Applied')
  + row(3, 'Demo Inc', 'Evaluated') + row(4, 'Fourth Co', 'Evaluated');
const PIPE = `# Pipeline

## Pending

- [ ] https://example.com/jobs/9 | Example Co | Backend Engineer | Berlin
- [x] https://example.com/jobs/10 | Sample Ltd | Data Engineer | Remote
- [ ] https://example.com/jobs/11 | Twin Co | Role A | Berlin
- [ ] https://example.com/jobs/11 | Twin Co | Role B | Berlin
- [ ] https://example.com/jobs/12 — Error: login required | Tail Co | Role | Berlin
- [ ] Hand Co | Role C | Berlin | https://example.com/jobs/13
`;
const tp = (f) => join(f.dataDir, 'career', 'data', 'applications.md');

async function setup() {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(tp(f), TRACKER);
  writeFileSync(join(f.dataDir, 'career', 'data', 'pipeline.md'), PIPE);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root });
  const post = (path, body = '') => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  const logPath = join(f.dataDir, 'ui-state', 'action-log.jsonl');
  const log = () => (existsSync(logPath) ? readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const ask = async (name, body) => {
    const r = await post(`/career/do/${name}`, body);
    assert.equal(r.status, 303, r.body);
    return r.headers.location;
  };
  const real = () => f.calls().filter((c) => !c.argv.includes('--dry-run') && !/^(keyword-match|company-history|followup-cadence)/.test(c.script));
  return { f, app, post, log, ask, real, logPath, close: () => app.close() };
}

test('1. delete is refused when the number is shared; checked again at confirm; button hidden; warning text is true', async () => {
  const t = await setup();
  try {
    writeFileSync(tp(t.f), `${TRACKER}${row(4, 'Twin Four', 'Evaluated')}`);
    assert.equal((await t.post('/career/do/delete', 'n=4')).status, 400);
    const page = await get(t.app.port, '/career/applications/4');
    assert.ok(!/Remove from tracker<\/button>/.test(page.body));
    assert.match(page.body, /deleting by number is switched off/);
    assert.match((await get(t.app.port, '/career/applications/2')).body, /Remove from tracker/);
    // a second row with the number appears after the plan was made
    writeFileSync(tp(t.f), TRACKER);
    const path = await t.ask('delete', 'n=4');
    const confirm = await get(t.app.port, path);
    assert.match(confirm.body, /tracker from before the delete is kept/);
    assert.match(confirm.body, /only the last copy is kept/);
    assert.ok(!/renumbers/.test(confirm.body));
    writeFileSync(tp(t.f), `${TRACKER}${row(4, 'Twin Four', 'Evaluated')}`);
    const r = await t.post(path);
    assert.deepEqual(t.real(), []);
    assert.match((await get(t.app.port, r.headers.location)).body, /Another row now uses the same number/);
    // a normal delete says what happened and links to the Pipeline
    writeFileSync(tp(t.f), TRACKER);
    const ok = await t.post(await t.ask('delete', 'n=3'));
    const done = (await get(t.app.port, ok.headers.location)).body;
    assert.match(done, /The application was deleted/);
    assert.match(done, /tracker from before is kept/);
    assert.match(done, /href="\/career\/applications">Back to the Pipeline/);
  } finally { await t.close(); }
});

test('2. undo cannot be pressed twice or after an outside change', async () => {
  const t = await setup();
  try {
    const r = await t.post(await t.ask('status', 'n=1&status=Applied'));
    writeFileSync(tp(t.f), TRACKER.replace('Evaluated | no | [001]', 'Applied | no | [001]'));
    const url = r.headers.location;
    const body = (await get(t.app.port, url)).body;
    assert.match(body, /Undo this status change/);
    assert.match(body, /name="to" value="Applied"/);
    assert.deepEqual(t.log()[0].change, { num: 1, from: 'Evaluated', to: 'Applied' });
    const eid = t.log()[0].id;
    assert.match(body, new RegExp(`name="entry" value="${eid}"`));
    const oldTab = await t.ask('status-undo', `n=1&to=Applied&entry=${eid}`); // a second tab, opened before the first undo
    const back = await t.post(await t.ask('status-undo', `n=1&to=Applied&entry=${eid}`));
    assert.equal(back.status, 303);
    assert.equal(t.log()[1].undid.num, 1);
    assert.deepEqual(t.real().at(-1).argv, ['--row', '1', '--undo', '--source', 'web', '--json']);
    // the row went back; pressing the old button again is refused
    writeFileSync(tp(t.f), TRACKER);
    assert.equal((await t.post('/career/do/status-undo', `n=1&to=Applied&entry=${eid}`)).status, 400);
    // an old tab: the row shows Applied again, yet the entry was already undone, so the old form is refused and no script runs
    writeFileSync(tp(t.f), TRACKER.replace('Evaluated | no | [001]', 'Applied | no | [001]'));
    const before = t.real().length;
    assert.equal((await t.post('/career/do/status-undo', `n=1&to=Applied&entry=${eid}`)).status, 400);
    assert.equal((await t.post('/career/do/status-undo', 'n=1&to=Applied')).status, 400); // no entry id at all
    assert.equal((await t.post('/career/do/status-undo', `n=1&to=Applied&entry=nope`)).status, 400);
    // a plan made before the undo is checked again at Yes
    const res = await t.post(oldTab);
    assert.equal(t.real().length, before);
    assert.match((await get(t.app.port, res.headers.location)).body, /out of date/);
    writeFileSync(tp(t.f), TRACKER);
    // even when the row shows the status again, the first entry no longer offers Undo
    writeFileSync(tp(t.f), TRACKER.replace('Evaluated | no | [001]', 'Applied | no | [001]'));
    assert.ok(!/Undo this status change/.test((await get(t.app.port, url)).body));
    // an outside change hides it and refuses it
    const r2 = await t.post(await t.ask('status', 'n=3&status=Applied'));
    writeFileSync(tp(t.f), TRACKER.replace('Demo Inc | direct | Engineer | 4.0/5 | Evaluated', 'Demo Inc | direct | Engineer | 4.0/5 | Rejected'));
    assert.ok(!/Undo this status change/.test((await get(t.app.port, r2.headers.location)).body));
    assert.equal((await t.post('/career/do/status-undo', 'n=3&to=Applied')).status, 400);
    assert.equal((await t.post('/career/do/status-undo', 'n=3')).status, 400);
  } finally { await t.close(); }
});

test('3. the note text never reaches the log file; inbox entries keep only line and url', async () => {
  const t = await setup();
  try {
    await t.post(await t.ask('status', 'n=1&status=Applied&note=private+words'));
    await t.post(await t.ask('inbox-skip', 'line=5'));
    const raw = readFileSync(t.logPath, 'utf8');
    assert.ok(!raw.includes('private words'));
    assert.ok(!raw.includes('old private text'));
    const [s, i] = t.log();
    assert.match(s.output, /"noteLength": 13/);
    assert.match(s.output, /"replacedNoteLength": 16/);
    assert.deepEqual(s.tech.filter((l) => l.includes('--note')), ['set-status.mjs --row 1 Applied --expect-status Evaluated --source web --detach-jd-archive --note=(13 characters) --json']);
    assert.deepEqual(i.args, { line: 5, url: 'https://example.com/jobs/9' });
  } finally { await t.close(); }
});

test('4. the stale guard also compares the report number', async () => {
  const t = await setup();
  try {
    const path = await t.ask('status', 'n=1&status=Applied');
    writeFileSync(tp(t.f), TRACKER.replace('[001](reports/001-example-2026-12-01.md)', '[009](reports/009-other-2026-12-01.md)'));
    const r = await t.post(path);
    assert.deepEqual(t.real(), []);
    assert.match((await get(t.app.port, r.headers.location)).body, /changed since you asked/);
  } finally { await t.close(); }
});

test('5. inbox Skip and Restore only on a line that is exactly an address and listed once', async () => {
  const t = await setup();
  try {
    const page = (await get(t.app.port, '/career/inbox?tab=all')).body;
    // only the Skip and Restore forms (the Shortlist button also has a line field, by design)
    const lines = [...page.matchAll(/do\/inbox-(?:skip|restore)"[^>]*>(?:(?!<\/form>)[\s\S])*?name="line" value="(\d+)"/g)].map((m) => Number(m[1]));
    assert.deepEqual(lines, [5, 6]); // not the twins (7, 8), the tail line (9) or the company-first line (10)
    for (const n of [7, 8, 9, 10]) assert.equal((await t.post('/career/do/inbox-skip', `line=${n}`)).status, 400, String(n));
    assert.deepEqual(t.real(), []);
  } finally { await t.close(); }
});

test('6. a bulk run that stops names the failed row, the rows changed and the rows not run (through the registry)', async () => {
  const f = makeFakeRoot(); made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(tp(f), TRACKER);
  f.setMode('ok', { failArg: '3' });
  const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root });
  const r = await stack.actions.status({ fields: new URLSearchParams('n=1&n=2&n=3&n=4&status=Discarded'), dataDir: f.dataDir });
  const done = await stack.confirmPlan({ fields: new URLSearchParams(), planId: r.redirect.split('/').pop(), dataDir: f.dataDir });
  const entry = stack.state.getLogEntry(done.redirect.split('/').pop());
  assert.equal(entry.ok, false);
  assert.match(entry.summary, /did not work for row 3/);
  assert.match(entry.summary, /Changed: rows 1, 2\./);
  assert.match(entry.summary, /Not run: row 4\./);
  assert.equal(entry.failedRow, 3);
  assert.deepEqual(entry.changedRows, [1, 2]);
  assert.deepEqual(entry.notRunRows, [4]);
  assert.equal(f.calls().length, 3);
});

test('7. a note starting with a dash goes as one --note= argument', async () => {
  const t = await setup();
  try {
    await t.post(await t.ask('status', 'n=1&status=Applied&note=--force'));
    assert.ok(t.real()[0].argv.includes('--note=--force'));
  } finally { await t.close(); }
});

test('8. the confirm page dry run takes no lock and a failed dry run is not cached', async () => {
  const t = await setup();
  try {
    const a = await t.ask('status', 'n=1&status=Applied');
    const b = await t.ask('status', 'n=3&status=Applied');
    t.f.setMode('delay');
    const slow = t.post(a); // holds the write lock for 500 ms
    await new Promise((ok) => setTimeout(ok, 150));
    const page = await get(t.app.port, b);
    assert.ok(!/Another change is running/.test(page.body));
    assert.match(page.body, /What the script says it would do/);
    assert.ok(t.f.calls().some((c) => c.argv.includes('--dry-run')));
    await slow;
    // failure is shown but not kept
    const c = await t.ask('status', 'n=4&status=Applied');
    t.f.setMode('fail');
    assert.match((await get(t.app.port, c)).body, /The check did not work/);
    t.f.setMode('ok');
    const again = (await get(t.app.port, c)).body;
    assert.ok(!/The check did not work/.test(again));
    assert.match(again, /What the script says it would do/);
  } finally { await t.close(); }
});

test('9. when the log cannot be written the result page still says the change was made', async () => {
  const t = await setup();
  try {
    const path = await t.ask('status', 'n=1&status=Applied');
    rmSync(join(t.f.dataDir, 'ui-state'), { recursive: true, force: true }); // whatever the app made so far
    writeFileSync(join(t.f.dataDir, 'ui-state'), 'not a folder');
    const r = await t.post(path);
    assert.equal(r.status, 303);
    const page = await get(t.app.port, r.headers.location);
    assert.equal(page.status, 200);
    assert.match(page.body, /The change was made, but it could not be written to the change log/);
    assert.equal(t.real().length, 1);
  } finally { await t.close(); }
});

test('10. row numbers 1 and 01 are the same row', async () => {
  const t = await setup();
  try {
    const page = await get(t.app.port, await t.ask('status', 'n=1&n=01&n=001&status=Applied'));
    assert.match(page.body, /Set application 1, Example Co/);
    assert.ok(!/Set the status of/.test(page.body));
  } finally { await t.close(); }
});

test('12. when the status is already the new one: Nothing to change, no Confirm button, nothing runs', async () => {
  const t = await setup();
  try {
    const path = await t.ask('status', 'n=2&status=Applied');
    const page = (await get(t.app.port, path)).body;
    assert.match(page, /Nothing to change/);
    assert.ok(!/Yes, do it/.test(page));
    assert.deepEqual(t.f.calls(), []);
    assert.deepEqual(t.real(), []);
    const normal = (await get(t.app.port, await t.ask('status', 'n=1&status=Applied'))).body;
    assert.match(normal, /<details class="fold"><summary>What the script says it would do/);
    assert.match(normal, /Yes, do it/);
  } finally { await t.close(); }
});
