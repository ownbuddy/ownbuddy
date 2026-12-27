// The app as a paired phone gets it (specs/iphone.md, task 10): nothing drawn that rules.mjs refuses, the phone's bottom
// bar, one box for set-up and the small Settings page. The requests are marked as the door marks them; no door is opened.
import './guard-env.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { markPhone } from '../src/phone/request.mjs';
import { forPhone } from '../src/phone/draw.mjs';
import { ruleFor, ruleForFields } from '../src/phone/rules.mjs';
import { makeTemp, writeFiles, get } from './helpers.mjs';
import { WORLDS, copyJobSearch, TOKEN, fakeRuns, fakeDesign, cleanupWorlds } from './reach-world.mjs';

after(cleanupWorlds);
const runKind = () => null;
const plan = () => null;

// The same app twice: port as the Mac sees it, and as a paired phone does.
async function both(t, world, { look = 'classic', ...opts } = {}) {
  const temp = makeTemp();
  mkdirSync(join(temp.rootDir, 'project'), { recursive: true });
  copyJobSearch(temp.rootDir);
  WORLDS[world](temp.dataDir);
  writeFiles(temp.dataDir, { 'reminders.md': '# Reminders\n\n| Due | What | Module | Notes | Status |\n|---|---|---|---|---|\n| 2026-12-09 | Water the plants | reminders |  | open |\n' });
  if (opts.files) writeFiles(temp.dataDir, opts.files);
  const app = createApp({
    dataDir: temp.dataDir, rootDir: temp.rootDir, today: '2026-12-09', csrfToken: TOKEN, look, modules: ALL_ON, runs: fakeRuns(temp.dataDir, []),
    designRun: fakeDesign(), claudeReady: () => true, claudeFind: { claudePath: join(temp.dataDir, 'no-claude'), platform: 'darwin' }, ...opts,
  });
  const listen = async (handler) => {
    const server = createServer(handler);
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return server.address().port;
  };
  const mac = await listen(app);
  const phone = await listen((req, res) => { markPhone(req, { origin: 'https://made-up-mac.example', csrf: 'f'.repeat(64), runKind: (id) => opts.runs?.get(id)?.kind ?? runKind(), plan, refused: () => false }); app(req, res); });
  t.after(() => { app.close(); temp.cleanup(); });
  return { mac: (p) => get(mac, p), phone: (p) => get(phone, p) };
}

// Every link and form of a page that the phone's rules would refuse.
function refused(body, here, kindOf = runKind) {
  const value = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1].replaceAll('&amp;', '&') ?? null;
  const at = (href) => { const u = new URL(href, `https://x.invalid${here}`); return u.origin === 'https://x.invalid' ? u : null; };
  const bad = [];
  for (const [tag] of body.matchAll(/<a\b[^>]*>/g)) {
    const href = value(tag, 'href');
    if (href === null || href.startsWith('#') || !at(href)) continue;
    const u = at(href);
    if (ruleFor({ method: 'GET', url: u.pathname + u.search, runKind, plan }) !== 'phone' || (u.pathname === '/settings' && u.hash)) bad.push(`link ${href}`);
  }
  for (const [form, tag] of body.matchAll(/(<form\b[^>]*>)[\s\S]*?<\/form>/g)) {
    const actions = [value(tag, 'action') ?? here, ...[...form.matchAll(/<button\b[^>]*>/g)].map(([b]) => value(b, 'formaction')).filter(Boolean)];
    const method = (value(tag, 'method') ?? 'get').toUpperCase();
    const fields = new URLSearchParams([...form.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)].map(([i]) => [value(i, 'name') ?? '', value(i, 'value') ?? '']));
    for (const action of actions) {
      const url = at(action).pathname + at(action).search;
      let said = ruleFor({ method, url, runKind: kindOf, plan });
      if (said === 'fields') said = ruleForFields({ url, fields, runKind: kindOf });
      // a task that is not there any more is the server's to refuse: nothing here runs one
      if (said !== 'phone') bad.push(`form ${method} ${action}`);
    }
  }
  return bad;
}

const PAGES = ['/', '/settings', '/report', '/reminders', '/notes', '/tasks', '/letters', '/letters/new', '/people', '/people/new', '/people/birthdays',
  '/learn', '/learn/new', '/learn/review', '/expenses', '/expenses/owed', '/expenses/new', '/expenses/budgets', '/expenses/bills', '/expenses/import',
  '/career', '/career/applications', '/career/applications/1', '/career/applications/3', '/career/inbox', '/career/compare', '/career/selection?n=1&n=3',
  '/career/actions', '/career/follow-ups', '/career/history', '/career/runs', '/career/settings', '/career/cv', '/career/scan', '/career/scan?tab=scheduled',
  '/career/scan?tab=free', '/career/apply-helper', '/career/analytics', '/career/portals', '/career/one-click', '/career/documents', '/career/design',
  '/career/assistant', '/career/skills', '/career/pitch', '/getting-ready', '/settings/backups', '/nope'];

const HEAD_TAGS = ['rel="manifest" href="/static/manifest.webmanifest"', 'rel="apple-touch-icon" href="/static/icon-180.png"', 'src="/static/phone.js"', 'name="theme-color"', 'href="/static/phone-app.css"'];
const bar = (body) => /<nav class="(?:rt-bottom|bottombar)"[^>]*>([\s\S]*?)<\/nav>/.exec(body)[1]
  .split('</a>').slice(0, -1).map((a) => a.replace(/<svg[\s\S]*?<\/svg>|<[^>]*>/g, '').trim());

for (const look of ['classic', 'route']) {
  test(`${look}: no page drawn for a phone has a link or form that is refused, and each has the phone's bottom bar`, async (t) => {
    for (const world of ['tracker', 'empty', 'oneclick']) {
      const s = await both(t, world, { look });
      for (const path of PAGES) {
        const r = await s.phone(path);
        if (path === '/getting-ready' || path === '/settings/backups') continue; // the door answers these itself
        assert.deepEqual(refused(r.body, path), [], `${world} ${path}`);
        assert.deepEqual(bar(r.body), ['Home', 'Reminders', 'Job hunt', 'Documents', 'More'], path);
        assert.match(r.body, /id="more-menu"/, path);
        for (const tag of HEAD_TAGS) assert.equal(r.body.split(tag).length, 2, `${path} ${tag}`);
      }
    }
  });

  test(`${look}: a part that is turned off leaves the phone's bar`, async (t) => {
    const s = await both(t, 'tracker', { look, modules: { ...ALL_ON, career: false, letters: false } });
    assert.deepEqual(bar((await s.phone('/')).body), ['Home', 'Reminders', 'More']);
    const off = (await s.phone('/letters')).body;
    assert.match(off, /Turn it on in Settings on your Mac\./);
    assert.deepEqual(refused(off, '/letters'), []);
  });

  test(`${look}: set-up that is not finished is one box on a phone; the Mac keeps its list`, async (t) => {
    const s = await both(t, 'empty', { look });
    const phone = (await s.phone('/')).body;
    const mac = (await s.mac('/')).body;
    assert.match(mac, /href="\/getting-ready/);
    for (const tag of HEAD_TAGS) assert.ok(!mac.includes(tag), tag); // the Mac's pages get none of them
    assert.match(phone, /<\/header><div class="notice notice-info" role="status"><div><p>Finish setting up on your Mac\. Some things do not work until then\./); // under the title
    assert.doesNotMatch(phone, /class="card gr-|\/getting-ready|look-set|href="\/project"/);
    assert.doesNotMatch(mac, /Finish setting up on your Mac/);
  });

  test(`${look}: Settings on a phone is light or dark and hide private details, nothing else`, async (t) => {
    const s = await both(t, 'tracker', { look });
    const body = (await s.phone('/settings')).body;
    const main = body.slice(body.indexOf('<main'), body.indexOf('</main>'));
    assert.match(main, /id="theme-toggle"[^>]*>Light or dark</);
    assert.match(main, /id="mask-toggle"[\s\S]*Hide private details/);
    assert.match(main, /This is set up on your Mac\./);
    assert.doesNotMatch(main, /<form|<a /);
    for (const id of ['theme-toggle', 'mask-toggle']) assert.equal(body.split(`id="${id}"`).length, 2, id); // once, so the script finds it
    assert.match((await s.mac('/settings')).body, /id="parts"/);
  });
}

test('forPhone: what goes, what stays as words', () => {
  const draw = (page, url = '/career') => forPhone(page, { url, runKind: () => 'backup', plan });
  const form = (action, inner = '') => `<form method="post" action="${action}">${inner}<button type="submit">Go</button></form>`;
  const kind = (k) => form('/career/do/run-start', `<input type="hidden" name="kind" value="${k}">`);
  assert.equal(draw(form('/career/do/update-now')), '');
  assert.equal(draw(`<section><h2>Rules</h2>${form('/career/do/rules-set')}</section>`), '<section><h2>Rules</h2><p class="note">Do this on your Mac.</p></section>');
  assert.equal(draw(`<section>${form('/career/do/rules-set')}${kind('evaluate')}</section>`), `<section>${kind('evaluate')}</section>`);
  assert.equal(draw(kind('backup')), '');
  assert.equal(draw(kind('evaluate')), kind('evaluate'));
  assert.equal(draw(form('/tasks/retry/20261228-101500-0a1b2c3d')), ''); // the run it names is a backup
  assert.equal(draw(`<details><summary>Change</summary><div>${form('/career/do/rules-set')}</div></details>`), '');
  assert.equal(draw(`<form method="post" action="/reminders/new" id="f"></form><button form="f">A</button>${form('/career/do/rules-set').replace('<form', '<form id="g"')}<button form="g">B</button>`),
    '<form method="post" action="/reminders/new" id="f"></form><button form="f">A</button>');
  assert.equal(draw('<a class="btn btn-secondary" href="/settings/backups">Open Backups</a>'), '');
  assert.equal(draw('<p>See <a href="/settings/backups">why</a>.</p>'), '<p>See why.</p>');
  assert.equal(draw('<p>Not set up. <a href="/getting-ready">Get ready</a></p>'), '<p>Not set up. Do this on your Mac</p>');
  assert.equal(draw('<p><a href="/settings#m-notes">Turn it on in Settings.</a></p>'), '<p>Turn it on in Settings on your Mac.</p>');
  const stays = '<a href="/reminders">R</a><a href="#main">S</a><a href="https://example.com/x">E</a><a href="?tab=all">T</a><a class="nav-item" href="/settings">G</a>';
  assert.equal(draw(stays), stays);
});

// The forms of the page itself (not the menu) that the rules let a phone send, one line each: "address what".
function allowedForms(body, here, kindOf) {
  const main = body.slice(body.indexOf('<main'), body.indexOf('</main>'));
  const out = [];
  for (const [form, tag] of main.matchAll(/(<form\b[^>]*>)[\s\S]*?<\/form>/g)) {
    if (refused(form, here, kindOf).length) continue;
    const hidden = [...form.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)].map(([i]) => i).filter((i) => !i.includes('name="csrf"'));
    out.push(`${/\saction="([^"]*)"/.exec(tag)?.[1] ?? here} ${hidden.join('')}`);
  }
  return out;
}

const ITEMS = {
  'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-09 | Water the plants | other | manual | open | |\n\n## Done\n\n| Due | What | Module | Done on | Note |\n|---|---|---|---|---|\n',
  'letters/register.md': '# Letter register\n\n| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-01 | City tax office | Tax notice 2025 | 12/345 | Pay 120 EUR | 2026-12-12 | open |  |\n',
  'people/people.md': '| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n| Ann Example | friend | 14 December | likes tea | book | 2026-11-01 |\n',
  'expenses/transactions.csv': 'date,amount,currency,category,merchant,note,source\n2026-12-08,7.80,EUR,other,snack point,,manual\n',
  'notes/index.md': '| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Sample shop | A sample online shop | sample-shop | 2026-12-07 | | Discussing |\n',
  'notes/sample-shop/notes.md': '# Sample shop\n\n## Where it stands\nRuns.\n\n## Open points\n- Fix or rebuild?\n\n## Notes\n### 2026-12-07: Rebuild?\nThe theme is old.\n',
};

for (const look of ['classic', 'route']) {
  test(`${look}: on item pages and a run page the phone keeps every form it may send, and only those`, async (t) => {
    const temp = makeTemp();
    const runs = fakeRuns(temp.dataDir, [{ id: '20261209-100000-0a1b2c3d', kind: 'research', status: 'failed', error: 'It stopped.', params: { target: 'Made-up Co' } }]);
    temp.cleanup();
    const s = await both(t, 'tracker', { look, runs, files: ITEMS });
    const kindOf = (id) => runs.get(id)?.kind ?? null;
    const links = async (list, re) => re.exec((await s.mac(list)).body)?.[0];
    const pages = [await links('/reminders', /\/reminders\/(?!(?:new|done|snooze|undo|edit|delete)\b)[a-z0-9-]+(?=["?#\/])/), '/letters/2026-12-01-city-tax-office', '/people/ann-example',
      await links('/expenses/transactions', /\/expenses\/t\/[a-z0-9-]+/), '/notes/sample-shop', '/career/runs/20261209-100000-0a1b2c3d'];
    for (const path of pages) {
      assert.ok(path, `every kind of item has a page: ${pages}`);
      const [mac, phone] = [await s.mac(path), await s.phone(path)];
      assert.deepEqual([mac.status, phone.status], [200, 200], path);
      assert.deepEqual(refused(phone.body, path, kindOf), [], path);
      const want = allowedForms(mac.body, path, kindOf);
      assert.ok(want.length, `${path} has a form`);
      assert.deepEqual(allowedForms(phone.body, path, kindOf), want, path);
    }
  });
}
