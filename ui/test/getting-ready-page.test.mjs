// The Getting ready page and the Home card, against a temp data folder and made-up facts. Never the real claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { gettingReadyCard } from '../src/pages/getting-ready.mjs';
import { readGettingReady } from '../src/data/getting-ready-state.mjs';
import { mkdirSync } from 'node:fs';
import { createRuns } from '../src/run/runs.mjs';

const FILLED = {
  contact: { full_name: 'Alex Example', email: 'alex@example.invalid', phone: '+491512345678', city: 'Berlin', country: 'Germany', linkedin: 'https://www.linkedin.com/in/alex-example/', github: '', portfolio_url: '' },
  rights: { authorized_in: ['Germany'], visa_status: 'EU citizen', needs_sponsorship: false },
  availability: { notice_period: '3 months', earliest_start: '2027-02-01' },
  pay: { target_range: '85000-100000', currency: 'EUR', current: '' },
  where: { work_modes: ['remote'], cities: [], willing_to_relocate: false },
  languages: ['English C2'],
  targets: { roles: ['Engineer'], seniority: 'senior', avoid_industries: [] },
  answers: { heard_about_us: '', driving_licence: '', travel: '', eeo_default: '' },
  cover: { tone: '' },
};
const FRESH = { claudeFound: false, claudeState: null, cvExists: false, doctor: null, apply: null, example: [], portalsExists: false, rulesExist: false };
const READY = { claudeFound: true, claudeState: { state: 'ok' }, cvExists: true, doctor: { missing: [], unpersonalized: [] }, apply: FILLED, example: [], portalsExists: false, rulesExist: false };

async function setup(facts, { delayMs = 0 } = {}) {
  const f = makeFakeRoot();
  const fc = makeFakeClaude(f.root, { delayMs });
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, gettingReadyFacts: async () => facts, runsOptions: { claudePath: fc.path } });
  return { f, fc, app };
}

test('a fresh copy: every required item is not done and shows its fix, with both install commands and the plan note', async () => {
  const { app } = await setup(FRESH);
  try {
    const r = await get(app.port, '/getting-ready');
    assert.equal(r.status, 200);
    assert.match(r.body, /0 of 11 done/);
    assert.match(r.body, /curl --proto &#39;=https&#39; -fsSL https:\/\/claude\.ai\/install\.sh \| bash/);
    assert.match(r.body, /irm https:\/\/claude\.ai\/install\.ps1 \| iex/);
    assert.match(r.body, /free claude\.ai plan does not include it/);
    assert.match(r.body, /Add your CV/);
    assert.match(r.body, /action="\/career\/do\/profile-set"/);
    assert.match(r.body, /name="back" value="\/getting-ready"/);
    assert.doesNotMatch(r.body, /You are ready/);
    assert.doesNotMatch(r.body, /style=|<table|type="password"|name="[^"]*(birth|disab|health|password)/i);
  } finally { await app.close(); }
});

test('each check turns done with its facts, without a restart', async () => {
  let facts = FRESH;
  const f = makeFakeRoot();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, gettingReadyFacts: async () => facts });
  try {
    assert.match((await get(app.port, '/getting-ready')).body, /0 of 11 done/);
    facts = { ...FRESH, claudeFound: true };
    assert.match((await get(app.port, '/getting-ready')).body, /1 of 11 done/);
    facts = READY;
    const r = await get(app.port, '/getting-ready');
    assert.match(r.body, /11 of 11 done/);
    assert.match(r.body, /You are ready\. Paste a job link on Job hunt\./);
  } finally { await app.close(); }
});

test('rendering the page and Home many times starts no Claude run', async () => {
  const { fc, app } = await setup(FRESH);
  try {
    for (let i = 0; i < 5; i += 1) { await get(app.port, '/getting-ready'); await get(app.port, '/'); }
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(fc.calls().length, 0);
  } finally { await app.close(); }
});

test('the sample work rights show no preselected answer, and the visa box is required', async () => {
  const sample = { ...FILLED, rights: { authorized_in: ['United States'], visa_status: 'No sponsorship needed', needs_sponsorship: false }, where: { work_modes: [], cities: [], willing_to_relocate: null } };
  const { app } = await setup({ ...READY, apply: sample, example: ['rights.authorized_in', 'rights.visa_status'] });
  try {
    const b = (await get(app.port, '/getting-ready')).body;
    assert.doesNotMatch(b, /United States|No sponsorship needed/);
    const sel = /<select id="gr-needsSponsorship"[\s\S]*?<\/select>/.exec(b)[0];
    assert.doesNotMatch(sel, /selected="?[^>]*>(Yes|No)/);
    assert.equal((sel.match(/ selected/g) || []).length, 1); // only "Choose"
    assert.match(sel, /<option value="" selected>Choose/);
    assert.match(b, /<input type="text" id="gr-visaStatus"[^>]* required>/);
  } finally { await app.close(); }
});

test('a saved yes or no is shown once the user own countries and visa text are saved', async () => {
  const { app } = await setup(READY);
  try {
    const b = (await get(app.port, '/getting-ready')).body;
    assert.match(/<select id="gr-needsSponsorship"[\s\S]*?<\/select>/.exec(b)[0], /<option value="no" selected>/);
  } finally { await app.close(); }
});

test('private folds and form fields are marked for mask mode', async () => {
  const { app } = await setup(READY);
  try {
    const b = (await get(app.port, '/getting-ready')).body;
    for (const id of ['contact', 'availability', 'pay']) assert.match(b, new RegExp(`<details class="fold gr-fold gr-private" id="${id}"`));
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'static', 'pages.css'), 'utf8');
    assert.match(css, /data-mask="on"\] \.gr-form textarea/);
    assert.match(css, /data-mask="on"\] \.gr-form input\[type="tel"\]/);
    assert.match(css, /data-mask="on"\] \.gr-private/);
  } finally { await app.close(); }
});

test('while a check runs the page refreshes and says so', async () => {
  const f = makeFakeRoot();
  const fc = makeFakeClaude(f.root, { delayMs: 1500 });
  const runs = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path });
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs, gettingReadyFacts: async () => ({ ...READY, claudeState: null }) });
  try {
    assert.match((await get(app.port, '/getting-ready')).body, /Check Claude/);
    runs.start('claude-check', {});
    const b = (await get(app.port, '/getting-ready')).body;
    assert.match(b, /<noscript data-refresh="3"><meta http-equiv="refresh" content="3; url=\/getting-ready"><\/noscript>/);
    assert.match(b, /Checking Claude/);
    assert.doesNotMatch(b, />Check Claude</);
  } finally { runs.shutdown(); await app.close(); }
});

test('the ready message shows once on Home, then the card is gone', async () => {
  const f = makeFakeRoot();
  mkdirSync(join(f.dataDir, 'ui-state'), { recursive: true });
  const ctx = { dataDir: f.dataDir, rootDir: f.root, csrf: 'x'.repeat(64), runs: null, modules: {}, readFacts: async () => READY };
  const first = (await gettingReadyCard(ctx))?.__html ?? '';
  assert.match(first, /You are ready\./);
  assert.match(first, /Paste a job link on Job hunt/);
  assert.ok(readGettingReady(join(f.dataDir, 'ui-state')).readyShownAt);
  assert.equal((await gettingReadyCard(ctx))?.__html ?? '', '');
});

test('the Home card lists the first three open items and links to See all', async () => {
  const f = makeFakeRoot();
  mkdirSync(join(f.dataDir, 'ui-state'), { recursive: true });
  const card = (await gettingReadyCard({ dataDir: f.dataDir, rootDir: f.root, csrf: 'x'.repeat(64), runs: null, modules: {}, readFacts: async () => FRESH })).__html;
  assert.match(card, /0 of 11 done/);
  assert.match(card, /8 more to do\./);
  assert.match(card, /href="\/getting-ready">See all/);
  assert.equal((card.match(/gr-todo/g) || []).length, 3);
});

test('Home shows the card on a fresh copy, shows the ready message once, then no card', async () => {
  let facts = FRESH;
  const f = makeFakeRoot();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, gettingReadyFacts: async () => facts });
  try {
    const a = await get(app.port, '/');
    assert.match(a.body, /Getting ready/);
    assert.match(a.body, /0 of 11 done/);
    facts = READY;
    assert.match((await get(app.port, '/')).body, /You are ready\./);
    const c = await get(app.port, '/');
    assert.doesNotMatch(c.body, /You are ready\.|0 of 11|class="card gr-card/);
  } finally { await app.close(); }
});

test('if reading the checklist fails, Home still opens', async () => {
  const f = makeFakeRoot();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, gettingReadyFacts: async () => { throw new Error('boom'); } });
  try {
    const r = await get(app.port, '/');
    assert.equal(r.status, 200);
    assert.match(r.body, /<h1>Home<\/h1>/);
    assert.doesNotMatch(r.body, /gr-card/);
  } finally { await app.close(); }
});
