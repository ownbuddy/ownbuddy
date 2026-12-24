// The frame of the new look: side menu, five places, top row and phone row around every page. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { placeOf } from '../src/look/places.mjs';
import { setMenuBadge } from '../src/shell.mjs';

const TRACKER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Example Works | Engineer | 4.2/5 | Evaluated | ❌ | | |\n';
const PLACE = { '/career': '/career', '/career/inbox': '/career/inbox', '/career/scan': '/career/inbox', '/career/portals': '/career/inbox', '/career/pitch': '/career/inbox',
  '/career/applications': '/career/applications', '/career/applications/1': '/career/applications', '/career/follow-ups': '/career/applications', '/career/one-click': '/career/applications',
  '/career/compare': '/career/applications', '/career/applications/1/apply': '/career/applications', '/career/applications/1/cover-draft': '/career/applications',
  '/career/cv': '/career/cv', '/career/design': '/career/cv', '/career/skills': '/career/cv', '/career/documents': '/career/cv',
  '/career/analytics': '/career/analytics', '/career/history': '/career/analytics', '/career/actions/x': '/career/analytics' };
const NO_PLACE = ['/', '/career/assistant', '/career/settings', '/career/runs', '/tasks', '/notes', '/learn', '/letters', '/reminders', '/expenses', '/people', '/project', '/settings', '/getting-ready', '/nothing'];

async function open(t, opts = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'career/data/applications.md': TRACKER });
  const app = await startApp({ ...temp, look: 'route', ...opts });
  t.after(async () => { await app.close(); temp.cleanup(); });
  return async (path) => (await get(app.port, path)).body;
}
const side = (body) => /<nav class="rt-side"[\s\S]*?<\/nav>/.exec(body)[0];
const marked = (nav) => [...nav.matchAll(/<a class="[^"]*" href="([^"]+)" aria-current="(?:page|true)"/g)].map((m) => m[1]);
const five = ['/career', '/career/inbox', '/career/applications', '/career/cv', '/career/analytics'];

test('every address has the side menu, the five places and no old section row', async (t) => {
  const page = await open(t);
  for (const path of [...Object.keys(PLACE), ...NO_PLACE]) {
    const body = await page(path);
    assert.match(body, /<html lang="en" data-theme="light" data-look="route">/, path);
    assert.match(body, /<link rel="stylesheet" href="\/static\/route\.css">/, path);
    assert.doesNotMatch(body, /<nav class="sec"|class="topnav"|style="/, path);
    for (const href of five) assert.ok(side(body).includes(`href="${href}"`), `${path} side ${href}`);
    const places = marked(side(body)).filter((h) => five.includes(h));
    assert.deepEqual(places, PLACE[path] ? [PLACE[path]] : [], path);
    assert.equal((body.match(/<nav class="rt-bottom" aria-label="Job hunt">[\s\S]*?<\/nav>/)[0].match(/class="rt-tab"/g)).length, 5, path);
    for (const id of ['more-menu', 'main', 'mask-toggle', 'theme-toggle', 'keys-open', 'keys-help']) assert.equal(body.split(`id="${id}"`).length, 2, `${path} #${id}`);
    assert.match(body, /href="\/tasks" aria-label="Tasks/, path);
    assert.ok(body.includes(`class="rt-sq rt-prefs" href="${path.startsWith('/career') ? '/career/settings' : '/settings'}"`), path); // Job hunt preferences only inside Job hunt
    assert.match(body, /href="\/career\/assistant/, path);
    assert.match(body, /class="rt-link rt-other settings-btn" href="\/settings"/, path);
  }
});

// What the old section row led to is still one press away, from the place that holds it.
test('each place links its own pages', async (t) => {
  const page = await open(t);
  const rows = async (path) => [...(/<nav class="subnav rt-places"[\s\S]*?<\/nav>/.exec(await page(path))?.[0] ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(await rows('/career'), []);
  assert.deepEqual(await rows('/career/scan'), ['/career/inbox', '/career/scan', '/career/scan?tab=scheduled', '/career/portals', '/career/pitch']);
  assert.deepEqual(await rows('/career/applications'), ['/career/applications', '/career/follow-ups', '/career/one-click']);
  assert.deepEqual(await rows('/career/design'), ['/career/cv', '/career/design', '/career/skills', '/career/documents']);
  assert.deepEqual(await rows('/career/history'), ['/career/analytics', '/career/history']);
  assert.deepEqual(await rows('/tasks'), ['/tasks', '/career/runs']);
  assert.match(await page('/career/cv'), /href="\/career\/assistant\?page=%2Fcareer%2Fcv"/);
});

test('switched off parts and a missing Project folder stay out of the menu', async (t) => {
  const page = await open(t, { modules: { ...ALL_ON, career: false, letters: false }, noProject: true });
  const body = await page('/');
  assert.doesNotMatch(side(body), /href="\/(career|letters|project)/);
  assert.doesNotMatch(body, /href="\/career(\/assistant|\/settings)?"/);
  assert.match(side(body), /href="\/reminders"/);
  assert.match(body, /class="rt-sq rt-prefs" href="\/settings" aria-label="Settings"/);
  assert.match(body, /<nav class="rt-bottom" aria-label="Quick">/);
});

test('personal pages stay marked for Hide private details', async (t) => {
  const page = await open(t);
  assert.match(await page('/reminders'), /<div class="page private-page" id="main">/);
  assert.match(await page('/career'), /<div class="page private-page" id="main">/);
  assert.match(await page('/settings'), /<div class="page" id="main">/);
});

test('route.css is served and placeOf names no place for the top row pages', async (t) => {
  const page = await open(t);
  assert.match(await page('/static/route.css'), /html\[data-look="route"\]/);
  for (const p of ['/career/settings', '/career/assistant', '/career/runs', '/career/confirm/x']) assert.equal(placeOf(p), null, p);
  assert.equal(placeOf('/career/paste/abc').key, 'find');
});

test('the update notice and the running count show in the new frame', async (t) => {
  const page = await open(t);
  setMenuBadge('/settings', 1);
  setMenuBadge('/career/runs', 2);
  t.after(() => { setMenuBadge('/settings', 0); setMenuBadge('/career/runs', 0); });
  const body = await page('/tasks');
  assert.match(body, /href="\/settings#updates">[\s\S]*?New version/);
  assert.match(body, /aria-label="All of Ownbuddy, a new version is ready"/);
  assert.match(body, /aria-label="Settings, a new version is ready"/);
  assert.match(body, /Claude runs <span class="menu-badge">2<\/span>/);
});
