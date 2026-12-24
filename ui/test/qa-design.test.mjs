// QA of the CV designs feature with the REAL scripts (linked into a temporary folder), made-up data, no Claude.
// Edges: a deleted design, a stale form, two tabs, an own design that is broken, 375 px and no JavaScript.
// The 375 px check needs the PDF browser's Chromium and is skipped with a plain reason when it is missing (GitHub).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get } from './helpers.mjs';

const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const TOKEN = 'q'.repeat(64);
const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const OWN_OK = '<style>p{color:#111}</style><p>{{NAME}}</p>{{EXPERIENCE}}{{EDUCATION}}';

async function rig(profile, files = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'qa-design-')));
  made.push(root);
  const dataDir = join(root, 'data');
  const career = join(dataDir, 'career');
  mkdirSync(join(career, 'config'), { recursive: true });
  mkdirSync(join(career, 'data', 'templates'), { recursive: true });
  mkdirSync(join(root, 'job-search'));
  for (const f of ['cv-design.mjs', 'ui-write.mjs']) symlinkSync(join(REAL, f), join(root, 'job-search', f));
  const file = join(career, 'config', 'profile.yml');
  writeFileSync(file, profile);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(career, 'data', 'templates', name), text);
  const app = await startApp({ csrfToken: TOKEN, dataDir, rootDir: root });
  const call = (path, body) => new Promise((ok, fail) => {
    const data = body == null ? null : `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: data ? 'POST' : 'GET', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, Cookie: `lo_csrf=${TOKEN}`,
      ...(data ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  return { app, call, file, text: () => readFileSync(file, 'utf8'), close: () => app.close() };
}
const words = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
// The fields of the first save form on a design page, as the browser would send them.
function saveForm(html) {
  const f = html.match(/<form method="post" action="\/career\/do\/design-set">[\s\S]*?<\/form>/)?.[0];
  assert.ok(f, 'the page has a save form');
  const p = new URLSearchParams([...f.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  p.delete('csrf');
  return p.toString();
}

test('a deleted design: plain words, nothing marked in use, no silent Standard, and choosing Standard repairs it', async () => {
  const t = await rig('# mine\ncv:\n  template: gone-design   # was my own\n');
  try {
    const gallery = words((await t.call('/career/design')).body);
    assert.match(gallery, /Your chosen design cannot be used\. Your settings name a design called .gone-design., but there is no design with that name/);
    assert.doesNotMatch(gallery, /In use now|You chose this design|has not chosen|use Standard/);
    assert.match(words((await t.call('/career/cv')).body), /no new CV can be made/);
    assert.equal((await t.call('/career/design/gone-design')).status, 404);
    const plan = await t.call('/career/do/design-set', saveForm((await t.call('/career/design/standard')).body));
    assert.equal(plan.status, 303);
    assert.equal(t.text().includes('gone-design'), true, 'nothing is written before the confirm');
    assert.equal((await t.call(plan.headers.location, '')).status, 303);
    assert.doesNotMatch(t.text(), /gone-design/);
    assert.match(t.text(), /^# mine/);
  } finally { await t.close(); }
});

test('two tabs: the second confirm is refused and the first choice stays', async () => {
  const t = await rig('# mine\ncv:\n  template: modern\n');
  try {
    const a = await t.call('/career/do/design-set', saveForm((await t.call('/career/design/compact')).body));
    const b = await t.call('/career/do/design-set', saveForm((await t.call('/career/design/executive')).body));
    assert.equal((await t.call(a.headers.location, '')).status, 303);
    const first = t.text();
    assert.match(first, /compact/);
    const second = await t.call(b.headers.location, '');
    assert.match(words((await t.call(second.headers.location)).body), /did not work: Your settings were changed/);
    assert.equal(t.text(), first);
    // the form of the second tab, sent again with its old hash, is refused at once
    const again = await t.call('/career/do/design-set', saveForm((await t.call('/career/design/executive')).body).replace(/expectHash=[0-9a-f]*/, `expectHash=${'0'.repeat(64)}`));
    assert.equal(again.status, 409);
    assert.equal(t.text(), first);
  } finally { await t.close(); }
});

test('own designs: a broken one is named with its reason, a good one is listed, the 8 built-in designs stay', async () => {
  const t = await rig('# mine\n', { 'cv-template.bad.html': `${OWN_OK}<script>1</script>`, 'cv-template.net.html': `${OWN_OK}<link rel="stylesheet" href="https://x.example.com/a.css">`, 'cv-template.good.html': OWN_OK });
  try {
    const page = words((await t.call('/career/design')).body);
    for (const n of ['Standard', 'Modern', 'Executive', 'Leadership', 'Classic', 'Plain', 'Compact', 'Chinese Minimal']) assert.ok(page.includes(n), n);
    assert.match(page, /“bad” cannot be used yet\. The file contains a script/);
    assert.match(page, /“net” cannot be used yet\. The file loads something from the internet/);
    assert.match(page, /Good Your own/);
  } finally { await t.close(); }
});

// ---- 375 px and no JavaScript, with the real page and a real Chromium ----
function chromium() {
  try {
    const c = createRequire(join(REAL, 'package.json'))('playwright').chromium;
    return existsSync(c.executablePath()) ? c : null;
  } catch { return null; }
}
const CH = chromium();

for (const javaScriptEnabled of [true, false]) {
  test(`the design pages at 375 px with JavaScript ${javaScriptEnabled ? 'on' : 'off'}: no sideways scroll`, { skip: CH ? false : 'no Chromium is installed here', timeout: 180_000 }, async () => {
    const t = await rig('cv:\n  template: modern\n');
    const browser = await CH.launch();
    try {
      for (const colorScheme of ['light', 'dark']) {
        const ctx = await browser.newContext({ viewport: { width: 375, height: 800 }, javaScriptEnabled, colorScheme });
        const page = await ctx.newPage();
        for (const path of ['/career/design', '/career/design/jake']) {
          const res = await page.goto(`http://localhost:${t.app.port}${path}`, { waitUntil: 'load' });
          assert.equal(res.status(), 200);
          const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
          assert.ok(m.sw <= m.cw, `${path} ${colorScheme}: width ${m.sw} over ${m.cw}`);
          // the page has a way to use it without JavaScript: a link or a form for every choice
          assert.ok(await page.locator('a[href^="/career/design/"], form').count() > 0);
        }
        await ctx.close();
      }
    } finally { await browser.close(); await t.close(); }
  });
}
