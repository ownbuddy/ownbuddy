// Getting ready: the optional paper size item. Made-up facts, temp folders, fake design status. No Claude, no browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChecklist } from '../src/data/getting-ready.mjs';
import { startApp, get } from './helpers.mjs';

const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const TOKEN = 'e'.repeat(64);
const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const H = 'ab'.repeat(32);

test('the item is optional: counts and allDone do not change, and nobody who was done becomes not done', () => {
  const base = { claudeFound: true, claudeState: 'ok', cvExists: true, doctor: { missing: [], unpersonalized: [] }, careerOn: true };
  const without = buildChecklist(base);
  for (const paper of [null, { setting: null, hash: H }, { setting: 'a4', hash: H }, { setting: 'letter', hash: H }]) {
    const l = buildChecklist({ ...base, paper });
    assert.equal(l.doneCount, without.doneCount);
    assert.equal(l.requiredCount, without.requiredCount);
    assert.equal(l.allDone, without.allDone);
  }
  assert.equal(without.items.some((i) => i.id === 'paper'), false);
  const item = buildChecklist({ ...base, paper: { setting: null, hash: H } }).items.find((i) => i.id === 'paper');
  assert.equal(item.required, false);
  assert.equal(item.done, false);
  assert.match(item.sentence, /A4 is used in Europe, Letter in the United States\./);
  assert.equal(buildChecklist({ ...base, paper: { setting: 'a4', hash: H } }).items.find((i) => i.id === 'paper').done, true);
});

async function rig({ browser = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gr-paper-')));
  made.push(root);
  const dataDir = join(root, 'data');
  const file = join(dataDir, 'career', 'config', 'profile.yml');
  mkdirSync(join(dataDir, 'career', 'config'), { recursive: true });
  mkdirSync(join(root, 'job-search'));
  symlinkSync(join(REAL, 'ui-write.mjs'), join(root, 'job-search', 'ui-write.mjs'));
  writeFileSync(file, '# made up\ncv:\n  template: modern # keep\n');
  const designRun = async () => {
    const t = readFileSync(file, 'utf8');
    const m = /page_format: "?(a4|letter)"?/.exec(t);
    return { stdout: JSON.stringify({ ok: true, usable: true, chosen: 'modern', design: { name: 'modern', displayName: 'modern', layer: 'built-in', noPlaceFor: [] }, problem: null,
      designs: [{ name: 'modern', displayName: 'modern', layer: 'built-in', own: false, usable: true, problem: null, noPlaceFor: [], hash: 'x' }],
      look: { colour: 'normal', textSize: 'normal', spacing: 'normal', pageFormat: m ? m[1] : null, showPhoto: true }, paper: {}, browser: { present: browser }, settingsHash: sha(t), hasPhoto: false }) };
  };
  const app = await startApp({ csrfToken: TOKEN, dataDir, rootDir: root, designRun });
  const post = (path, body) => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: { Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  return { app, post, file };
}

test('the page offers A4, Letter and by the country; the result links back to Getting ready', async () => {
  const t = await rig();
  try {
    const page = (await get(t.app.port, '/getting-ready')).body;
    assert.match(page, /action="\/career\/do\/design-set"/);
    assert.match(page, /A4 is used in Europe, Letter in the United States\./);
    for (const w of ['By the country of the job', '>A4<', '>Letter<']) assert.ok(page.includes(w), w);
    const hash = /name="expectHash" value="([0-9a-f]{64})"/.exec(page)[1];
    const d = await t.post('/career/do/design-set', `expectHash=${hash}&pageFormat=a4&back=/getting-ready`);
    assert.equal(d.status, 303, d.body);
    assert.match((await get(t.app.port, d.headers.location)).body, /Paper size: Not chosen yet → A4/);
    const c = await t.post(d.headers.location, '');
    assert.equal(c.status, 303);
    assert.match((await get(t.app.port, c.headers.location)).body, /<a href="\/getting-ready">Back to Getting ready<\/a>/);
    assert.match(readFileSync(t.file, 'utf8'), /page_format: "?a4"?/);
    assert.match(readFileSync(t.file, 'utf8'), /template: modern # keep/);
    assert.match((await get(t.app.port, '/getting-ready')).body, /Your paper size is A4\./);
  } finally { await t.app.close(); }
});

test('cancel on the confirm page leads back to Getting ready', async () => {
  const t = await rig();
  try {
    const hash = /name="expectHash" value="([0-9a-f]{64})"/.exec((await get(t.app.port, '/getting-ready')).body)[1];
    const d = await t.post('/career/do/design-set', `expectHash=${hash}&pageFormat=letter&back=/getting-ready`);
    const c = await t.post(d.headers.location, 'cancel=1');
    assert.equal(c.headers.location, '/getting-ready');
  } finally { await t.app.close(); }
});

test('without the PDF browser the item is not offered', async () => {
  const t = await rig({ browser: false });
  try { assert.doesNotMatch((await get(t.app.port, '/getting-ready')).body, /Paper size/); } finally { await t.app.close(); }
});
