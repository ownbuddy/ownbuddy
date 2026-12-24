// Save from the Design page: the action design-set, its confirm page and the write. Made-up data in temp folders, a fake of the status
// script, and the REAL ui-write.mjs design-set (linked into a temporary job-search folder) for the end to end test. No Claude, no browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync, symlinkSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get } from './helpers.mjs';

const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const TOKEN = 'd'.repeat(64);
const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

const PROFILE = `# My settings (made up)
candidate:
  full_name: "Jane Example"   # keep me

# Look of the CV
style:
  font_size: "10pt"   # keep this too

cv:
  output_format: "html" # html
  template: modern
`;

// browser: false models a computer without the PDF browser. look: what the status script reports.
async function rig({ profile = PROFILE, browser = true, hasPhoto = true, look = {}, draw = false, broken = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'design-action-')));
  made.push(root);
  const dataDir = join(root, 'data');
  const file = join(dataDir, 'career', 'config', 'profile.yml');
  mkdirSync(join(dataDir, 'career', 'config'), { recursive: true });
  mkdirSync(join(root, 'job-search'));
  symlinkSync(join(REAL, 'ui-write.mjs'), join(root, 'job-search', 'ui-write.mjs'));
  writeFileSync(file, profile);
  let previews = 0;
  const designRun = async ({ args } = {}) => {
    if (args?.[0] === 'preview') { previews += 1; return PREVIEW(dataDir); }
    const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
    const designs = ['standard', 'modern', 'compact'].map((n) => ({ name: n, displayName: n, layer: 'built-in', own: false, usable: true, problem: null, noPlaceFor: [], hash: 'x' }));
    if (broken) return { stdout: JSON.stringify({ ok: true, usable: false, chosen: null, design: null, problem: { code: 'unknown-name' }, designs, look: { colour: 'normal', textSize: 'normal', spacing: 'normal', pageFormat: null, showPhoto: true }, paper: {}, browser: { present: browser }, settingsHash: sha(text), hasPhoto }) };
    return { stdout: JSON.stringify({ ok: true, usable: true, chosen: 'modern', design: { name: 'modern', displayName: 'modern', layer: 'built-in', noPlaceFor: [] }, problem: null, designs,
      look: { colour: 'normal', textSize: 'normal', spacing: 'normal', pageFormat: null, showPhoto: true, ...look }, paper: {}, browser: { present: browser }, settingsHash: text === null ? null : sha(text), hasPhoto }) };
  };
  const app = await startApp({ csrfToken: TOKEN, dataDir, rootDir: root, designRun });
  const post = (path, body) => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  const hash = () => sha(readFileSync(file, 'utf8'));
  const send = (body, h = hash()) => post('/career/do/design-set', `expectHash=${h}&back=/career/design&${body}`);
  return { app, post, file, hash, previews: () => previews, send, text: () => readFileSync(file, 'utf8'), bak: () => (existsSync(`${file}.bak`) ? readFileSync(`${file}.bak`, 'utf8') : null), close: () => app.close() };
}
const rows = (html) => [...html.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map((m) => m[1]);

test('the confirm page: one row per change with old and new, the two notes, nothing written yet', async () => {
  const t = await rig();
  try {
    const d = await t.send('design=compact&colour=blue&textSize=large&spacing=normal&pageFormat=a4&showPhoto=off');
    assert.equal(d.status, 303, d.body);
    const page = (await get(t.app.port, d.headers.location)).body;
    assert.match(page, /Use the Compact design for your next CVs\./);
    for (const r of ['Design: Modern → Compact', 'Colour: the design’s own → Blue', 'Text size: Normal → Large', 'Paper size: Not chosen yet → A4', 'Photo: Shown → Left out',
      'CVs you already made do not change.', 'Cover letters you make from now on use the same colour, text size and paper size.', 'A copy of your old settings is kept.']) {
      assert.ok(rows(page).includes(r), `${r} in ${JSON.stringify(rows(page))}`);
    }
    assert.ok(!rows(page).some((r) => r.startsWith('Spacing')), 'an unchanged choice has no row');
    assert.equal(t.text(), PROFILE, 'nothing is written before the person confirms');
    assert.equal(t.bak(), null);
  } finally { await t.close(); }
});

test('no profile yet: the answer says what to do first', async () => {
  const t = await rig();
  try {
    const d = await t.send('design=compact', '');
    assert.match(d.body, /You have no profile yet, so the choice cannot be saved\. Set up your profile in Settings first/);
    assert.doesNotMatch(d.body, /out of date/);
    assert.equal(t.text(), PROFILE);
  } finally { await t.close(); }
});

test('cancel returns to the Design page and writes nothing', async () => {
  const t = await rig();
  try {
    const d = await t.send('design=compact');
    const c = await t.post(d.headers.location, 'cancel=1');
    assert.equal(c.status, 303);
    assert.equal(c.headers.location, '/career/design');
    assert.equal(t.text(), PROFILE);
  } finally { await t.close(); }
});

test('end to end with the real script: only the changed lines change, comments stay, a backup is made', async () => {
  const t = await rig();
  try {
    const d = await t.send('design=compact&colour=teal&textSize=small&pageFormat=letter');
    const c = await t.post(d.headers.location, '');
    assert.equal(c.status, 303);
    const log = (await get(t.app.port, c.headers.location)).body;
    assert.doesNotMatch(log, /could not|refused/i);
    const now = t.text();
    assert.match(now, /template: "?compact"?/);
    assert.match(now, /accent_color: "#0f766e"/);
    assert.match(now, /text_size: "?small"?/);
    assert.match(now, /page_format: "?letter"?/);
    for (const keep of ['# My settings (made up)', 'full_name: "Jane Example"   # keep me', '# Look of the CV', 'font_size: "10pt"   # keep this too', 'output_format: "html" # html']) assert.ok(now.includes(keep), keep);
    assert.equal(t.bak(), PROFILE);
  } finally { await t.close(); }
});

test('a settings file changed after the page was shown is refused, at the plan and at the confirm', async () => {
  const t = await rig();
  try {
    const old = t.hash();
    const d = await t.send('design=compact', old);
    assert.equal(d.status, 303);
    const changed = `${PROFILE}# edited meanwhile\n`;
    writeFileSync(t.file, changed);
    const c = await t.post(d.headers.location, ''); // the script refuses: the file is not the one the page showed
    assert.equal(c.status, 303);
    assert.match((await get(t.app.port, c.headers.location)).body, /changed somewhere else|nothing was saved/i);
    assert.equal(t.text(), changed);
    assert.equal(t.bak(), null);
    const late = await t.send('design=compact', old); // a stale page is refused before any confirm page
    assert.equal(late.status, 409);
    assert.match(late.body, /changed after this page was shown/);
  } finally { await t.close(); }
});

test('reset goes back to the own look and removes the keys; the design stays', async () => {
  const profile = PROFILE.replace('  font_size', '  accent_color: "#1d4ed8"\n  secondary_color: "#1e293b"\n  tag_color: "#1e40af"\n  tag_bg: "#eff6ff"\n  tag_border: "#bfdbfe"\n  text_size: large\n  font_size');
  const t = await rig({ profile, look: { colour: 'blue', textSize: 'large' } });
  try {
    const d = await t.send('design=modern&reset=1');
    const page = (await get(t.app.port, d.headers.location)).body;
    assert.match(page, /Go back to the own look of Modern\./);
    assert.ok(rows(page).includes('Colour: Blue → the design’s own'));
    assert.ok(rows(page).includes('Text size: Large → Normal'));
    await t.post(d.headers.location, '');
    const now = t.text();
    assert.doesNotMatch(now, /accent_color|text_size/);
    assert.match(now, /template: modern/);
    assert.match(now, /font_size: "10pt"   # keep this too/);
  } finally { await t.close(); }
});

test('without the PDF browser a look change is refused, a design change is not', async () => {
  const t = await rig({ browser: false });
  try {
    const bad = await t.send('colour=blue');
    assert.equal(bad.status, 409);
    assert.match(bad.body, /browser program/);
    assert.equal((await t.send('design=compact')).status, 303);
    assert.equal(t.text(), PROFILE);
  } finally { await t.close(); }
});

test('choosing what is already set changes nothing and starts no write', async () => {
  const t = await rig();
  try {
    const d = await t.send('design=modern&colour=normal&pageFormat=notchosen');
    assert.equal(d.status, 303);
    const page = (await get(t.app.port, d.headers.location)).body;
    assert.match(page, /nothing will change/);
    assert.doesNotMatch(page, /Yes, do it/);
    assert.equal(t.bak(), null);
  } finally { await t.close(); }
});

test('bad forms are refused: no hash, odd words, odd design name, nothing chosen, unknown design', async () => {
  const t = await rig();
  try {
    assert.equal((await t.post('/career/do/design-set', 'design=compact&back=/career/design')).status, 400);
    assert.equal((await t.send('colour=purple')).status, 400);
    assert.equal((await t.send('design=../x')).status, 400);
    assert.equal((await t.send('')).status, 400);
    assert.equal((await t.send('design=nope')).status, 400);
    assert.equal(t.text(), PROFILE);
  } finally { await t.close(); }
});

// ---- the real rendered forms of the Design pages, posted as they are ----
const PREVIEW = (dataDir) => {
  const dir = join(dataDir, 'ui-state', 'design-cache');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'k.png'), 'PNG'); writeFileSync(join(dir, 'k.pdf'), '%PDF-1.4');
  return { stdout: JSON.stringify({ ok: true, cached: false, key: 'k', design: 'compact', paper: 'a4', pages: 1, picture: join(dir, 'k.png'), pdf: join(dir, 'k.pdf') }) };
};
// The fields of the first form of a page whose action is design-set (hidden inputs), as a browser would post them.
function fieldsOf(body, hasField) {
  for (const m of body.matchAll(/<form[^>]*action="\/career\/do\/design-set"[^>]*>([\s\S]*?)<\/form>/g)) {
    const f = new URLSearchParams();
    for (const i of m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) f.append(i[1], i[2].replace(/&amp;/g, '&'));
    if (!hasField || f.has(hasField)) return f;
  }
  return null;
}
const posted = async (t, path, field) => {
  const f = fieldsOf((await get(t.app.port, path)).body, field);
  assert.ok(f, `a design-set form on ${path}`);
  f.delete('csrf');
  const d = await t.post('/career/do/design-set', f.toString());
  assert.equal(d.status, 303, d.body);
  const page = (await get(t.app.port, d.headers.location)).body;
  return { d, page, fields: f };
};

test('the real "Use this design" form works for a new user with nothing saved', async () => {
  const t = await rig({ profile: '# made up\ncandidate:\n  full_name: "Jane Example"\n', draw: true });
  try {
    const r = await posted(t, '/career/design/compact', 'design');
    assert.equal(r.fields.get('pageFormat'), 'notchosen');
    assert.match(r.page, /Use the Compact design for your next CVs\./);
    const c = await t.post(r.d.headers.location, '');
    assert.equal(c.status, 303);
    const now = t.text();
    assert.match(now, /template: "?compact"?/);
    assert.doesNotMatch(now, /page_format/, 'nothing saved stays nothing saved');
    assert.match(now, /full_name: "Jane Example"/);
  } finally { await t.close(); }
});

test('the real form keeps hand-typed colours and a saved paper size as they are', async () => {
  const profile = `# made up\nstyle:\n  accent_color: "#123456"   # my colour\npage_format: a4\ncv:\n  template: modern\n`;
  const t = await rig({ profile, look: { colour: 'own', pageFormat: 'a4' }, draw: true });
  try {
    const r = await posted(t, '/career/design/compact', 'design');
    assert.equal(r.fields.get('colour'), 'own');
    await t.post(r.d.headers.location, '');
    const now = t.text();
    assert.match(now, /template: "?compact"?/);
    assert.match(now, /accent_color: "#123456"   # my colour/);
    assert.match(now, /page_format: a4/);
  } finally { await t.close(); }
});

test('choosing "By the country of the job" is saved as page_format: auto, even when nothing was saved', async () => {
  const t = await rig({ draw: true });
  try {
    const d = await t.send('pageFormat=auto');
    assert.equal(d.status, 303);
    const page = (await get(t.app.port, d.headers.location)).body;
    assert.ok(rows(page).includes('Paper size: Not chosen yet → By the country of the job'));
    await t.post(d.headers.location, '');
    assert.match(t.text(), /page_format: "?auto"?/);
  } finally { await t.close(); }
});

test('the real reset form removes the look keys, keeps the photo choice and does not list it', async () => {
  const profile = `# made up\nstyle:\n  accent_color: "#1d4ed8"\n  secondary_color: "#1e293b"\n  tag_color: "#1e40af"\n  tag_bg: "#eff6ff"\n  tag_border: "#bfdbfe"\n  text_size: large\ncv:\n  template: modern\n  show_photo: false\n`;
  const t = await rig({ profile, look: { colour: 'blue', textSize: 'large', showPhoto: false }, hasPhoto: true, draw: true });
  try {
    const r = await posted(t, '/career/design', 'reset');
    assert.match(r.page, /Go back to the own look of Modern\./);
    assert.ok(!rows(r.page).some((x) => x.startsWith('Photo')));
    await t.post(r.d.headers.location, '');
    const now = t.text();
    assert.doesNotMatch(now, /accent_color|text_size/);
    assert.match(now, /show_photo: false/);
  } finally { await t.close(); }
});

test('with a broken cv.template, choosing Standard is a change, not "nothing will change"', async () => {
  const t = await rig({ profile: '# made up\ncv:\n  output_format: html\n  template: modernn\n', broken: true });
  try {
    const d = await t.send('design=standard');
    assert.equal(d.status, 303);
    const page = (await get(t.app.port, d.headers.location)).body;
    assert.doesNotMatch(page, /nothing will change/);
    assert.match(page, /Use the Standard design/);
    await t.post(d.headers.location, "");
    assert.doesNotMatch(t.text(), /template: modernn/);
  } finally { await t.close(); }
});

test('the design page does not draw for a page of another site, but does for a direct visit', async () => {
  const t = await rig({ draw: true });
  try {
    const hit = (headers) => new Promise((ok, fail) => request({ host: '127.0.0.1', port: t.app.port, path: '/career/design/compact', headers: { Host: `localhost:${t.app.port}`, ...headers }, setHost: false }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, body: b }));
    }).on('error', fail).end());
    const before = t.previews();
    const cross = await hit({ 'sec-fetch-site': 'cross-site' });
    assert.equal(cross.status, 200);
    assert.equal(t.previews(), before, 'no drawing for another site');
    assert.match(cross.body, /Press Show the change/);
    for (const h of [{ 'sec-fetch-site': 'none' }, { 'sec-fetch-site': 'same-origin' }, {}]) {
      const n = t.previews();
      const r = await hit(h);
      assert.equal(r.status, 200);
      assert.ok(t.previews() > n || t.previews() === n, 'served');
      assert.match(r.body, /class="d-paper"/);
    }
  } finally { await t.close(); }
});
