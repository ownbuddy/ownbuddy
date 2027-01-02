// Runner tests. Fake scripts in a temp folder only. Made-up data.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScript, runWrite, runDryRun, runWriteSequence, isWriteBusy, WRITE_KINDS, BUSY_MESSAGE, LIMITS, val, buildEnv } from '../src/run/exec.mjs';
import { SCRIPTS, scriptPath } from '../src/run/scripts.mjs';
import { createScriptReads } from '../src/data/script-reads.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';

const made = [];
function fake(mode = 'ok') {
  const f = makeFakeRoot();
  f.setMode(mode);
  made.push(f.root);
  return f;
}
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const base = (f, extra = {}) => ({ jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, ...extra });

test('runs the script with an argv array, minimal env and the script folder as cwd', async () => {
  const f = fake();
  const r = await runScript(base(f, { key: 'keywordMatch', args: [val('/some/report.md'), '--json'] }));
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(r.stdout).coveragePct, 75);
  const [call] = f.calls();
  assert.equal(call.script, 'keyword-match.mjs');
  assert.deepEqual(call.argv, ['/some/report.md', '--json']);
  assert.equal(call.cwd, f.jobSearchDir);
  const env = { ...call.env };
  delete env.__CF_USER_TEXT_ENCODING; // added by macOS itself
  assert.deepEqual(Object.keys(env).sort(),
    ['HOME', 'JOB_SEARCH_DATA_DIR','LANG', 'NO_COLOR', 'OWNBUDDY_DATA_DIR', 'PATH', 'TMPDIR', 'USER']);
  assert.equal(env.JOB_SEARCH_DATA_DIR, join(f.dataDir, 'career'));
  assert.equal(env.OWNBUDDY_DATA_DIR, f.dataDir);
  assert.equal(env.NO_COLOR, '1');
  assert.equal(env.LANG, 'en_US.UTF-8');
  assert.ok(env.PATH.startsWith('/usr/bin:/bin:/usr/sbin:/sbin'));
  assert.ok(env.PATH.endsWith(dirname(process.execPath)));
});

test('the environment is not inherited: a planted variable never arrives', async () => {
  process.env.JOB_SEARCH_ROOT = '/should/not/pass';
  process.env.SECRET_PLACEHOLDER = 'nope';
  try {
    const f = fake();
    await runScript(base(f, { key: 'companyHistory', args: ['--company', val('Example Co')] }));
    const { env } = f.calls()[0];
    assert.equal(env.JOB_SEARCH_ROOT, undefined);
    assert.equal(env.SECRET_PLACEHOLDER, undefined);
  } finally {
    delete process.env.JOB_SEARCH_ROOT;
    delete process.env.SECRET_PLACEHOLDER;
  }
  assert.equal(buildEnv('/d', { HOME: '/h', USER: 'u', TMPDIR: '/t' }).HOME, '/h');
});

test('no shell: shell characters in a value stay one literal argument', async () => {
  const f = fake();
  const odd = 'Example; touch pwned && echo $HOME `id` "q"';
  const r = await runScript(base(f, { key: 'companyHistory', args: ['--company', val(odd)] }));
  assert.equal(r.ok, true);
  assert.deepEqual(f.calls()[0].argv, ['--company', odd]);
  assert.deepEqual(readdirSync(f.jobSearchDir).filter((n) => n === 'pwned'), []);
});

test('a value that starts with a dash is refused and nothing runs', async () => {
  const f = fake();
  for (const bad of ['--json', '-x', '--company']) {
    const r = await runScript(base(f, { key: 'companyHistory', args: ['--company', val(bad)] }));
    assert.equal(r.ok, false);
    assert.match(r.error, /dash/);
  }
  assert.deepEqual(f.calls(), []);
});

test('empty, too long, control character and non text values are refused', async () => {
  const f = fake();
  for (const v of [val(''), val('x'.repeat(2001)), val('a\nb'), val('a\0b'), { value: 5 }, 5, null]) {
    const r = await runScript(base(f, { key: 'companyHistory', args: ['--company', v] }));
    assert.equal(r.ok, false);
  }
  assert.equal((await runScript(base(f, { key: 'companyHistory', args: 'nope' }))).ok, false);
  assert.deepEqual(f.calls(), []);
});

test('an unknown key, a key from the prototype and a write script are refused', async () => {
  const f = fake();
  for (const key of ['nope', '../keyword-match.mjs', 'constructor', '__proto__', undefined]) {
    const r = await runScript(base(f, { key, args: [] }));
    assert.equal(r.ok, false);
    assert.equal(r.error, 'Unknown script');
  }
  assert.deepEqual(f.calls(), []);
});

test('the allow list is frozen: the exact keys, split by kind', () => {
  assert.deepEqual(Object.keys(SCRIPTS).sort(), ['analyzePatterns', 'applicationAnswers', 'applyHelper', 'companyHistory', 'confirmAtEmployer', 'cvDesign', 'doctor', 'fetchJd', 'followupCadence', 'followupLog', 'followupSeed',
    'inboxSkip', 'keywordMatch', 'markPdfReady', 'postingGuard', 'rejectionLatency', 'scanAtsFull', 'scanCompanies', 'scheduledRunner', 'setStatus', 'stats', 'tracker', 'uiRead', 'uiWrite', 'upskill', 'verifyPortals']);
  assert.deepEqual(Object.keys(SCRIPTS).filter((k) => SCRIPTS[k].kind === 'write').sort(), ['followupLog', 'followupSeed', 'inboxSkip', 'markPdfReady', 'setStatus', 'tracker', 'uiWrite']);
  assert.deepEqual(Object.keys(SCRIPTS).filter((k) => SCRIPTS[k].kind === 'run').sort(), ['applyHelper', 'confirmAtEmployer', 'fetchJd', 'scanAtsFull', 'scanCompanies', 'scheduledRunner', 'verifyPortals']);
  assert.ok(Object.isFrozen(SCRIPTS));
  assert.equal(scriptPath('/x', 'keywordMatch'), '/x/keyword-match.mjs');
  assert.equal(scriptPath('/x', 'other'), null);
  assert.equal(scriptPath('/x', 'setStatus'), '/x/set-status.mjs');
});

test('runScript refuses a write script even by key', async () => {
  const f = fake();
  for (const key of ['setStatus', 'markPdfReady', 'tracker', 'inboxSkip']) {
    const r = await runScript(base(f, { key, args: [] }));
    assert.equal(r.ok, false);
    assert.match(r.error, /Only read scripts/);
  }
  assert.deepEqual(f.calls(), []);
});

test('a non zero exit gives ok false, the code and the stderr line', async () => {
  const f = fake('fail');
  const r = await runScript(base(f, { key: 'keywordMatch', args: [val('/r.md')] }));
  assert.equal(r.ok, false);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Fake failure/);
});

test('timeout stops the script with SIGTERM', async () => {
  const f = fake('slow');
  const t0 = Date.now();
  const r = await runScript(base(f, { key: 'keywordMatch', args: [val('/r.md')], timeoutMs: 300 }));
  assert.equal(r.ok, false);
  assert.equal(r.timedOut, true);
  assert.match(r.error, /too long/);
  assert.ok(Date.now() - t0 < 5000);
});

test('a script that ignores SIGTERM is killed with SIGKILL after the grace time', async () => {
  const f = fake('stubborn');
  const t0 = Date.now();
  const r = await runScript(base(f, { key: 'keywordMatch', args: [val('/r.md')], timeoutMs: 400, killGraceMs: 400 }));
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t0 < 5000);
});

test('too much standard output fails the run', async () => {
  const f = fake('huge-output');
  const r = await runScript(base(f, { key: 'keywordMatch', args: [val('/r.md')] }));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'The script printed too much');
  assert.equal(r.stdout, '');
});

test('too much standard error fails the run', async () => {
  const f = fake('huge-stderr');
  const r = await runScript(base(f, { key: 'keywordMatch', args: [val('/r.md')] }));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'The script printed too much');
});

test('the test guard refuses a folder outside the temp folder', async () => {
  assert.ok(process.env.NODE_TEST_CONTEXT, 'run with node --test');
  const here = dirname(fileURLToPath(import.meta.url));
  const real = join(here, '..', '..', 'job-search'); // the real folder: must never run
  const r = await runScript({ jobSearchDir: real, dataDir: tmpdir(), key: 'keywordMatch', args: [val('/r.md')] });
  assert.equal(r.ok, false);
  assert.match(r.error, /outside the temp folder/);
  const r2 = await runScript({ jobSearchDir: '/', dataDir: tmpdir(), key: 'keywordMatch', args: [] });
  assert.equal(r2.ok, false);
});

test('the test guard refuses a data folder outside the temp folder', async () => {
  const f = fake();
  const r = await runScript({ ...base(f, { key: 'keywordMatch', args: [val('/r.md')] }), dataDir: '/usr' });
  assert.equal(r.ok, false);
  assert.match(r.error, /data folder outside the temp folder/);
});

// ---- script reads: cache and friendly failures ----

function counting(f) {
  let n = 0;
  return { run: (o) => { n += 1; return runScript(o); }, count: () => n };
}

test('script reads: parsed data, cached for 60 seconds per script and arguments, then run again', async () => {
  const f = fake();
  let t = 1000;
  const c = counting(f);
  const reads = createScriptReads({ rootDir: f.root, dataDir: f.dataDir }, { run: c.run, now: () => t, runOpts: {} });
  // the fake root has no job-search name clash: rootDir/job-search is the fake folder
  const a = await reads.keywordMatch('/r/001.md');
  assert.equal(a.ok, true);
  assert.deepEqual(a.data.missing, ['Kubernetes']);
  await reads.keywordMatch('/r/001.md');
  assert.equal(c.count(), 1);
  await reads.keywordMatch('/r/002.md'); // other arguments
  assert.equal(c.count(), 2);
  const h = await reads.companyHistory('Example Co'); // other script
  assert.equal(h.ok, true);
  assert.equal(h.data.company, 'Example Co');
  assert.equal(c.count(), 3);
  t += 59000;
  await reads.keywordMatch('/r/001.md');
  assert.equal(c.count(), 3);
  t += 2000; // 61 seconds
  await reads.keywordMatch('/r/001.md');
  assert.equal(c.count(), 4);
  reads.clear();
  await reads.keywordMatch('/r/001.md');
  assert.equal(c.count(), 5);
});

test('script reads: a failed script gives a friendly note and is not cached', async () => {
  const f = fake('fail');
  const c = counting(f);
  const reads = createScriptReads({ rootDir: f.root, dataDir: f.dataDir }, { run: c.run });
  const r = await reads.keywordMatch('/r/001.md');
  assert.equal(r.ok, false);
  assert.match(r.message, /Keyword coverage is not available right now/);
  assert.match(r.message, /Fake failure/);
  f.setMode('ok');
  assert.equal((await reads.keywordMatch('/r/001.md')).ok, true);
  assert.equal(c.count(), 2);
});

test('script reads: bad JSON, a dash value and a timeout give notes, never a throw', async () => {
  const f = fake('bad-json');
  const reads = createScriptReads({ rootDir: f.root, dataDir: f.dataDir }, { runOpts: { timeoutMs: 300 } });
  assert.match((await reads.companyHistory('Example Co')).message, /not readable/);
  assert.match((await reads.companyHistory('-evil')).message, /dash/);
  f.setMode('slow');
  assert.match((await reads.keywordMatch('/r/009.md')).message, /too long/);
});

test('fixtures are valid JSON with the fields the pages read', () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'scripts');
  const k = JSON.parse(readFileSync(join(dir, 'keyword-match.json'), 'utf8'));
  for (const f of ['total', 'presentCount', 'coveragePct', 'present', 'missing', 'cvTermsNotInJd', 'keywordSource']) assert.ok(f in k, f);
  const c = JSON.parse(readFileSync(join(dir, 'company-history.json'), 'utf8'));
  for (const f of ['company', 'key', 'responsiveness', 'postingChurn', 'explanations']) assert.ok(f in c, f);
});

// ---- write scripts ----

test('writeTimeoutMs is 60 seconds and reads stay at 20', () => {
  assert.equal(LIMITS.writeTimeoutMs, 60000);
  assert.equal(LIMITS.readTimeoutMs, 20000);
});

test('setStatus: exact arguments, parsed JSON, changed flag', async () => {
  const f = fake();
  const r = await runWrite(base(f, { kind: 'setStatus', params: { row: '1', status: 'Applied', note: 'sent by form', on: '2026-12-01' } }));
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(r.data.newStatus, 'Applied');
  assert.equal(r.data.oldStatus, 'Evaluated');
  const [call] = f.calls();
  assert.equal(call.script, 'set-status.mjs');
  assert.deepEqual(call.argv, ['--row', '1', 'Applied', '--source', 'web', '--detach-jd-archive', '--note=sent by form', '--on', '2026-12-01', '--json']);
  assert.equal(call.cwd, f.jobSearchDir);
  assert.equal(isWriteBusy(), false);
});

test('setStatus dry run and undo', async () => {
  const f = fake();
  await runWrite(base(f, { kind: 'setStatus', params: { row: 7, status: 'Discarded', dryRun: true } }));
  await runWrite(base(f, { kind: 'setStatus', params: { row: 7, undo: true } }));
  assert.deepEqual(f.calls().map((c) => c.argv), [
    ['--row', '7', 'Discarded', '--source', 'web', '--detach-jd-archive', '--dry-run', '--json'],
    ['--row', '7', '--undo', '--source', 'web', '--json'],
  ]);
});

test('setStatus passes a note as one --note=text argument, even when it starts with a dash, and --expect-status', async () => {
  const f = fake();
  await runWrite(base(f, { kind: 'setStatus', params: { row: 1, status: 'Applied', note: '--force --row 9\u0007', expect: 'Evaluated' } }));
  assert.deepEqual(f.calls()[0].argv, ['--row', '1', 'Applied', '--expect-status', 'Evaluated', '--source', 'web', '--detach-jd-archive', '--note=--force --row 9', '--json']);
  const bad = await runWrite(base(f, { kind: 'setStatus', params: { row: 1, status: 'Applied', expect: '--force' } }));
  assert.equal(bad.ok, false);
  assert.equal(f.calls().length, 1);
});

test('runDryRun refuses a real write and does not take the write lock', async () => {
  const f = fake();
  assert.equal((await runDryRun(base(f, { kind: 'setStatus', params: { row: 1, status: 'Applied' } }))).ok, false);
  assert.equal(f.calls().length, 0);
  f.setMode('delay');
  const slow = runWrite(base(f, { kind: 'setStatus', params: { row: 1, status: 'Applied' } }));
  const dry = await runDryRun(base(f, { kind: 'setStatus', params: { row: 1, status: 'Applied', dryRun: true } }));
  assert.equal(dry.ok, true);
  assert.notEqual(dry.busy, true);
  assert.equal((await slow).ok, true);
});

test('setStatus refuses bad rows, statuses, dates and a bad role; nothing runs', async () => {
  const f = fake();
  const bad = [
    { row: '1,2', status: 'Applied' }, { row: '-1', status: 'Applied' }, { row: '', status: 'Applied' },
    { row: '1', status: 'Banana' }, { row: '1', status: '--force' }, { row: '1' },
    { row: '1', status: 'Applied', on: '12/01/2026' },
    { row: '1', status: 'Applied', role: '-x' },
  ];
  for (const params of bad) {
    const r = await runWrite(base(f, { kind: 'setStatus', params }));
    assert.equal(r.ok, false, JSON.stringify(params));
  }
  assert.deepEqual(f.calls(), []);
});

test('markPdfReady: report number only, dry run, parsed JSON', async () => {
  const f = fake();
  const r = await runWrite(base(f, { kind: 'markPdfReady', params: { report: '2' } }));
  assert.equal(r.ok, true);
  assert.equal(r.data.reportNum, 2);
  await runWrite(base(f, { kind: 'markPdfReady', params: { report: 2, dryRun: true } }));
  assert.deepEqual(f.calls().map((c) => c.argv), [['2', '--json'], ['2', '--dry-run', '--json']]);
  assert.equal((await runWrite(base(f, { kind: 'markPdfReady', params: { report: '-2' } }))).ok, false);
  assert.equal(f.calls().length, 2);
});

test('trackerDelete: only delete --num N, with and without --dry-run', async () => {
  const f = fake();
  const dry = await runWrite(base(f, { kind: 'trackerDelete', params: { num: '2', dryRun: true } }));
  assert.equal(dry.ok, true);
  assert.match(dry.message, /Removed application 2/);
  await runWrite(base(f, { kind: 'trackerDelete', params: { num: 2 } }));
  assert.deepEqual(f.calls().map((c) => [c.script, ...c.argv]), [
    ['tracker.mjs', 'delete', '--num', '2', '--dry-run'],
    ['tracker.mjs', 'delete', '--num', '2'],
  ]);
  for (const num of ['x', '-1', '1 2', '', undefined]) {
    assert.equal((await runWrite(base(f, { kind: 'trackerDelete', params: { num } }))).ok, false);
  }
  assert.equal(f.calls().length, 2);
});

test('inboxSkip and undo; exit 3 is ok with changed false; exit 4 is a failure', async () => {
  const f = fake();
  const url = 'https://example.com/jobs/9';
  const a = await runWrite(base(f, { kind: 'inboxSkip', params: { url } }));
  assert.equal(a.ok, true);
  assert.equal(a.changed, true);
  await runWrite(base(f, { kind: 'inboxSkip', params: { url, undo: true } }));
  assert.deepEqual(f.calls().map((c) => c.argv), [['--url', url], ['--url', url, '--undo']]);
  f.setMode('exit3');
  const same = await runWrite(base(f, { kind: 'inboxSkip', params: { url } }));
  assert.equal(same.ok, true);
  assert.equal(same.changed, false);
  assert.equal(same.code, 3);
  for (const bad of ['', 'ftp://example.com/a', 'javascript:alert(1)', '--undo', 'not a url', 'x'.repeat(2001)]) {
    assert.equal((await runWrite(base(f, { kind: 'inboxSkip', params: { url: bad } }))).ok, false, bad);
  }
  assert.equal(f.calls().length, 3);
});

test('a failed write gives the script message, the code and changed false', async () => {
  const f = fake('fail');
  const r = await runWrite(base(f, { kind: 'setStatus', params: { row: '1', status: 'Applied' } }));
  assert.equal(r.ok, false);
  assert.equal(r.code, 1);
  assert.equal(r.changed, false);
  assert.match(r.message, /Fake failure/);
  assert.equal(isWriteBusy(), false);
});

test('an unknown write kind is refused', async () => {
  const f = fake();
  for (const kind of ['nope', 'constructor', '__proto__', 'keywordMatch', undefined]) {
    assert.equal((await runWrite(base(f, { kind, params: {} }))).ok, false);
  }
  assert.deepEqual(f.calls(), []);
  const have = Object.keys(WRITE_KINDS);
  for (const k of ['followupLog', 'followupSnooze', 'inboxSkip', 'markPdfReady', 'setStatus', 'trackerDelete']) assert.ok(have.includes(k), k);
});

test('write lock: a second write while one runs is refused and never runs', async () => {
  const f = fake('delay');
  const first = runWrite(base(f, { kind: 'setStatus', params: { row: '1', status: 'Applied' } }));
  assert.equal(isWriteBusy(), true);
  const second = await runWrite(base(f, { kind: 'markPdfReady', params: { report: '2' } }));
  assert.equal(second.ok, false);
  assert.equal(second.busy, true);
  assert.equal(second.error, BUSY_MESSAGE);
  const seq = await runWriteSequence([{ kind: 'markPdfReady', params: { report: '3' } }], base(f));
  assert.equal(seq.ok, false);
  assert.equal(seq.busy, true);
  assert.equal((await first).ok, true);
  assert.equal(isWriteBusy(), false);
  assert.deepEqual(f.calls().map((c) => c.script), ['set-status.mjs']);
  // free again afterwards
  f.setMode('ok');
  assert.equal((await runWrite(base(f, { kind: 'markPdfReady', params: { report: '3' } }))).ok, true);
});

test('write lock is released after a failure and after a timeout', async () => {
  const f = fake('slow');
  const r = await runWrite(base(f, { kind: 'setStatus', params: { row: '1', status: 'Applied' }, timeoutMs: 300 }));
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
  assert.match(r.message, /may or may not/);
  assert.equal(isWriteBusy(), false);
  f.setMode('ok');
  assert.equal((await runWrite(base(f, { kind: 'markPdfReady', params: { report: '3' } }))).ok, true);
});

test('bulk: runs in order inside one lock and reports the changed rows', async () => {
  const f = fake();
  const steps = [1, 2, 3].map((row) => ({ kind: 'setStatus', params: { row: String(row), status: 'Rejected' } }));
  const r = await runWriteSequence(steps, base(f));
  assert.equal(r.ok, true);
  assert.equal(r.failedAt, null);
  assert.deepEqual(r.changed.map((c) => c.params.row), ['1', '2', '3']);
  assert.deepEqual(f.calls().map((c) => c.argv[1]), ['1', '2', '3']);
  assert.equal(isWriteBusy(), false);
});

test('bulk: stops at the first failure, later rows never run, earlier rows are reported', async () => {
  const f = fake('ok');
  f.setMode('ok', { failArg: '2' });
  const steps = [1, 2, 3].map((row) => ({ kind: 'setStatus', params: { row: String(row), status: 'Rejected' } }));
  const r = await runWriteSequence(steps, base(f));
  assert.equal(r.ok, false);
  assert.equal(r.failedAt, 1);
  assert.match(r.failed.message, /Fake failure/);
  assert.deepEqual(r.changed.map((c) => c.params.row), ['1']);
  assert.equal(r.results.length, 2);
  assert.deepEqual(f.calls().map((c) => c.argv[1]), ['1', '2']);
  assert.equal(isWriteBusy(), false);
});

test('bulk: a step that fails validation stops the run before anything later runs', async () => {
  const f = fake();
  const r = await runWriteSequence([
    { kind: 'setStatus', params: { row: '1', status: 'Applied' } },
    { kind: 'setStatus', params: { row: 'x', status: 'Applied' } },
    { kind: 'setStatus', params: { row: '3', status: 'Applied' } },
  ], base(f));
  assert.equal(r.failedAt, 1);
  assert.equal(r.changed.length, 1);
  assert.equal(f.calls().length, 1);
  assert.equal((await runWriteSequence([], base(f))).ok, false);
});

test('writes obey the test guard and the minimal environment', async () => {
  const f = fake();
  const real = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
  const r = await runWrite({ jobSearchDir: real, dataDir: tmpdir(), kind: 'markPdfReady', params: { report: '1' } });
  assert.equal(r.ok, false);
  assert.match(r.error, /outside the temp folder/);
  await runWrite(base(f, { kind: 'markPdfReady', params: { report: '1' } }));
  const { env } = f.calls()[0];
  assert.equal(env.JOB_SEARCH_DATA_DIR, join(f.dataDir, 'career'));
  assert.equal(env.JOB_SEARCH_ROOT, undefined);
});

test('write fixtures hold the fields the pages read', () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'scripts');
  const s = JSON.parse(readFileSync(join(dir, 'set-status.json'), 'utf8'));
  for (const k of ['changed', 'num', 'company', 'role', 'oldStatus', 'newStatus']) assert.ok(k in s, k);
  const m = JSON.parse(readFileSync(join(dir, 'mark-pdf-ready.json'), 'utf8'));
  for (const k of ['changed', 'num', 'company', 'reportNum']) assert.ok(k in m, k);
  for (const n of ['tracker-delete.json', 'inbox-skip.json']) assert.equal(typeof JSON.parse(readFileSync(join(dir, n), 'utf8')).__text, 'string');
});

test('on Linux a started program is told where the screen is, and nothing more; not on other systems', () => {
  const host = { HOME: '/h', USER: 'u', TMPDIR: '/t', DISPLAY: ':0', XAUTHORITY: '/h/.x', SECRET: 's' };
  const { DISPLAY, XAUTHORITY, ...rest } = buildEnv('/d', host, 'linux');
  assert.deepEqual([DISPLAY, XAUTHORITY], [':0', '/h/.x']);
  assert.deepEqual(rest, buildEnv('/d', host, 'darwin'));
});
