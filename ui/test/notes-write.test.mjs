// The Notes tab's writes and background jobs, with made-up topics only: the file helpers, the add note / new topic /
// recording routes (plan, confirm, cancel, CSRF), the streaming upload, and the two runs (fake transcribe script, fake Claude).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, chmodSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { startApp, get, writeFiles, makeTemp } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { parseSummary } from '../src/run/run-kinds/notes-summary.mjs';
import { planShellRun } from '../src/run/script-launch.mjs';
import { addToSection, setSection, setIndexCell, addNote, newTopic, addReminders, saveCall, recordingBase, slugOf } from '../src/data/notes-write.mjs';
import { readTopic, readIndex } from '../src/data/notes.mjs';

const TOKEN = 'n'.repeat(64);
const INDEX = '| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Sample shop | A made-up shop | sample-shop | 2026-12-01 | Early projects | Discussing |\n';
const NOTES = '# Sample shop\n\n## Where it stands\nOld text.\n\n## People\n\n## Open points\n- Fix the cart\n\n## Decisions\n\n## Notes\n### 2026-12-01: First\nHello.\n';
const REMINDERS = '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-30 | Made-up | other | x | open | |\n\n## Done\n\n| Due | What |\n|---|---|\n';
const SUMMARY = '<<call:start>>\n# Made-up weekly call\n\n## Summary\nWe talked.\n\n## My action points\n- Send the list by 2026-12-20\n<<call:end>>\n<<notes:json>>{"stands":"New stand.","open":["Pick a host","Fix the cart"],"reminders":[{"due":"2026-12-20","what":"Send the list"},{"due":"soon","what":"bad date"}]}';

function seed(dataDir) {
  writeFiles(dataDir, { 'notes/index.md': INDEX, 'notes/sample-shop/notes.md': NOTES, 'reminders.md': REMINDERS });
}

test('section helpers: newest note on top, a missing section is added, an index cell is set', () => {
  const t = addToSection(NOTES, 'Notes', '### 2026-12-18: Second\nHi.', { top: true });
  assert.ok(t.indexOf('2026-12-18: Second') < t.indexOf('2026-12-01: First'));
  assert.match(addToSection('# X\n', 'Notes', '### a'), /## Notes\n\n### a\n$/);
  assert.match(setSection(NOTES, 'Where it stands', 'New.'), /## Where it stands\n\nNew.\n\n## People/);
  assert.match(setIndexCell(INDEX, 'sample-shop', 'Last note', '2026-12-18'), /\| sample-shop \| 2026-12-18 \|/);
  assert.equal(slugOf('  Hello, World! '), 'hello-world');
});

test('addNote, newTopic, reminders and saveCall write only what the README says', () => {
  const t = makeTemp();
  try {
    seed(t.dataDir);
    addNote(t.dataDir, 'sample-shop', { date: '2026-12-18', title: 'A | title', text: '## not a heading\nbody' });
    const topic = readTopic(t.dataDir, 'sample-shop');
    assert.equal(topic.timeline[0].date, '2026-12-18');
    assert.equal(topic.timeline[0].title, 'A title');
    assert.doesNotMatch(topic.text, /^## not a heading/m);
    assert.equal(readIndex(t.dataDir)[0].last, '2026-12-18');
    const folder = newTopic(t.dataDir, { name: 'Made-up idea', what: 'Just testing', group: 'Personal', today: '2026-12-18' });
    assert.equal(folder, 'made-up-idea');
    assert.deepEqual(readIndex(t.dataDir).map((r) => [r.folder, r.group]), [['sample-shop', 'Early projects'], ['made-up-idea', 'Personal']]);
    assert.ok(existsSync(join(t.dataDir, 'notes', folder, 'recordings')));
    assert.throws(() => newTopic(t.dataDir, { name: 'Made-up idea', what: '', group: 'Personal', today: '2026-12-18' }));
    assert.throws(() => newTopic(t.dataDir, { name: 'confirm', what: '', group: 'Personal', today: '2026-12-18' }));
    assert.equal(addReminders(t.dataDir, [{ due: '2026-12-21', what: 'One | two', source: 's', note: '' }]), 1);
    const rem = readFileSync(join(t.dataDir, 'reminders.md'), 'utf8');
    assert.ok(rem.indexOf('One two') < rem.indexOf('## Done'));
    const msg = saveCall(t.dataDir, 'sample-shop', '2026-12-19-weekly', '2026-12-19', parseSummary(SUMMARY));
    assert.equal(msg, 'Saved the call summary and 1 reminder.');
    const after = readTopic(t.dataDir, 'sample-shop');
    assert.equal(after.timeline[0].kind, 'Call');
    assert.match(after.stands, /New stand/);
    assert.match(after.open, /Pick a host \(2026-12-19\)/);
    assert.equal(after.open.match(/Fix the cart/g).length, 1);
    assert.match(readFileSync(join(t.dataDir, 'reminders.md'), 'utf8'), /\| 2026-12-20 \| Sample shop: Send the list \| notes \| notes\/sample-shop\/2026-12-19-weekly.md \|/);
    assert.throws(() => saveCall(t.dataDir, 'sample-shop', '2026-12-19-weekly', '2026-12-19', parseSummary(SUMMARY)), /exists/);
    mkdirSync(join(t.dataDir, 'notes', 'sample-shop', 'recordings'));
    writeFileSync(join(t.dataDir, 'notes', 'sample-shop', 'recordings', '2026-12-19-weekly.m4a'), 'x');
    assert.equal(recordingBase(t.dataDir, 'sample-shop', '2026-12-19', 'Weekly'), '2026-12-19-weekly-2');
  } finally { t.cleanup(); }
});

test('parseSummary: needs the envelope and a title; bad JSON keeps the call', () => {
  assert.equal(parseSummary('no envelope'), null);
  assert.equal(parseSummary('<<call:start>>\nno title\n<<call:end>>'), null);
  const p = parseSummary('<<call:start>>\n# T\n## Summary\nx\n<<call:end>>\n<<notes:json>>{bad');
  assert.equal(p.markdown, '# T\n## Summary\nx');
  assert.deepEqual(p.open, []);
});

test('the shell job list: one script, exact argument count, paths only inside the data folder', () => {
  const f = makeFakeRoot();
  const inside = join(f.dataDir, 'notes', 'a', 'recordings');
  assert.match(planShellRun({ key: 'nope', args: [] }, f).error, /not on the list/);
  assert.match(planShellRun({ key: 'notesRecording', args: [inside, inside] }, f).error, /arguments/);
  assert.match(planShellRun({ key: 'notesRecording', args: ['/etc/passwd', inside, 'en'] }, f).error, /arguments/);
  assert.match(planShellRun({ key: 'notesRecording', args: [`${inside}/../../../../x`, inside, 'en'] }, f).error, /arguments/);
  assert.match(planShellRun({ key: 'notesRecording', args: [inside, inside, '--evil'] }, f).error, /arguments/);
  const ok = planShellRun({ key: 'notesRecording', args: [join(inside, 'x.mp3'), inside, 'ta'] }, f);
  assert.equal(ok.program, '/bin/zsh');
  assert.equal(ok.argv[0], join(f.root, 'scripts', 'notes-recording.sh'));
  assert.match(ok.env.PATH, /homebrew/);
});

test('recording runs: transcribe on this Mac, then a Claude summary with no tools, then the app saves it', async () => {
  const f = makeFakeRoot();
  seed(f.dataDir);
  const rec = join(f.dataDir, 'notes', 'sample-shop', 'recordings');
  mkdirSync(rec, { recursive: true });
  writeFileSync(join(rec, '2026-12-19-weekly.m4a'), 'made-up sound');
  writeFileSync(join(rec, '2026-12-19-weekly.typed.md'), 'Typed during the call.\n');
  mkdirSync(join(f.root, 'scripts'), { recursive: true });
  const script = join(f.root, 'scripts', 'notes-recording.sh');
  writeFileSync(script, '#!/bin/sh\nb=$(basename "$1")\necho "[00:00] Made-up words." > "$2/${b%.*}.english.txt"\n'); // POSIX sh: the GitHub check has no zsh
  chmodSync(script, 0o755);
  const fc = makeFakeClaude(f.root, { lines: [{ type: 'result', subtype: 'success', result: SUMMARY, total_cost_usd: 0 }] });
  const runs = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds: RUN_KINDS, shell: '/bin/sh' });
  const started = runs.start('notes-transcribe', { topic: 'sample-shop', base: '2026-12-19-weekly', file: '2026-12-19-weekly.m4a', lang: 'ta', date: '2026-12-19' });
  assert.ok(started.ok);
  const settled = () => runs.list().filter((r) => !['queued', 'running'].includes(r.status));
  const t0 = Date.now();
  while (settled().length < 2 && Date.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 50));
  const list = runs.list().sort((a, b) => (a.kind < b.kind ? -1 : 1));
  assert.deepEqual(list.map((r) => [r.kind, r.status]), [['notes-summary', 'done'], ['notes-transcribe', 'done']], JSON.stringify(list.map((r) => r.error)));
  const argv = fc.calls()[0].argv;
  assert.ok(!argv.includes('--add-dir') && !argv.includes('--allowedTools'), 'the summary run gets no folder and no tool');
  assert.match(argv[argv.indexOf('-p') + 1], /Typed during the call[\s\S]*Made-up words/);
  assert.ok(existsSync(join(f.dataDir, 'notes', 'sample-shop', '2026-12-19-weekly.md')));
  assert.match(list[0].message, /Saved the call summary/);
});

// ---- routes ----
function stubRuns() {
  const started = [];
  return { started, list: () => [], get: () => null, start(kind, params) { started.push({ kind, params }); return { ok: true, run: { id: 'x' } }; } };
}
async function rig(opts = {}) {
  const t = makeTemp();
  seed(t.dataDir);
  const runs = stubRuns();
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, runs, ...opts });
  const send = (path, headers, body) => new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => {
      let s = ''; res.setEncoding('utf8'); res.on('data', (c) => (s += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: s }));
    });
    req.on('error', fail); req.end(body);
  });
  const post = (path, body = '', token = TOKEN) => send(path, { 'Content-Type': 'application/x-www-form-urlencoded' }, `csrf=${token}${body ? `&${body}` : ''}`);
  const B = 'XNOTESb0und4ry';
  const upload = (fields, file, token = TOKEN) => {
    const text = (n, v) => `--${B}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
    const body = (token ? text('csrf', token) : '') + Object.entries(fields).map(([n, v]) => text(n, v)).join('')
      + (file ? `--${B}\r\nContent-Disposition: form-data; name="file"; filename="${file[0]}"\r\nContent-Type: audio/mpeg\r\n\r\n${file[1]}\r\n` : '') + `--${B}--\r\n`;
    return send('/notes/do/recording-add', { 'Content-Type': `multipart/form-data; boundary=${B}` }, body);
  };
  const confirmOf = (r) => r.headers.location;
  return { t, app, runs, post, upload, confirmOf, close: async () => { await app.close(); t.cleanup(); } };
}

test('topic page and /notes show the forms; Record now is a static script; microphone allowed for this site only', async () => {
  const r = await rig();
  try {
    const page = await get(r.app.port, '/notes/sample-shop');
    assert.equal(page.status, 200);
    for (const s of ['action="/notes/do/note-add"', 'action="/notes/do/recording-add" enctype="multipart/form-data"', 'id="record-panel" class="record-panel" hidden', 'src="/static/notes-record.js"', 'name="csrf"', 'Apple or Google']) assert.ok(page.body.includes(s), s);
    assert.doesNotMatch(page.body, /style="/);
    assert.equal(page.headers['permissions-policy'], 'microphone=(self), camera=(), geolocation=()');
    const list = await get(r.app.port, '/notes');
    assert.ok(list.body.includes('action="/notes/do/topic-new"'));
    const js = await get(r.app.port, '/static/notes-record.js');
    assert.equal(js.status, 200);
    assert.match(js.body, /MediaRecorder/);
  } finally { await r.close(); }
});

test('add a note: plan, confirm page, then the note; cancel writes nothing; a bad token is refused', async () => {
  const r = await rig();
  try {
    const bad = await r.post('/notes/do/note-add', 'topic=sample-shop&text=x', 'f'.repeat(64));
    assert.equal(bad.status, 403);
    assert.equal((await r.post('/notes/do/note-add', 'topic=nope&text=x')).status, 400);
    assert.equal((await r.post('/notes/do/note-add', 'topic=sample-shop&text=')).status, 400);
    const cancelled = await r.post('/notes/do/note-add', 'topic=sample-shop&text=Never');
    assert.equal((await r.post(r.confirmOf(cancelled), 'cancel=1')).headers.location, '/notes/sample-shop');
    const first = await r.post('/notes/do/note-add', 'topic=sample-shop&title=Made-up&text=Hello+there');
    assert.equal(first.status, 303);
    const page = await get(r.app.port, r.confirmOf(first));
    assert.match(page.body, /Add a note to Sample shop/);
    const done = await r.post(r.confirmOf(first));
    assert.equal(done.headers.location, '/notes/sample-shop');
    assert.equal((await r.post(r.confirmOf(first))).status, 404, 'a plan works once');
    const text = readFileSync(join(r.t.dataDir, 'notes', 'sample-shop', 'notes.md'), 'utf8');
    assert.match(text, /### 2026-12-09: Made-up\n\nHello there/);
    assert.doesNotMatch(text, /Never/);
  } finally { await r.close(); }
});

test('new topic: made after the confirm, a taken name is refused, the tab turned off refuses it', async () => {
  const r = await rig();
  try {
    assert.equal((await r.post('/notes/do/topic-new', 'name=Sample+shop')).status, 400);
    const p = await r.post('/notes/do/topic-new', 'name=Made-up+plan&what=Testing&group=Personal');
    assert.equal((await r.post(r.confirmOf(p))).headers.location, '/notes/made-up-plan');
    assert.equal((await get(r.app.port, '/notes/made-up-plan')).status, 200);
  } finally { await r.close(); }
  const off = await rig({ modules: { notes: false } });
  try {
    const p = await off.post('/notes/do/topic-new', 'name=Other');
    assert.match(p.body, /turned off/);
    assert.equal(readIndex(off.t.dataDir).length, 1);
  } finally { await off.close(); }
});

test('recording upload: streamed to the upload folder, moved into the topic after the confirm, then the transcribe run starts', async () => {
  const r = await rig();
  const uploads = join(r.t.dataDir, 'ui-state', 'notes-uploads');
  try {
    assert.equal((await r.upload({ topic: 'sample-shop', lang: 'ta' }, ['call.mp3', 'x'], 'f'.repeat(64))).status, 403);
    assert.equal((await r.upload({ topic: 'sample-shop', lang: 'ta' }, ['call.exe', 'x'])).status, 400);
    assert.equal((await r.upload({ topic: 'sample-shop', lang: 'xx' }, ['call.mp3', 'x'])).status, 400);
    assert.deepEqual(readdirSync(uploads), [], 'refused uploads leave no file');
    const sound = 'made-up sound \r\n--not-the-boundary\r\n'.repeat(5000);
    const p = await r.upload({ topic: 'sample-shop', date: '2026-12-19', name: 'Weekly call', lang: 'ta', typed: 'Typed notes', live: '' }, ['call.m4a', sound]);
    assert.equal(p.status, 303);
    assert.match((await get(r.app.port, r.confirmOf(p))).body, /Tamil and English/);
    assert.equal(readdirSync(uploads).length, 1);
    assert.equal((await r.post(r.confirmOf(p))).headers.location, '/notes/sample-shop');
    const rec = join(r.t.dataDir, 'notes', 'sample-shop', 'recordings');
    assert.equal(readFileSync(join(rec, '2026-12-19-weekly-call.m4a'), 'utf8'), sound);
    assert.equal(readFileSync(join(rec, '2026-12-19-weekly-call.typed.md'), 'utf8'), 'Typed notes\n');
    assert.deepEqual(readdirSync(uploads), []);
    assert.deepEqual(r.runs.started, [{ kind: 'notes-transcribe', params: { topic: 'sample-shop', base: '2026-12-19-weekly-call', file: '2026-12-19-weekly-call.m4a', lang: 'ta', date: '2026-12-19' } }]);
    const c = await r.upload({ topic: 'sample-shop', lang: 'en' }, ['clip.mov', 'video']);
    await r.post(r.confirmOf(c), 'cancel=1');
    assert.deepEqual(readdirSync(uploads), [], 'cancel removes the upload');
  } finally { await r.close(); }
});

test('streamUpload: a boundary split across tiny chunks, the token checked before the file, cleanup after an error', async () => {
  const { Readable } = await import('node:stream');
  const { streamUpload } = await import('../src/upload-stream.mjs');
  const { createWriteStream, rmSync } = await import('node:fs');
  const t = makeTemp();
  try {
    const B = 'bNd';
    const data = 'a\r\n--bN\r\n--bNx'.repeat(50);
    const body = `--${B}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\ntok\r\n--${B}\r\nContent-Disposition: form-data; name="file"; filename="x.mp3"\r\n\r\n${data}\r\n--${B}--\r\n`;
    const req = (text, step) => Object.assign(Readable.from(Array.from({ length: Math.ceil(text.length / step) }, (_, i) => Buffer.from(text.slice(i * step, i * step + step)))), { headers: { 'content-type': `multipart/form-data; boundary=${B}` } });
    const open = (n) => createWriteStream(join(t.dataDir, n));
    const drop = (p) => rmSync(p, { force: true });
    for (const step of [1, 3, 7, 4096]) {
      const seen = [];
      const r = await streamUpload(req(body, step), { open, drop, limit: 1e6, beforeFile: (f) => seen.push(f.get('csrf')) });
      assert.deepEqual(seen, ['tok']);
      assert.equal(readFileSync(r.file.path, 'utf8'), data, `chunk size ${step}`);
    }
    await assert.rejects(streamUpload(req(body, 5), { open, drop, limit: 1e6, beforeFile: () => { throw new Error('bad token'); } }), /bad token/);
    await assert.rejects(streamUpload(req(body, 50), { open, drop, limit: 300, beforeFile: () => {} }), /too big/);
    assert.deepEqual(readdirSync(t.dataDir).filter((n) => n.endsWith('.upload')).length, 4, 'only the four good uploads are left');
  } finally { t.cleanup(); }
});
