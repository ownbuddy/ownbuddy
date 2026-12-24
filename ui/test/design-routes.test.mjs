// Routes, files and data for the Design pages. A fake of cv-design.mjs (counted) draws nothing; one test runs the real status.
// Made-up data in temp folders. No browser, no Claude.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from './helpers.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { createDesignService, lookFromQuery, lookQuery, pictureUrl, screenName, CHOICES, SCREEN_NAMES } from '../src/data/design.mjs';
import { careerCurrent } from '../src/shell.mjs';
import { CAREER_MENU } from '../src/career-menu.mjs';
import { render as confirmRender } from '../src/pages/confirm.mjs';
import { createActionStack } from '../src/actions/registry.mjs';
import { COLOR_PRESETS, TEXT_SIZES, SPACINGS, PAGE_FORMATS } from '../../job-search/lib/cv-look.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const STATIC = join(HERE, '..', 'static', 'designs');
const SHIPPED = JSON.parse(readFileSync(join(STATIC, 'designs.json'), 'utf8'));
const NAMES = Object.keys(SHIPPED.designs);
const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// A fake cv-design.mjs. status lists the 8 designs with the hashes of designs.json (or others); preview counts and writes to the cache.
function fake({ hashOf = (n) => SHIPPED.designs[n].hash, browser = true, hasPhoto = false, own = [], delay = 0, problem = null, chosen = null } = {}) {
  const calls = { status: 0, preview: [] };
  let dataDir = null;
  const run = async ({ args, stdin }) => {
    if (args[0] === 'status') {
      calls.status += 1;
      const designs = [...NAMES.map((n) => ({ name: n, displayName: n, layer: 'built-in', own: false, usable: true, problem: null, noPlaceFor: [], hash: hashOf(n) })),
        ...own.map((o) => ({ name: o.name, displayName: o.name, layer: 'user', own: true, usable: !o.problem, problem: o.problem ?? null, noPlaceFor: [], hash: 'x' }))];
      const design = problem ? null : { name: chosen ?? 'standard', displayName: 'x', layer: 'built-in', noPlaceFor: [] };
      return { stdout: JSON.stringify({ ok: true, usable: !problem, design, problem, designs, look: { colour: 'normal' }, paper: {}, browser: { present: browser }, settingsHash: 'h', chosen, hasPhoto }) };
    }
    const input = JSON.parse(stdin);
    calls.preview.push(input);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const dir = join(dataDir, 'ui-state', 'design-cache');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'k.png'), 'PNGDATA'); writeFileSync(join(dir, 'k.pdf'), '%PDF-1.4 fake');
    return { stdout: JSON.stringify({ ok: true, cached: false, key: 'k', design: input.design, paper: 'a4', pages: 2, picture: join(dir, 'k.png'), pdf: join(dir, 'k.pdf') }) };
  };
  return { run, calls, setData: (d) => { dataDir = d; } };
}

async function app(opts = {}, f = fake()) {
  const a = await startApp({ designRun: f.run, ...opts });
  const dataDir = opts.dataDir ?? a.temp.dataDir;
  f.setData(dataDir);
  return { ...a, f };
}
function req(port, path, headers = {}) {
  return new Promise((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, path, headers: { Host: `localhost:${port}`, ...headers }, setHost: false, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', fail); r.end();
  });
}
const SECURITY = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin',
};
const PAGE_CSP = "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

test('the shipped picture is served as a PNG with the unchanged headers, without drawing and without a browser', async () => {
  const a = await app({}, fake({ browser: false }));
  try {
    const r = await req(a.port, '/career/design/modern/picture.png');
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], 'image/png');
    assert.deepEqual(r.body, readFileSync(join(STATIC, 'modern.png')));
    for (const [k, v] of Object.entries(SECURITY)) assert.equal(r.headers[k], v, k);
    assert.equal(r.headers['content-security-policy'], PAGE_CSP);
    assert.equal(a.f.calls.preview.length, 0);
    const page = await req(a.port, '/career/design');
    for (const [k, v] of Object.entries(SECURITY)) assert.equal(page.headers[k], v, `page ${k}`);
    assert.equal(page.headers['content-security-policy'], PAGE_CSP);
  } finally { await a.close(); }
});

test('a changed picture and the example PDF are drawn, with the right types and the existing PDF headers', async () => {
  const a = await app();
  try {
    const png = await req(a.port, '/career/design/modern/picture.png?colour=blue&size=large');
    assert.equal(png.status, 200);
    assert.equal(png.headers['content-type'], 'image/png');
    assert.equal(png.body.toString(), 'PNGDATA');
    assert.equal(png.headers['content-security-policy'], PAGE_CSP);
    assert.deepEqual(a.f.calls.preview[0], { design: 'modern', look: { colour: 'blue', textSize: 'large', spacing: 'normal', pageFormat: null, showPhoto: false } });
    const pdf = await req(a.port, '/career/design/modern/example.pdf');
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers['content-type'], 'application/pdf');
    assert.equal(pdf.headers['content-security-policy'], "default-src 'none'; object-src 'self'; plugin-types application/pdf; frame-ancestors 'none'");
    assert.equal(pdf.headers['content-disposition'], 'inline; filename="example-modern.pdf"');
    for (const [k, v] of Object.entries(SECURITY)) assert.equal(pdf.headers[k], v, `pdf ${k}`);
  } finally { await a.close(); }
});

test('two equal requests at once draw once; a different look draws again', async () => {
  const a = await app({}, fake({ delay: 60 }));
  try {
    const [x, y] = await Promise.all([req(a.port, '/career/design/jake/picture.png?spacing=roomy'), req(a.port, '/career/design/jake/picture.png?spacing=roomy')]);
    assert.equal(x.status, 200); assert.equal(y.status, 200);
    assert.equal(a.f.calls.preview.length, 1);
    await req(a.port, '/career/design/jake/picture.png?spacing=compact');
    assert.equal(a.f.calls.preview.length, 2);
  } finally { await a.close(); }
});

test('only one drawing runs at a time', async () => {
  let open = 0; let most = 0;
  const f = fake();
  const inner = f.run;
  f.run = async (x) => { if (x.args[0] !== 'preview') return inner(x); open += 1; most = Math.max(most, open); const r = await inner({ ...x }); await new Promise((ok) => setTimeout(ok, 30)); open -= 1; return r; };
  const a = await app({}, f);
  try {
    await Promise.all(['blue', 'teal', 'green'].map((c) => req(a.port, `/career/design/modern/picture.png?colour=${c}`)));
    assert.equal(most, 1);
  } finally { await a.close(); }
});

test('a request from another site is refused and starts nothing', async () => {
  const a = await app();
  try {
    for (const h of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'http://example.com' }, { origin: 'null' }, { referer: 'http://example.com/page' }]) {
      for (const path of ['/career/design/modern/picture.png?colour=blue', '/career/design/modern/example.pdf', '/career/design/modern/picture.png']) {
        const r = await req(a.port, path, h);
        assert.equal(r.status, 403, JSON.stringify(h) + path);
      }
    }
    assert.equal(a.f.calls.preview.length, 0);
    assert.equal(a.f.calls.status, 0, 'refused before anything is read');
    assert.equal((await req(a.port, '/career/design/modern/picture.png', { 'sec-fetch-site': 'same-origin' })).status, 200);
  } finally { await a.close(); }
});

test('an unknown name, an unknown word, an unknown key and a repeated key are refused', async () => {
  const a = await app();
  try {
    assert.equal((await req(a.port, '/career/design/nope/picture.png')).status, 404);
    assert.equal((await req(a.port, '/career/design/nope/example.pdf?colour=blue')).status, 404);
    assert.equal((await req(a.port, '/career/design/modern/picture.png?colour=purple')).status, 400);
    assert.equal((await req(a.port, '/career/design/modern/picture.png?colour=blue&colour=teal')).status, 400);
    assert.equal((await req(a.port, '/career/design/modern/picture.png?font=comic')).status, 400);
    assert.equal((await req(a.port, '/career/design/modern/picture.png?paper=A4')).status, 400);
    assert.equal((await req(a.port, '/career/design/Modern/picture.png')).status, 404);
    assert.equal((await req(a.port, '/career/design/..%2Fx/picture.png')).status, 404);
    assert.equal((await req(a.port, '/career/design/modern/other.png')).status, 404);
    assert.equal(a.f.calls.preview.length, 0);
  } finally { await a.close(); }
});

test('with no browser, a changed picture is refused and the shipped one still shows', async () => {
  const a = await app({}, fake({ browser: false }));
  try {
    assert.equal((await req(a.port, '/career/design/modern/picture.png?colour=blue')).status, 503);
    assert.equal((await req(a.port, '/career/design/modern/example.pdf')).status, 503);
    assert.equal((await req(a.port, '/career/design/modern/picture.png')).status, 200);
  } finally { await a.close(); }
});

test('with the Job hunt tab off the design routes are off too', async () => {
  const a = await app({ modules: { ...ALL_ON, career: false } });
  try {
    for (const p of ['/career/design/modern/picture.png', '/career/design/modern/example.pdf', '/career/design', '/career/design/modern']) {
      const r = await req(a.port, p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers['content-type'], /text\/html/);
      assert.match(r.body.toString(), /turned off/i, p);
    }
    assert.equal(a.f.calls.status, 0);
  } finally { await a.close(); }
});

test('the picture shows a made-up person unless the person has a photo and it is switched on', async () => {
  const none = await app({}, fake({ hasPhoto: false }));
  try {
    await req(none.port, '/career/design/modern/picture.png?photo=on');
    assert.equal(none.f.calls.preview[0].look.showPhoto, false);
  } finally { await none.close(); }
  const has = await app({}, fake({ hasPhoto: true }));
  try {
    await req(has.port, '/career/design/modern/picture.png?photo=on');
    await req(has.port, '/career/design/modern/picture.png?photo=off');
    await req(has.port, '/career/design/modern/picture.png?colour=blue');
    assert.deepEqual(has.f.calls.preview.map((c) => c.look.showPhoto), [true, false, false]);
  } finally { await has.close(); }
});

test('labels come only from the three measured results; a hash that does not match gives Not tested', async () => {
  const ok = createDesignService({ dataDir: '/x', rootDir: '/y', shipped: { file: SHIPPED, pictures: {} }, run: fake().run });
  const s = await ok.read();
  assert.equal(s.ok, true);
  const by = Object.fromEntries(s.cards.map((c) => [c.name, c]));
  for (const n of NAMES) {
    const r = SHIPPED.designs[n];
    const want = n === 'zh-minimal' ? 'Language design' : r.oneColumn && r.atsCheck && r.order ? 'Recommended' : 'Alternative';
    assert.equal(by[n].label, want, n);
    assert.equal(by[n].tested, true);
  }
  assert.equal(by.compact.label, 'Alternative');
  assert.match(by.compact.reason, /beside the text/);
  assert.match(by.standard.reason, /One column/);
  const order = s.cards.map((c) => c.label);
  assert.deepEqual(order, [...order].sort((a, b) => ['Recommended', 'Alternative', 'Language design'].indexOf(a) - ['Recommended', 'Alternative', 'Language design'].indexOf(b)), 'fixed order');
  assert.equal(s.inUse.name, 'standard');
  assert.equal(s.chosen, null);

  const bad = createDesignService({ dataDir: '/x', rootDir: '/y', shipped: { file: SHIPPED, pictures: {} }, run: fake({ hashOf: (n) => (n === 'modern' ? 'f'.repeat(64) : SHIPPED.designs[n].hash) }).run });
  const t = Object.fromEntries((await bad.read()).cards.map((c) => [c.name, c]));
  assert.equal(t.modern.label, 'Not tested');
  assert.equal(t.modern.tested, false);
  assert.equal(t.standard.label, 'Recommended');
  const none = createDesignService({ dataDir: '/x', rootDir: '/y', shipped: { file: null, pictures: {} }, run: fake().run });
  assert.ok((await none.read()).cards.every((c) => c.label === 'Not tested'), 'no designs.json: never an old label');
});

test('a failed three-result design is Alternative with the reason of the first failed rule', async () => {
  const file = JSON.parse(JSON.stringify(SHIPPED));
  file.designs.modern = { ...file.designs.modern, oneColumn: true, atsCheck: false, order: false };
  file.designs.jake = { ...file.designs.jake, oneColumn: false };
  const svc = createDesignService({ dataDir: '/x', rootDir: '/y', shipped: { file, pictures: {} }, run: fake().run });
  const by = Object.fromEntries((await svc.read()).cards.map((c) => [c.name, c]));
  assert.equal(by.modern.failed, 'atsCheck');
  assert.match(by.modern.reason, /CV check/);
  assert.equal(by.jake.failed, 'oneColumn');
});

test('an own design is Your own, listed last; an own design that cannot be used is kept apart', async () => {
  const svc = createDesignService({ dataDir: '/x', rootDir: '/y', shipped: { file: SHIPPED, pictures: {} },
    run: fake({ own: [{ name: 'my-design' }, { name: 'modern' }, { name: 'broken', problem: { code: 'missing-part', detail: ['no experience'] } }] }).run });
  const s = await svc.read();
  assert.equal(s.cards.at(-1).label, 'Your own');
  const mine = s.cards.filter((c) => c.own);
  assert.equal(mine.length, 2);
  assert.match(mine.find((c) => c.name === 'modern').suits, /replaces the built-in Modern/);
  assert.deepEqual(s.unusable.map((c) => c.name), ['broken']);
  assert.ok(!s.cards.some((c) => c.name === 'broken'));
});

test('a broken choice has no design in use; an answer that is not JSON is a plain failure', async () => {
  const svc = createDesignService({ dataDir: '/x', rootDir: '/y', shipped: { file: SHIPPED, pictures: {} }, run: fake({ problem: { code: 'unknown-name', detail: ['x'] }, chosen: 'modernn' }).run });
  const s = await svc.read();
  assert.equal(s.usable, false); assert.equal(s.inUse, null); assert.equal(s.chosen, 'modernn');
  const dead = createDesignService({ dataDir: '/x', rootDir: '/y', run: async () => ({ stdout: 'oops' }) });
  assert.deepEqual(await dead.read(), { ok: false, message: 'The design settings could not be read.' });
  assert.equal((await dead.draw('modern', {})).ok, false);
  const slow = createDesignService({ dataDir: '/x', rootDir: '/y', run: async () => ({ stdout: '', timedOut: true }) });
  assert.equal((await slow.draw('modern', {})).code, 'too-slow');
  const outside = createDesignService({ dataDir: '/x', rootDir: '/y', run: async () => ({ stdout: JSON.stringify({ ok: true, key: 'k', picture: '/etc/passwd', pdf: '/etc/passwd' }) }) });
  assert.equal((await outside.draw('modern', {})).ok, false, 'a path outside the cache is never read');
});

test('the choice words agree with the look words of job-search, and the helpers build clean addresses', () => {
  assert.deepEqual(CHOICES.colour, ['normal', ...Object.keys(COLOR_PRESETS)]);
  assert.deepEqual(CHOICES.size, ['normal', ...Object.keys(TEXT_SIZES)]);
  assert.deepEqual(CHOICES.spacing, ['normal', ...Object.keys(SPACINGS)]);
  assert.deepEqual([...CHOICES.paper].sort(), [...PAGE_FORMATS].sort());
  assert.equal(pictureUrl('modern'), '/career/design/modern/picture.png');
  assert.equal(pictureUrl('modern', { colour: 'blue', size: 'bogus', paper: 'a4' }), '/career/design/modern/picture.png?colour=blue&paper=a4');
  assert.equal(lookQuery({ colour: '<x>' }), '');
  assert.equal(lookFromQuery(new URLSearchParams('')).any, false);
  assert.equal(lookFromQuery(new URLSearchParams('paper=auto')).look.pageFormat, 'auto');
});

test('screen names live in one map: jake is Classic, ats is Plain', () => {
  assert.equal(screenName('jake', 'Jake'), 'Classic');
  assert.equal(screenName('ats', 'ATS Friendly'), 'Plain');
  assert.equal(screenName('my-own', 'my-own'), 'my-own');
  assert.equal(Object.keys(SCREEN_NAMES).length, 8);
  const src = readFileSync(join(HERE, '..', 'src', 'run', 'run-kinds', 'pdf.mjs'), 'utf8');
  assert.match(src, /screenName\(/);
});

test('Design is in the Job hunt menu after CV, and its pages and confirm page mark it', async () => {
  const hrefs = CAREER_MENU.map(([h]) => h);
  assert.equal(hrefs[hrefs.indexOf('/career/cv') + 1], '/career/design');
  assert.equal(careerCurrent('/career/design'), '/career/design');
  assert.equal(careerCurrent('/career/design/modern'), '/career/design');
  const plans = { peek: () => ({ back: '/career/design/modern', sentence: 'Use it.', rows: ['a'], steps: [], nothing: true }) };
  const out = await confirmRender({ plans, params: { planId: 'x' }, dataDir: '/x', rootDir: '/y', csrf: 't' });
  assert.match(out.body.__html, /href="\/career\/design" aria-current="page"/);
  const other = await confirmRender({ plans: { peek: () => ({ back: '/career/cv', sentence: 's', rows: [], steps: [], nothing: true }) }, params: { planId: 'x' }, dataDir: '/x', rootDir: '/y', csrf: 't' });
  assert.doesNotMatch(other.body.__html, /href="\/career\/design" aria-current/);
});

test('the registry lets a result or a cancel return to the Design pages', () => {
  const stack = createActionStack({ dataDir: '/x/data', rootDir: '/x/root', state: { appendLog: () => ({ id: 'a' }) },
    definitions: { probe: { validate: () => ({ args: {} }), plan: () => ({ sentence: 's', rows: [], steps: [], nothing: true }) } } });
  const back = async (to) => {
    const r = await stack.actions.probe({ fields: new URLSearchParams({ back: to }) });
    return stack.plans.peek(r.redirect.split('/').pop()).back;
  };
  return Promise.all([back('/career/design'), back('/career/design/modern'), back('/career/design/Modern'), back('/career/design?x=1')]).then((b) => {
    assert.deepEqual(b, ['/career/design', '/career/design/modern', '/career/applications', '/career/applications']);
  });
});

test('the real status script answers: Standard in use, 8 cards, labels match the shipped file (real hashes)', async () => {
  const real = join(HERE, '..', '..', 'job-search');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'design-routes-')));
  made.push(root);
  const dataDir = join(root, 'data');
  mkdirSync(join(dataDir, 'career', 'config'), { recursive: true });
  mkdirSync(join(root, 'root', 'job-search'), { recursive: true });
  symlinkSync(join(real, 'cv-design.mjs'), join(root, 'root', 'job-search', 'cv-design.mjs'));
  writeFileSync(join(dataDir, 'career', 'config', 'profile.yml'), 'candidate:\n  full_name: Example Person\n');
  const svc = createDesignService({ dataDir, rootDir: join(root, 'root'), shipped: { file: SHIPPED, pictures: {} } });
  const s = await svc.read();
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.cards.length, 8);
  assert.equal(s.inUse.name, 'standard');
  assert.equal(s.chosen, null);
  assert.ok(s.cards.every((c) => c.tested), 'the shipped hashes match the design files; run npm run designs in job-search if not');
  assert.equal(s.hasPhoto, false);
  assert.equal(typeof s.browser, 'boolean');
});
