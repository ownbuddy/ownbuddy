// The Design pages (gallery and one design): every state of the design section 6, the forms, escaping, no inline style.
// A fake of the design service; made-up data only; no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDesignService } from '../src/data/design.mjs';
import { render as gallery } from '../src/pages/career-design.mjs';
import { render as one } from '../src/pages/career-design-one.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHIPPED = JSON.parse(readFileSync(join(HERE, '..', 'static', 'designs', 'designs.json'), 'utf8'));
const NAMES = Object.keys(SHIPPED.designs);

function service({ problem = null, chosen = null, browser = true, hasPhoto = false, look = {}, own = [], draw = null, hash = 'abc', usable } = {}) {
  const designs = [...NAMES.map((n) => ({ name: n, displayName: n, layer: 'built-in', own: false, usable: true, problem: null, noPlaceFor: [], hash: SHIPPED.designs[n].hash })),
    ...own.map((o) => ({ name: o.name, displayName: o.name, layer: 'user', own: true, usable: !o.problem, problem: o.problem ?? null, noPlaceFor: [], hash: 'x' }))];
  const status = { ok: true, usable: usable ?? !problem, design: problem ? null : { name: chosen ?? 'standard' }, problem, designs,
    look: { colour: 'normal', textSize: 'normal', spacing: 'normal', pageFormat: null, showPhoto: true, ignored: [], also: [], ...look },
    paper: {}, browser: { present: browser }, settingsHash: hash, chosen, hasPhoto };
  const svc = createDesignService({ dataDir: '/x/data', rootDir: '/x/root', shipped: { file: SHIPPED, pictures: {} }, run: async () => ({ stdout: JSON.stringify(status) }) });
  const calls = [];
  svc.draw = draw ?? (async (name, lk) => { calls.push([name, lk]); return { ok: true, pages: 1, paper: 'a4', picture: '/x', pdf: '/y' }; });
  svc.calls = calls;
  return svc;
}
const ctx = (svc, name, query = '') => ({ designs: svc, csrf: 'tok123', params: { name }, query: new URLSearchParams(query) });
const text = (r) => r.body.__html;

test('nothing chosen: Standard is in use, every card has a label and a reason, the rule is shown', async () => {
  const h = text(await gallery(ctx(service())));
  assert.match(h, /You have not chosen a design yet, so your CVs use Standard\./);
  assert.match(h, /Not chosen yet\. The country of the job decides\. If it is not known, Letter is used\./);
  assert.equal((h.match(/class="d-card/g) || []).length, 8);
  assert.equal((h.match(/is-now/g) || []).length, 1);
  assert.match(h, /<h3>Plain<\/h3><p class="d-tags"><span class="tag tag-success">Recommended/, 'Plain is Recommended by the measurement');
  assert.match(h, /<h3>Compact<\/h3><p class="d-tags"><span class="tag tag-neutral">Alternative/);
  assert.equal((h.match(/tag-neutral">Alternative</g) || []).length, 1, 'only Compact is Alternative');
  assert.match(h, /<h3>Classic<\/h3>/);
  assert.match(h, /How we choose the labels/);
  assert.match(h, /Open<span class="sr-only"> Chinese Minimal<\/span>/);
  assert.match(h, /Language design/);
  assert.match(h, /You have no design file of your own/);
  assert.doesNotMatch(h, /Go back to the design’s own look/, 'no adjustments, so no reset button');
});

test('chosen with adjustments: the top card says so and offers the reset button with the task 13 fields', async () => {
  const h = text(await gallery(ctx(service({ chosen: 'modern', look: { colour: 'blue', textSize: 'large', pageFormat: 'a4' } }))));
  assert.match(h, /You chose this design\./);
  assert.match(h, /<dd>Blue<\/dd>/); assert.match(h, /<dd>Large<\/dd>/); assert.match(h, /<dd>A4<\/dd>/);
  const form = h.slice(h.indexOf('Go back to the design’s own look') - 700, h.indexOf('Go back to the design’s own look'));
  assert.match(form, /action="\/career\/do\/design-set"/);
  assert.match(form, /name="csrf" value="tok123"/);
  for (const f of ['design', 'reset', 'expectHash', 'back']) assert.match(form, new RegExp(`name="${f}"`), f);
  assert.match(form, /name="design" value="modern"/);
  assert.match(form, /name="expectHash" value="abc"/);
  assert.match(h, /<img class="d-paper" src="\/career\/design\/modern\/picture\.png\?colour=blue&amp;size=large&amp;spacing=normal&amp;paper=a4" alt="">/);
});

test('a broken choice: red notice with the name, no top card, no card marked', async () => {
  const h = text(await gallery(ctx(service({ problem: { code: 'unknown-name', name: 'modernn', detail: [] }, chosen: 'modernn' }))));
  assert.match(h, /notice-danger/);
  assert.match(h, /Your chosen design cannot be used\.<\/strong> Your settings name a design called “modernn”, but there is no design with that name\. No new CV can be made until you choose one\. Choose a design below\./);
  assert.doesNotMatch(h, /d-now/); assert.doesNotMatch(h, /is-now/); assert.doesNotMatch(h, /In use now/);
  assert.equal((h.match(/class="d-card/g) || []).length, 8);
});

test('no profile yet: the design page says so and leads to the profile, not to a button that cannot save', async () => {
  const s = service({ hash: null });
  const o = text(await one(ctx(s, 'modern')));
  assert.doesNotMatch(o, /design-set/);
  assert.doesNotMatch(o, /You will save/);
  assert.match(o, /Your choice is kept with your profile, and you have none yet\. Save your profile first, then come back here\./);
  assert.match(o, /href="\/career\/settings#profile"[^>]*>Set up your profile</);
  assert.match(readFileSync(join(HERE, '..', 'src', 'pages', 'career-settings.mjs'), 'utf8'), /section\('Profile', [^\n]*, 'profile'\)/, 'the link has a place to land');
  assert.match(text(await one(ctx(s, 'standard'))), /This is the design you use now\./);
  assert.match(text(await one(ctx(service(), 'modern'))), /design-set/, 'with a profile the button is there');
});

test('settings file cannot be read: red notice with the line; the design page offers no save button', async () => {
  const s = service({ problem: { code: 'profile-unreadable', line: 12, detail: [] } });
  const g = text(await gallery(ctx(s)));
  assert.match(g, /Your settings file cannot be read\.<\/strong> Line 12 of profile\.yml has a mistake\. Fix it, then reload this page\. Until then you can look at the designs, but not choose one\./);
  const o = text(await one(ctx(s, 'modern')));
  assert.doesNotMatch(o, /design-set/);
  assert.match(o, /You cannot choose a design until your settings file is fixed/);
});

test('no browser: yellow notice with the install button, shipped pictures only, the adjust card is hidden', async () => {
  const s = service({ browser: false });
  const g = text(await gallery(ctx(s)));
  assert.match(g, /New pictures cannot be made right now\./);
  assert.match(g, /name="what" value="browser"[\s\S]{0,120}Install the browser program/);
  assert.doesNotMatch(g, /terminal|npx/i);
  assert.match(g, /src="\/career\/design\/modern\/picture\.png"/);
  const o = text(await one(ctx(s, 'modern', 'colour=blue')));
  assert.doesNotMatch(o, /Adjust the look/); assert.doesNotMatch(o, /Show the change/);
  assert.match(o, /src="\/career\/design\/modern\/picture\.png"/);
  assert.equal(s.calls.length, 0, 'nothing is drawn');
  assert.match(o, /design-set/, 'choosing still works');
});

test('one design: the picture waits for the drawing; the caption has the page count and the PDF link; the save form carries what the picture shows', async () => {
  const s = service({ draw: async () => ({ ok: true, pages: 2, paper: 'a4', picture: '/x', pdf: '/y' }) });
  const o = text(await one(ctx(s, 'modern', 'colour=blue&size=large&spacing=roomy&paper=letter')));
  assert.match(o, /id="picture"/);
  assert.match(o, /This example needs 2 pages\. The picture shows the first\./);
  assert.match(o, /href="\/career\/design\/modern\/example\.pdf\?colour=blue&amp;size=large&amp;spacing=roomy&amp;paper=letter" target="_blank" rel="noopener noreferrer">Open this example as a PDF/);
  assert.match(o, /alt="Example page in the Modern design with blue colour, large text and roomy spacing"/);
  assert.match(o, /You will save what the picture shows: Modern, Letter, blue colour, large text, roomy spacing\./);
  const save = o.slice(o.indexOf('<form method="post"'), o.indexOf('</form>', o.indexOf('<form method="post"')));
  assert.match(save, /name="design" value="modern"/); assert.match(save, /name="colour" value="blue"/); assert.match(save, /name="textSize" value="large"/);
  assert.match(save, /name="spacing" value="roomy"/); assert.match(save, /name="pageFormat" value="letter"/); assert.match(save, /name="expectHash" value="abc"/);
  assert.match(save, /name="csrf"/); assert.match(save, /name="back" value="\/career\/design"/);
  assert.doesNotMatch(save, /showPhoto/, 'no photo, no photo field');
  assert.match(save, /Use this design/);
});

test('the preview form is a GET form with no token; its choices are the checked words; the fragment leads to the picture', async () => {
  const o = text(await one(ctx(service(), 'jake')));
  const i = o.indexOf('<form method="get"');
  const form = o.slice(i, o.indexOf('</form>', i));
  assert.match(form, /action="\/career\/design\/jake#picture"/);
  assert.doesNotMatch(form, /csrf|token/i);
  for (const f of ['colour', 'size', 'spacing', 'paper']) assert.match(form, new RegExp(`name="${f}"`));
  assert.doesNotMatch(form, /name="photo"/);
  assert.equal((form.match(/<fieldset/g) || []).length, 4);
  assert.equal((form.match(/<legend>/g) || []).length, 4);
  assert.match(form, /Not chosen yet\. The country of the job decides/);
  assert.match(form, /<input type="radio" name="paper" value="auto" checked>/);
  assert.doesNotMatch(form, /value="own"/, 'no own colour option when none is typed');
});

test('the photo choice appears only when a photo is set, and the picture says it is a grey shape', async () => {
  const o = text(await one(ctx(service({ hasPhoto: true }), 'modern', 'photo=off')));
  assert.match(o, /name="photo" value="on"/);
  assert.match(o, /name="photo" value="off" checked/);
  assert.match(o, /grey shape, not your photo/);
  assert.match(o, /name="showPhoto" value="off"/);
  const g = text(await gallery(ctx(service({ hasPhoto: true }))));
  assert.match(g, /<dt>Photo<\/dt><dd>Shown<\/dd>/);
});

test('same design and look as saved: no save button. Same design, other look: Save this look. Another design: Use this design', async () => {
  const s = service({ chosen: 'modern', look: { colour: 'blue', pageFormat: 'a4' } });
  assert.match(text(await one(ctx(s, 'modern'))), /This is the design you use now\./);
  const changed = text(await one(ctx(s, 'modern', 'colour=teal')));
  assert.match(changed, /<h2>Save this look<\/h2>/); assert.match(changed, />Save this look<\/button>/);
  const other = text(await one(ctx(s, 'jake')));
  assert.match(other, /<h2>Use this design<\/h2>/); assert.match(other, />Use this design<\/button>/);
  assert.match(other, /name="colour" value="blue"/, 'the adjustments follow a design change');
});

test('the not chosen paper size is saved as notchosen, so nothing is invented', async () => {
  const o = text(await one(ctx(service(), 'jake')));
  assert.match(o, /name="pageFormat" value="notchosen"/);
  assert.match(o, /paper size not chosen/);
});

test('a failed picture: plain words, no save button, the picture area says what to do', async () => {
  const s = service({ draw: async () => ({ ok: false, code: 'render-failed', message: 'x' }) });
  const o = text(await one(ctx(s, 'modern', 'colour=teal')));
  assert.match(o, /This picture could not be made\. Press Show the change to try again\./);
  assert.doesNotMatch(o, /design-set/);
  assert.doesNotMatch(o, /Open this example as a PDF/);
  assert.match(o, /Show the change/);
});

test('an unknown word shows a note and the saved look; the picture is never asked with it', async () => {
  const s = service({ look: { colour: 'blue' } });
  const o = text(await one(ctx(s, 'modern', 'colour=purple')));
  assert.match(o, /That choice is not known/);
  assert.deepEqual(s.calls[0][1].colour, 'blue');
});

test('an own design: Your own, its name is escaped, a broken one gives a yellow notice with the reason', async () => {
  const s = service({ own: [{ name: 'my-design' }, { name: 'bad-one', problem: { code: 'missing-part', missing: ['EXPERIENCE'], detail: ['{{EXPERIENCE}}'] } },
    { name: 'net', problem: { code: 'loads-from-internet', detail: ['x'] } }] });
  const g = text(await gallery(ctx(s)));
  assert.match(g, /<h3>my-design<\/h3><p class="d-tags"><span class="tag tag-info">Your own/);
  assert.match(g, /Your own design “bad-one” cannot be used yet\.<\/strong> The file has no place for your work experience\. Add <code>\{\{EXPERIENCE\}\}<\/code> to the file\. Then reload this page\./);
  assert.match(g, /Your own design “net” cannot be used yet\.<\/strong> The file loads something from the internet\. Remove that\./);
  assert.doesNotMatch(g, /<h3>bad-one/);
  assert.match(g, /src="\/career\/design\/my-design\/picture\.png\?colour=normal&amp;size=normal&amp;spacing=normal"/, 'an own design is always drawn, never a shipped picture');
  const evil = service({ own: [{ name: 'x<script>alert(1)</script>', problem: { code: 'has-script', detail: [] } }] });
  const e = text(await gallery(ctx(evil)));
  assert.doesNotMatch(e, /<script>alert/);
  assert.match(e, /x&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('a chosen own design broken: red title with the reason', async () => {
  const h = text(await gallery(ctx(service({ problem: { code: 'missing-part', name: 'mine', missing: ['NAME'], detail: [] }, chosen: 'mine' }))));
  assert.match(h, /Your chosen design cannot be used\.<\/strong> The file has no place for your name\./);
});

test('hand typed settings are named, not touched', async () => {
  const h = text(await gallery(ctx(service({ look: { colour: 'own', also: ['style.font_family'], ignored: [{ key: 'style.spacing', value: 'tight' }] } }))));
  assert.match(h, /<dd>Your own colour<\/dd>/);
  assert.match(h, /Your settings file also sets: font_family\. This page leaves it as it is\./);
  assert.match(h, /style\.spacing “tight”/);
  const o = text(await one(ctx(service({ look: { colour: 'own' } }), 'modern')));
  assert.match(o, /name="colour" value="own" checked/);
  assert.match(o, /name="colour" value="own"/);
});

test('an unknown design name is a 404 page with a link back; an unreadable answer is plain', async () => {
  const r = await one(ctx(service(), 'nope'));
  assert.equal(r.status, 404);
  assert.match(text(r), /href="\/career\/design">All designs/);
  const dead = createDesignService({ dataDir: '/x', rootDir: '/y', run: async () => ({ stdout: 'oops' }) });
  const g = text(await gallery(ctx(dead)));
  assert.match(g, /The design settings could not be read\./);
});

test('no inline style, no script, no internet address, no event attribute, in any state', async () => {
  const pages = [];
  for (const s of [service(), service({ browser: false }), service({ chosen: 'modern', look: { colour: 'blue' }, hasPhoto: true }), service({ own: [{ name: 'mine' }] })]) {
    pages.push(text(await gallery(ctx(s))), text(await one(ctx(s, 'modern', 'colour=teal'))));
  }
  for (const h of pages) {
    assert.doesNotMatch(h, /\sstyle=/i); assert.doesNotMatch(h, /<script/i); assert.doesNotMatch(h, /\son[a-z]+=/i); assert.doesNotMatch(h, /https?:\/\//);
  }
  const css = readFileSync(join(HERE, '..', 'static', 'design.css'), 'utf8');
  assert.doesNotMatch(css, /https?:\/\/|@import/);
  assert.ok(css.split('\n').length < 90);
});

test('the pages answer through the real app (stub service) with the unchanged security headers', async () => {
  const { startApp, get } = await import('./helpers.mjs');
  const a = await startApp({ designs: service() });
  try {
    for (const p of ['/career/design', '/career/design/modern', '/career/design/zzz']) {
      const r = await get(a.port, p);
      assert.equal(r.status, p.endsWith('zzz') ? 404 : 200, p);
      assert.equal(r.headers['content-security-policy'], "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
      assert.match(r.body, /href="\/static\/design\.css"/);
    }
  } finally { await a.close(); }
});

test('fixed gallery order: Standard, Modern, Executive, Leadership, Classic, Plain, Compact, Chinese Minimal, then own designs', async () => {
  const h = text(await gallery(ctx(service({ chosen: 'jake', own: [{ name: 'aaa-mine' }] }))));
  const names = [...h.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
  assert.deepEqual(names, ['Standard', 'Modern', 'Executive', 'Leadership', 'Classic', 'Plain', 'Compact', 'Chinese Minimal', 'aaa-mine']);
});

test('an unset paper size shows a short value in the facts and the full sentence once, as a note', async () => {
  const h = text(await gallery(ctx(service())));
  assert.match(h, /<dt>Paper<\/dt><dd>By the country of the job<\/dd>/);
  assert.equal((h.match(/Not chosen yet\. The country of the job decides\. If it is not known, Letter is used\./g) || []).length, 1);
  assert.match(h, /<\/dl><p class="note">Not chosen yet\./);
});

test('text size and spacing choices are in the natural order', async () => {
  const o = text(await one(ctx(service(), 'modern')));
  const order = (name) => [...o.matchAll(new RegExp(`type="radio" name="${name}" value="([a-z0-9]+)"`, 'g'))].map((m) => m[1]);
  assert.deepEqual(order('size'), ['small', 'normal', 'large']);
  assert.deepEqual(order('spacing'), ['compact', 'normal', 'roomy']);
});

test('the picture has room under the fixed top bar', () => {
  assert.match(readFileSync(join(HERE, '..', 'static', 'design.css'), 'utf8'), /\.d-big \{ scroll-margin-top: [\d.]+rem; \}/);
});

test('when the picture equals the saved look only "This is the design you use now." is shown', async () => {
  const s = service({ chosen: 'modern', look: { colour: 'blue', pageFormat: 'a4' } });
  const same = text(await one(ctx(s, 'modern')));
  assert.match(same, /This is the design you use now\./);
  assert.doesNotMatch(same, /You will save what the picture shows/);
  assert.match(text(await one(ctx(s, 'modern', 'colour=teal'))), /You will save what the picture shows/);
});

test('the result page links back to the page the change came from, and only to a known page', async () => {
  const { render } = await import('../src/pages/career-actions.mjs');
  const entry = (back) => ({ ok: true, action: 'design-set', back, summary: 'Saved.', sentence: 'x', tech: [], output: '', time: new Date().toISOString() });
  const page = (back) => render({ dataDir: '/x', params: { logId: 'a' }, state: { memoryEntry: () => entry(back) }, csrf: 't' });
  assert.match((await page('/career/design')).body.__html, /<a href="\/career\/design">Back to Design<\/a> · <a href="\/career\/history">History<\/a>/);
  assert.match((await page('/getting-ready')).body.__html, /<a href="\/getting-ready">Back to Getting ready<\/a>/);
  for (const b of [undefined, null, '/career/applications', 'https://example.com', 'toString']) assert.doesNotMatch((await page(b)).body.__html, /Back to /);
});
