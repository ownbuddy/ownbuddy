// Safety net B (T2): the same press stores the same bytes in both looks.
// For each action that writes, two equal folders of made-up data are made. In each, the page is drawn in one look, its own
// form is sent with the same typed values, the change is confirmed, and every file is compared. Only random ids and
// clock times are masked. The real job-search scripts run, on a temporary copy of them, in temporary folders only.
// Today it compares classic with classic; BYTES_LOOK=route (later: change SECOND) compares classic with the new look.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, get, writeFiles, assertUnderTemp } from './helpers.mjs';
import { createState } from '../src/state.mjs';
import { runScript } from '../src/run/exec.mjs';
import { DEFINITIONS } from '../src/actions/registry.mjs';
import { copyJobSearch, readPage, post, fakeRuns, fakeDesign, fakeClaude, TOKEN, WORLDS, cleanupWorlds } from './reach-world.mjs';

const SECOND = process.env.BYTES_LOOK || 'classic';
const AT_ONCE = 4;
// The app lets one change be written at a time in the whole process, so the confirm presses take turns.
let turn = Promise.resolve();
const oneAtATime = (work) => { const mine = turn.then(work); turn = mine.catch(() => {}); return mine; };

const home = mkdtempSync(join(tmpdir(), 'lo-bytes-'));
assertUnderTemp(home);
after(() => { rmSync(home, { recursive: true, force: true }); cleanupWorlds(); });
const rootDir = join(home, 'root');
mkdirSync(join(rootDir, 'project'), { recursive: true });
copyJobSearch(rootDir);
const claude = fakeClaude(home);

// The starting data every case gets its own copy of: the reach test's "tracker" world and a few things more.
const base = join(home, 'base');
mkdirSync(base);
WORLDS.tracker(base);
writeFiles(base, {
  'career/config/profile.yml': 'candidate:\n  full_name: Zoë Müller\n  email: person@example.com\n  location: Berlin\ntarget_roles:\n  primary:\n    - Backend Engineer\n',
  'reminders.md': '# Reminders\n\n| Due | What | Module | Notes | Status |\n|---|---|---|---|---|\n| 2026-12-20 | Water the plants | reminders |  | open |\n',
});

// ---- the cases ----
// page: where the form is drawn. with: values that must already be in that form (to pick the right one).
// type: what the person types or chooses; the same in both looks. button: [name, value] of the button pressed.
const c = (action, page, rest = {}) => ({ action, page, ...rest });
const ADVICE = '20261209-090000-000000a1';
const PROJECT = '20261209-090000-000000a2';
const STATUSES = ['Evaluated', 'Speculative', 'Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Hired', 'Rejected', 'Discarded', 'SKIP'];
const CASES = [
  // row 3 is Applied, so "Applied" is chosen on row 1 instead
  ...STATUSES.map((s) => c('status', '/career/applications/' + (s === 'Applied' ? 1 : 3), { id: `status ${s}`, type: { status: s } })),
  c('status', '/career/applications/selection?', { id: 'status, several rows', page: '/career/selection?n=1&n=3&n=4', type: { status: 'Rejected', note: 'Grüße from Zoë' }, fields: [['n', '1'], ['n', '3'], ['n', '4']] }),
  // first a real status change in the same folder, then its own Undo button on the result page
  c('status-undo', null, { first: c('status', '/career/applications/3', { type: { status: 'Responded' } }) }),
  c('pdf-ready', '/career/applications/1'),
  c('delete', '/career/applications/2'),
  c('followup-log', '/career/follow-ups', { type: {} }),
  c('followup-log', '/career/follow-ups', { id: 'followup-log with details', with: ['note'], type: { note: 'Called Jürgen | again', contact: 'Jürgen' } }),
  c('followup-snooze', '/career/follow-ups', { type: { date: '2027-01-15' } }),
  c('followup-clear', '/career/follow-ups'),
  c('followup-seed', '/career/follow-ups', { type: { n: '14' } }),
  c('followup-remove', '/career/follow-ups'),
  c('interview-date', '/career/applications/3', { type: { date: '2027-01-20', time: '09:30', round: 'Zweite Runde' } }),
  c('interview-remove', '/career/applications/6'),
  c('inbox-skip', '/career/inbox'),
  c('inbox-restore', '/career/inbox?tab=skipped', { also: ['/career/inbox', '/career/inbox?tab=all', '/career/inbox?tab=processed'] }),
  c('scan-inbox-add', '/career/scan?tab=fresh', { also: ['/career/inbox', '/career'] }),
  c('cv-save', '/career/cv', { type: { text: '# Zoë Müller\n\nNew summary.\n' } }),
  c('profile-set', '/career/settings', { with: ['location'], type: { location: 'München' } }),
  c('personalization-set', '/career/settings', { type: { exitNarrative: 'I like small teams.' } }),
  c('cadence-set', '/career/settings', { type: { applied_first_days: '9' } }),
  c('rules-set', '/career/settings', { type: { text: '- Prefer small teams.' } }),
  c('memory-add', '/career/settings', { type: { fact: 'Zoë speaks German.' } }),
  c('portals-filters', '/career/portals', { type: { positive: 'Engineer\nDeveloper' } }),
  c('portals-set-url', '/career/portals', { type: { url: 'https://job-boards.greenhouse.io/quillbrookexample' } }),
  c('portals-add-url', '/career/portals', { type: { name: 'Neue Firma', url: 'https://job-boards.greenhouse.io/neuefirmaexample' } }),
  c('scheduled-create', '/career/scan?tab=scheduled', { type: { name: 'Zoë morning scan', positive: 'Engineer' } }),
  c('scheduled-edit', '/career/scan?tab=scheduled', { type: { name: 'Renamed scan' } }),
  c('scheduled-pause', '/career/scan?tab=scheduled'),
  c('scheduled-resume', '/career/scan?tab=scheduled'),
  c('scheduled-delete', '/career/scan?tab=scheduled'),
  c('portals-start', '/career/portals', { without: ['career/portals.yml'] }),
  c('skills-answer', '/career/skills', { direct: true, type: { 'level:s0': 'yes', 'note:s0': 'At Müller Labs' } }),
  c('design-set', '/getting-ready', { type: { pageFormat: 'a4' }, realDesign: true }),
  c('rules-add', `/career/analytics?view=advice&run=${ADVICE}`, { specs: [{ id: ADVICE, kind: 'search-advice', files: { 'advice.json': { summary: 'x', advice: [], rules: [{ line: 'Prefer small teams.', why: 'x' }] } } }] }),
  c('project-add', `/career/skills?project=${PROJECT}`, { specs: [{ id: PROJECT, kind: 'project-read', files: { 'project.json': { name: 'TinyQueue', tagline: 'A queue', context: 'Personal', bullets: ['Built a queue.'], source: 'the link' }, 'output.md': '<<project:json>> {"name":"TinyQueue","tagline":"A queue","context":"Personal","bullets":["Built a queue."],"source":"the link"}' } }] }),
  c('modules-set', '/settings', { direct: true, with: ['module=learn'] }),
  c('morning-set', '/settings', { direct: true, type: { hour: '8' } }),
  c('alerts-set', '/settings', { direct: true }),
];
// Actions that start Claude write no file of the person: what they ask the run to do must be equal.
const RUN_CASES = [
  c('ai-evaluate', '/career', { type: { url: 'https://jobs.example.com/a/1' } }),
  c('ai-pdf', '/career/applications/1'),
  c('ai-cover', '/career/applications/1/cover-draft', { type: { why: 'I like the product.', problem: 'Slow builds.', approach: 'Measure first.' } }),
  c('ai-offer', '/career/applications/7', { type: { offer: 'Pay 70,000 EUR.' } }),
  c('ai-research', '/career/applications/1/cover-draft', { type: { target: 'https://example.com/my-project' } }),
  c('run-start', '/career/scan?tab=free', { id: 'run-start free scan', with: ['kind=scan-free'] }),
  c('run-start', '/career/cv', { id: 'run-start CV text', with: ['kind=cv-ingest'], type: { text: 'Zoë Müller, engineer.' } }),
];

// Every other action, and why it is not compared here. A new action must be put in one of the three lists.
const NOT_COMPARED = {
  'look-set': 'it is the switch itself', 'look-notice-seen': 'only the settings file, in the new look alone', 'run-apply': 'writes only through the write kinds covered above', 'run-cancel': 'writes nothing of the person', 'claude-set': 'needs an installed Claude to list',
  'cv-studio-save': 'needs a made tailored CV and its PDF program', 'cover-pdf': 'needs the PDF browser', 'cover-pdf-confirmed': 'needs the PDF browser', 'cv-upload': 'a file upload; the CV text form is compared', 'portals-add': 'looks the company up on the network',
  'shortlist-score': 'starts runs only', 'update-connect': 'changes the app, not the data', 'update-check': 'network', 'update-now': 'changes the app', 'update-undo': 'changes the app', 'update-later': 'update bookkeeping', 'update-skip': 'update bookkeeping',
  'claude-check': 'starts a run only', 'ollama-look': 'starts a run only', 'ollama-check': 'starts a run only', 'getting-ready-show': 'screen bookkeeping', 'signin-start': 'sign in', 'signin-cancel': 'sign in', 'signin-retry': 'sign in', 'codex-signin-start': 'sign in', 'codex-signin-cancel': 'sign in', 'ai-set': 'only the settings file, while Codex is in the registry', 'ai-reset': 'only a damaged settings file, while Codex is in the registry', 'codex-check': 'starts a run only', 'copilot-signin-start': 'sign in', 'copilot-signin-cancel': 'sign in', 'copilot-sign-out': 'sign in', 'copilot-check': 'starts a run only', 'setup-start': 'installs programs', 'job-set': 'changes a job of the computer, not the data: settings-jobs.test.mjs, both looks',
  'backup-now': 'starts a copy of the files, none of them changes', 'backup-weekly': 'only the settings file, from a page both looks share', 'backup-show': 'opens a folder, writes nothing', 'backup-place': 'the settings file and a disk, from a page both looks share', 'restore-stop': 'stops a running task, writes no file of the person', 'backup-restore': 'from a page both looks share; restore-app and restore-flow tests', 'backup-delete': 'from a page both looks share; backup-manage tests', 'kept-remove': 'from a page both looks share; backup-manage tests', 'kept-show': 'opens a folder, from a page both looks share', 'backup-recheck': 'reads a backup, from a page both looks share', 'check-run': 'only reads; the result file is not one of the person’s files',
  'mac-app-make': 'the Mac app, not the data: mac-app.test.mjs', 'mac-app-open': 'opens the Mac app', 'mac-app-remove': 'the Mac app, not the data', 'mac-app-tools': 'opens a window of the Mac', 'mac-app-hide': 'only the settings file: mac-app.test.mjs',
  ...Object.fromEntries(['start', 'retry', 'anyway', 'skip', 'same', 'stop', 'login', 'approve', 'refill'].map((n) => [`one-click-${n}`, 'moves a one click job; the pages are not redrawn by the new look yet'])),
  ...Object.fromEntries(['jobs', 'apply', 'link', 'gaps', 'move', 'pause', 'resume', 'stop'].map((n) => [`paste-${n}`, 'moves a pasted list; the pages are not redrawn by the new look yet'])),
};

// ---- one case in one look ----
// The form as this look drew it, with the typed values put in. Returns { fields: [[name, value]] }.
async function pressOn(app, k, look) {
  let form = null;
  for (const page of [k.page, ...(k.also ?? [])]) {
    const res = await get(app.port, encodeURI(page));
    assert.equal(res.status, 200, `${look}: ${page} answered ${res.status}`);
    const forms = readPage(res.body, page).forms.filter((f) => f.method === 'post' && f.action === `/career/do/${k.action}`);
    form = forms.find((f) => (k.with ?? []).every((w) => (w.includes('=') ? f.values.has(w) : f.fields.has(w))));
    if (form) break;
  }
  assert.ok(form, `${look}: no ${k.id ?? k.action} form on ${k.page}`);
  const type = k.type ?? {};
  for (const name of Object.keys(type)) assert.ok(form.fields.has(name), `${look}: the ${k.action} form has no field "${name}"`);
  const button = form.buttons[0] ? [form.buttons[0]] : [];
  const kept = [...form.drawn, ...button].filter(([n]) => !(n in type) && !(k.fields ?? []).some(([m]) => m === n) && n !== 'csrf');
  return [...kept, ...(k.fields ?? []), ...Object.entries(type)];
}

const MASKS = [
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>'],
  [/\d{8}-\d{6}-[0-9a-f]{8}/g, '<run-id>'],
  [/\d{4}-\d{2}-\d{2}T\d{2}[:-]\d{2}[:-]\d{2}([.-]\d{1,3})?Z?/g, '<time>'],
  [/"durationMs":\d+/g, '"durationMs":<ms>'],
  [/(\.bak|backup)[-.]\d{8,17}/g, '$1-<stamp>'],
  [/ownbuddy-bytes-[^/"]+|lo-bytes-[^/"]+\/[^/"]+/g, '<folder>'],
];
const mask = (t) => MASKS.reduce((s, [re, to]) => s.replace(re, to), t);
function snapshot(dir, rel = '', out = {}) {
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    const st = lstatSync(join(dir, r));
    if (st.isDirectory()) snapshot(dir, r, out);
    else if (st.isFile()) {
      let key = mask(r);
      while (key in out) key += '+';
      out[key] = mask(readFileSync(join(dir, r), 'latin1'));
    }
  }
  return out;
}
const differences = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
  .filter((f) => a[f] !== b[f]).map((f) => (!(f in a) ? `${f} only in the second` : !(f in b) ? `${f} only in the first` : `${f} differs`));

// Ids in temporary input folders are random: their order in a listing is not. Sort those by content.
function settle(snap) {
  const out = {};
  const random = new Map();
  for (const [k, v] of Object.entries(snap)) {
    if (!/<uuid>|<run-id>/.test(k)) { out[k] = v; continue; }
    const key = k.replace(/\++$/, '');
    random.set(key, [...(random.get(key) ?? []), v]);
  }
  for (const [k, v] of random) out[k] = v.sort().join('\n---\n');
  return out;
}

// Sends one form as the look drew it and says yes. Returns the address of the result page and its text.
const asked = []; // every question and answer page of the new look
async function press(app, k, look) {
  const body = new URLSearchParams(await pressOn(app, k, look));
  body.set('csrf', TOKEN);
  let res = await oneAtATime(() => post(app.port, `/career/do/${k.action}`, body)); // some actions write at the first press
  assert.equal(res.status, 303, `${look}: ${k.id ?? k.action} was refused: ${res.body.slice(0, 300)}`);
  if (k.direct) return { to: res.to, result: '' };
  assert.match(res.to, /^\/career\/confirm\//, `${look}: ${k.id ?? k.action} did not lead to a confirm page (${res.to})`);
  const confirm = await get(app.port, res.to);
  assert.match(confirm.body, look === 'route' && /delete|remove/.test(k.action) ? /class="btn btn-danger danger-button">Yes, remove it/ : /Yes, do it/, `${look}: ${k.id ?? k.action} cannot be confirmed: ${confirm.body.split('<h1')[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300)}`);
  res = await oneAtATime(() => post(app.port, res.to, {}));
  assert.equal(res.status, 303, res.body.slice(0, 300));
  const result = (await get(app.port, res.to.split('#')[0])).body;
  if (look === 'route') asked.push([k.id ?? k.action, confirm.body], [`${k.id ?? k.action} result`, result]);
  return { to: res.to, result };
}

// The design script's own answer (its settings hash must be the real one), with "the PDF browser is here" so that no
// computer's installation changes what the page offers. Nothing is drawn.
const realDesignStatus = (dataDir) => async ({ args }) => {
  const r = await runScript({ jobSearchDir: join(rootDir, 'job-search'), dataDir, key: 'cvDesign', args });
  const j = JSON.parse(r.stdout);
  return { stdout: JSON.stringify({ ...j, browser: { present: true } }) };
};

let folders = 0;
async function inLook(k, look, { claudeRuns = false } = {}) {
  const dataDir = join(home, `case-${folders++}`, 'data');
  cpSync(base, dataDir, { recursive: true });
  for (const f of k.without ?? []) rmSync(join(dataDir, f));
  const runs = fakeRuns(dataDir, k.specs ?? [], { startOk: claudeRuns });
  const app = await startApp({
    dataDir, rootDir, csrfToken: TOKEN, look, runs, designRun: k.realDesign ? realDesignStatus(dataDir) : fakeDesign(), claudeReady: () => true,
    claudeFind: { claudePath: claude, platform: 'darwin' }, runsOptions: { claudePath: claude },
  });
  try {
    let page = k.page;
    if (k.first) page = (await press(app, k.first, look)).to.split('#')[0];
    const before = settle(snapshot(dataDir));
    const { result } = await press(app, { ...k, page }, look);
    const last = createState(join(dataDir, 'ui-state')).allEntries().at(-1);
    return { files: settle(snapshot(dataDir)), before, started: runs.started, result, failedLog: last?.ok === false };
  } finally {
    await app.close();
  }
}

async function inParallel(list, work) {
  const failed = [];
  const queue = [...list];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let k = queue.shift(); k; k = queue.shift()) {
      try { await work(k); } catch (e) { failed.push(`${k.id ?? k.action}: ${String(e.message).split('\n')[0]}`); }
    }
  }));
  return failed.sort();
}

async function compare(k, second = k) {
  const [a, b] = [await inLook(k, 'classic'), await inLook(second, SECOND)];
  // the press must really have stored the change: a refused or failed one would compare equal too
  const stored = differences(a.before, a.files).filter((f) => !/^ui-state\/(inputs\/|actions|log)/.test(f));
  assert.ok(stored.length > 0, `nothing was stored (${differences(a.before, a.files).join(', ') || 'no file changed'})`);
  if (!k.direct) assert.ok(!a.failedLog, 'the change failed');
  if (process.env.SHOW) console.log(k.id ?? k.action, stored.join(' | '));
  const unequal = differences(a.files, b.files);
  assert.ok(unequal.length === 0, `the two looks stored different bytes: ${unequal.join(', ')}`);
  return { a, b };
}

test('every action is compared, or says why not', () => {
  const named = [...new Set([...CASES, ...RUN_CASES].map((k) => k.action)), ...Object.keys(NOT_COMPARED)];
  assert.deepEqual(named.sort(), Object.keys(DEFINITIONS).sort());
});

test(`the same press stores the same bytes: classic and ${SECOND}`, async () => {
  assert.deepEqual(await inParallel(CASES, (k) => compare(k)), []);
});

test(`the same press asks Claude for the same work: classic and ${SECOND}`, async () => {
  assert.deepEqual(await inParallel(RUN_CASES, async (k) => {
    const [a, b] = [await inLook(k, 'classic', { claudeRuns: true }), await inLook(k, SECOND, { claudeRuns: true })];
    assert.ok(a.started.length > 0, 'no run was asked for');
    assert.deepEqual(JSON.parse(mask(JSON.stringify(a.started))), JSON.parse(mask(JSON.stringify(b.started))));
  }), []);
});

test('a single changed value is caught and the action is named', async () => {
  const one = CASES.find((k) => k.action === 'interview-date');
  const other = { ...one, type: { ...one.type, time: '09:31' } };
  const failed = await inParallel([one], () => compare(one, other));
  assert.equal(failed.length, 1);
  assert.match(failed[0], /^interview-date: /);
  const [a, b] = [await inLook(one, 'classic'), await inLook(other, SECOND)];
  assert.ok(differences(a.files, b.files).some((d) => d.startsWith('career/data/applications.md')));
});

// Runs after the two presses above: what they showed in the new look, outside technical folds and the person's own words.
test('every question and answer of the new look uses the new names', { skip: SECOND !== 'route' }, () => {
  const OLD = /\b(Pipeline|pipeline|Inbox|inbox|Tracker|tracker|scans?|Scan|Cold pitch|[Ff]ollow(ed)?[- ]?ups?(?!\.md)|[Ff]orm helper|Evaluated|SKIP)\b/;
  const found = new Set();
  for (const [id, body] of asked) {
    const seen = body.slice(body.indexOf('<main'), body.indexOf('</main>'))
      .replace(/<(script|style|pre|textarea|code)\b[\s\S]*?<\/\1>/g, ' ')
      .replace(/<details[^>]*>\s*<summary[^>]*>(?:(?!<\/summary>)[\s\S])*?Technical[\s\S]*?<\/details>/g, ' ');
    for (const t of seen.split(/<[^>]*>/)) {
      const own = t.replace(/Made-up (active|paused) scan|Renamed scan|Zoë morning scan/g, '');
      if (OLD.test(own)) found.add(`${id}: ${t.trim().slice(0, 160)}`);
    }
  }
  assert.ok(asked.length > 60, `only ${asked.length} pages`);
  assert.deepEqual([...found], []);
});
