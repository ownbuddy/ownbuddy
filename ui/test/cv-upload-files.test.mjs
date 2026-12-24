// A CV as a PDF or a Word file: the same confirm page and run as a text upload. Made-up data in temp folders, a fake textutil
// and a fake Claude; no real Claude and no network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createState } from '../src/state.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { deflateRawSync } from 'node:zlib';
import { docxText } from '../src/data/docx-text.mjs';
import { readRequestBody, MAX_CV_FILE } from '../src/multipart.mjs';
import { MAX_FORM_BYTES } from '../src/http.mjs';
import { Readable } from 'node:stream';
import { claudeCliArgs, verifyClaudeArgs, CAPS } from '../src/run/claude-args.mjs';
import { runKind as cvIngest } from '../src/run/run-kinds/cv-ingest.mjs';

const TOKEN = 'e'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const RUN_ID = '20261222-120000-0b0b0b0b';
const PDF = '%PDF-1.4\n(Example Person, made up)\n%%EOF';
// A small zip made by hand. size lies in the headers on purpose when `claim` is given.
function zip(entries, { claim } = {}) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, text] of entries) {
    const raw = Buffer.from(text);
    const data = deflateRawSync(raw);
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(claim ?? raw.length, 22); head.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(claim ?? raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    locals.push(head, n, data);
    central.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, dir, end]);
}
const para = (t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const xml = (body) => `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>`;
const DOCX = zip([['word/document.xml', xml(`${para('Example Person')}${para('Backend engineer at Example Co, 2020 to 2024.')}`)]]);
const B = 'XBOUNDARYx999';

function fakeProgram(dir, name, body) {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

async function rig() {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career'), { recursive: true });
  const started = [];
  const runs = { list: () => [], get: () => null, start(kind, params) { started.push({ kind, params }); return { ok: true, run: { id: RUN_ID } }; } };
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runs });
  const send = (path, type, body) => new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, Cookie: `lo_csrf=${TOKEN}`, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(body);
  });
  const upload = (name, data) => send('/career/do/cv-upload', `multipart/form-data; boundary=${B}`,
    Buffer.concat([Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${TOKEN}\r\n--${B}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n\r\n`), Buffer.from(data), Buffer.from(`\r\n--${B}--\r\n`)]));
  const confirm = (path) => send(path, 'application/x-www-form-urlencoded', `csrf=${TOKEN}`);
  const inputs = () => { const d = join(f.dataDir, 'ui-state', 'inputs'); return existsSync(d) ? readdirSync(d).flatMap((n) => readdirSync(join(d, n))) : []; };
  return { f, app, started, upload, confirm, inputs, close: () => app.close() };
}

test('a PDF: confirm page, nothing on disk before the confirm, then a run that reads only its own copy', async () => {
  const t = await rig();
  try {
    const r = await t.upload('my-cv.pdf', PDF);
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /File: my-cv\.pdf \(PDF, 1 KB\)/);
    assert.match(page.body, /Claude will read: your PDF/);
    assert.doesNotMatch(page.body, /your CV, profile and the files|your local files|--add-dir/);
    assert.match(page.body, /only the folder of this run/);
    assert.deepEqual(t.inputs(), []);
    assert.deepEqual(t.started, []);
    const c = await t.confirm(r.headers.location);
    assert.equal(c.headers.location, `/career/runs/${RUN_ID}`);
    assert.deepEqual(t.inputs(), ['cv-upload.pdf']);

    const stateDir = join(t.f.dataDir, 'ui-state');
    const state = createState(stateDir);
    const { params } = t.started[0];
    const b = cvIngest.build(params, { dataDir: t.f.dataDir, stateDir, runId: RUN_ID, state });
    const copy = join(stateDir, 'runs', RUN_ID, 'cv.pdf');
    assert.equal(readFileSync(copy, 'latin1'), PDF);
    assert.ok(b.prompt.includes(copy));
    assert.equal(b.scope, 'localReadOnly');
    assert.equal(b.files, false);
    assert.equal(b.tempCwd, true);
    const argv = verifyClaudeArgs(claudeCliArgs({ scope: b.scope, prompt: b.prompt, addDir: null, jobSearchDir: null, runDir: join(stateDir, 'runs', RUN_ID) }), CAPS.localReadOnly);
    assert.ok(!argv.includes('--add-dir'));

    cvIngest.ended({ id: RUN_ID, params }, state);
    assert.equal(existsSync(copy), false);
    assert.deepEqual(t.inputs(), []);
    assert.match(cvIngest.build(params, { dataDir: t.f.dataDir, stateDir, runId: RUN_ID, state }).error, /upload it again/);
  } finally { await t.close(); }
});

test('a PDF run through the runs manager with a fake Claude: a proposal to save the CV, and no copy is left', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  const stateDir = join(f.dataDir, 'ui-state');
  const state = createState(stateDir);
  const input = { inputId: '20261222-120000-0c0c0c0c', file: 'cv-upload.pdf' };
  state.writeInput(input.inputId, input.file, Buffer.from(PDF));
  const answer = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '<<cv:start>>\n# CV -- Example Person\n## Skills\n- **Code:** Go\n<<cv:end>>' });
  const claude = fakeProgram(f.root, 'claude', `cat <<'END'\n${answer}\nEND`);
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir ?? join(f.root, 'job-search'), dataDir: f.dataDir, kinds: { 'cv-ingest': cvIngest }, claudePath: claude, home: f.root });
  const { run } = runs.start('cv-ingest', { input });
  let now = runs.get(run.id);
  for (let i = 0; i < 200 && ['queued', 'running'].includes(now.status); i += 1) { await new Promise((ok) => setTimeout(ok, 50)); now = runs.get(run.id); }
  assert.equal(now.status, 'done', now.error);
  assert.equal(now.hasProposal, true);
  assert.equal(existsSync(join(stateDir, 'runs', run.id, 'cv.pdf')), false);
  assert.equal(existsSync(join(stateDir, 'inputs', input.inputId, input.file)), false);
});

test('a Word file: its text goes the same way as a text upload', async () => {
  const t = await rig();
  try {
    const r = await t.upload('my-cv.docx', DOCX);
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /File: my-cv\.docx \(\d+ characters\)/);
    assert.equal((await t.confirm(r.headers.location)).headers.location, `/career/runs/${RUN_ID}`);
    const { kind, params } = t.started[0];
    assert.equal(kind, 'cv-ingest');
    assert.match(page.body, /Claude gets no tool at all/);
    assert.match(page.body, /Allowed tools: none/);
    assert.doesNotMatch(page.body, /your CV, profile and the files|your local files|--add-dir/);
    const b = cvIngest.build(params, { dataDir: t.f.dataDir });
    assert.match(b.prompt, /Backend engineer at Example Co/);
    assert.equal(b.scope, 'noTools');
    assert.equal(b.tempCwd, true);
  } finally { await t.close(); }
});

test('a Word file that is broken or empty says what to do, and stages nothing', async () => {
  const cases = [[zip([['word/document.xml', xml('<w:p/>')]]), /No text was found/], [Buffer.from('PK\u0003\u0004 word/document.xml broken'), /could not be read\. Open it, save it as a PDF/]];
  for (const [data, pattern] of cases) {
    const t = await rig();
    try {
      const r = await t.upload('my-cv.docx', data);
      assert.equal(r.status, 400);
      assert.match(r.body, pattern);
      assert.deepEqual(t.inputs(), []);
    } finally { await t.close(); }
  }
});

test('Word text: header first, lists, tabs, entities; the fallback copy of a text box is not read twice', () => {
  const body = `<w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>R&amp;D lead</w:t><w:tab/><w:t>2024</w:t></w:r></w:p><mc:AlternateContent><mc:Choice>${para('In a box')}</mc:Choice><mc:Fallback>${para('In a box')}</mc:Fallback></mc:AlternateContent>`;
  const r = docxText(zip([['word/document.xml', xml(body)], ['word/header1.xml', xml(para('mia@example.com'))]]), 24000);
  assert.equal(r.text, 'mia@example.com\n- R&D lead\t2024\nIn a box\n');
});

test('a zip bomb is stopped by the real size, whatever its header says; too many entries too', () => {
  const huge = xml(para('a'.repeat(21 * 1024 * 1024)));
  assert.ok(zip([['word/document.xml', huge]]).length < 100 * 1024); // a small file that unpacks to a lot
  assert.deepEqual(docxText(zip([['word/document.xml', huge]], { claim: 100 }), 24000), { error: 'big' });
  const half = xml(`<w:p/>${' '.repeat(11 * 1024 * 1024)}`); // no words, so reading does not stop early
  assert.deepEqual(docxText(zip([['word/header1.xml', half], ['word/document.xml', half]]), 24000), { error: 'big' });
  const many = Array.from({ length: 1001 }, (_, i) => [`f${i}`, '']);
  assert.deepEqual(docxText(zip([...many, ['word/document.xml', xml(para('x'))]]), 24000), { error: 'big' });
});

test('an upload over the limit gets 413 at once, also just over the limit', async () => {
  const request413 = (length, body) => {
    const req = Readable.from(body);
    req.headers = { 'content-type': `multipart/form-data; boundary=${B}`, 'content-length': String(length) };
    return assert.rejects(readRequestBody(req, '/career/do/cv-upload'), { status: 413, message: /limit is 10 MB/ });
  };
  await request413(MAX_CV_FILE + MAX_FORM_BYTES + 1000, []); // answered from the declared size, no body waited for
  const t = await rig();
  try {
    // just over the file limit (read, then refused) and just over the whole body limit (refused from its size)
    for (const size of [MAX_CV_FILE + 1000, MAX_CV_FILE + MAX_FORM_BYTES + 1000]) {
      const r = await t.upload('cv.pdf', `%PDF-${'x'.repeat(size - 5)}`);
      assert.equal(r.status, 413);
      assert.match(r.body, /limit is 10 MB/);
    }
  } finally { await t.close(); }
});

test('a PDF run left over by a restart: its copies are removed when it is restored as interrupted', () => {
  const f = makeFakeRoot();
  made.push(f.root);
  const stateDir = join(f.dataDir, 'ui-state');
  const state = createState(stateDir);
  const runId = '20261222-120000-0d0d0d0d';
  const input = { inputId: '20261222-120000-0e0e0e0e', file: 'cv-upload.pdf' };
  state.writeInput(input.inputId, input.file, Buffer.from(PDF));
  state.writeIn(runId, 'cv.pdf', Buffer.from(PDF));
  state.writeIn(runId, 'meta.json', JSON.stringify({ id: runId, kind: 'cv-ingest', status: 'running', params: { input } }));
  const runs = createRuns({ stateDir, jobSearchDir: join(f.root, 'job-search'), dataDir: f.dataDir, kinds: { 'cv-ingest': cvIngest }, home: f.root });
  assert.equal(runs.get(runId).status, 'interrupted');
  assert.equal(existsSync(join(stateDir, 'runs', runId, 'cv.pdf')), false);
  assert.equal(existsSync(join(stateDir, 'inputs', input.inputId, input.file)), false);
});

test('a PDF Claude cannot read says so in plain words', () => {
  const r = cvIngest.finalize('<<cv:error>>{"reason":"unreadable"}', { params: { input: { file: 'cv-upload.pdf' } } });
  assert.equal(r.proposal, null);
  assert.match(r.message, /could not read this PDF/);
});
