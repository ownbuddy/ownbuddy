// Check everything works: the runner and the table of lines. Made-up data in temp folders; the computer, the scripts, the
// jobs and the AIs are stand-ins, so nothing is started and nothing leaves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createHealth, runHealth, KEYS } from '../src/data/health.mjs';
import { healthLines, newEnough } from '../src/data/health-lines.mjs';
import { chosenAis } from '../src/data/codex-state.mjs';
import { createCare } from '../src/care-wiring.mjs';
import { copyIdOf, recordBackup, writeCare } from '../../scripts/care/care-state.mjs';
import { backup } from '../../scripts/care/backup.mjs';
import { provider as claude } from '../src/run/providers/claude.mjs';
import { createCodex } from '../src/run/providers/codex.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { nodeFloor } from '../../job-search/lib/node-floor.mjs';

const NOW = new Date('2026-12-27T10:00:00.000Z');
const now = () => NOW;
const never = () => new Promise(() => {});
const good = () => ({ state: 'good', code: 'ok' });
const states = (result) => Object.fromEntries(result.lines.map((l) => [l.key, `${l.state} ${l.code}`]));

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ob-health-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(dir, rel, text = 'made up') {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

// A computer where all is well; each test changes one thing.
function world(t, { files = {}, scripts = {}, jobs = [], account = 'in', found = true, care = {}, ...over } = {}) {
  const base = temp(t);
  const rootDir = join(base, 'root');
  const dataDir = join(base, 'data');
  mkdirSync(join(rootDir, 'job-search', 'node_modules'), { recursive: true });
  mkdirSync(dataDir);
  put(rootDir, 'job-search/package.json', JSON.stringify({ dependencies: { playwright: '1', '@made/up': '1' } }));
  for (const name of ['playwright', '@made/up']) put(rootDir, `job-search/node_modules/${name}/package.json`, '{}');
  for (const [rel, text] of Object.entries({ 'career/cv.md': '# made up', ...files })) if (text !== null) put(dataDir, rel, text);
  const answers = {
    'doctor --check-data': { ok: true, tracker: { exists: true, readable: true, malformedRows: [] } },
    'doctor --json': { missing: [], unpersonalized: [], warnings: [] },
    'cvDesign status': { ok: true, browser: { present: true }, designs: [], problem: null },
    ...scripts,
  };
  const asked = [];
  const run = async ({ key, args }) => {
    const name = `${key} ${args[0]}`;
    asked.push(name);
    return { ok: true, stdout: typeof answers[name] === 'string' ? answers[name] : JSON.stringify(answers[name]) };
  };
  const ai = { find: () => ({ path: found ? '/made-up/claude' : null }), account: () => account };
  const state = { place: { path: base, exists: true, gone: false, problem: null }, good: { name: 'made-up', at: NOW.toISOString(), complete: true, files: 0 }, backups: [{ name: 'made-up', state: 'ok' }], last: null, failed: null, unfinished: false, unsettled: false, ...care };
  const opts = {
    rootDir, dataDir, modules: ALL_ON, registry: { claude: ai }, run, now,
    jobs: { platform: 'darwin', testCopy: false, read: async () => jobs }, care: { state: async () => state },
    fs: { ...nodeFs, statfs: async () => ({ bavail: 100, bsize: 1e9 }) }, ...over,
  };
  return { dataDir, rootDir, asked, opts, check: async () => states(await runHealth({ lines: healthLines(opts), now })) };
}

test('all well: every line is good, and only read scripts are asked', async (t) => {
  const w = world(t);
  const got = await w.check();
  assert.deepEqual(Object.keys(got).sort(), KEYS.filter((k) => !['ai:codex', 'ai:copilot', 'ai:ollama'].includes(k)).sort());
  delete got.update; // no look for a new version yet
  assert.deepEqual([...new Set(Object.values(got).map((v) => v.split(' ')[0]))], ['good']);
  assert.deepEqual(w.asked.sort(), ['cvDesign status', 'doctor --check-data', 'doctor --json']);
});

test('a new person: nothing they never turned on needs them', async (t) => {
  const w = world(t, {
    files: { 'career/cv.md': null }, account: 'unknown', care: { good: null, backups: [] },
    scripts: { 'doctor --check-data': { ok: false, tracker: { exists: false } }, 'doctor --json': { missing: ['cv.md', 'config/profile.yml', 'modes/_profile.md'] }, 'cvDesign status': { browser: { present: false }, designs: [] } },
  });
  const got = await w.check();
  assert.deepEqual([got.cv, got.profile, got.tracker, got.backup, got.jobs, got['ai:claude'], got.pdf], ['notset none', 'notset none', 'notset none', 'notset never', 'good off', 'skipped unknown', 'look missing']);
  assert.equal(Object.values(got).some((v) => v.startsWith('needs')), false);
  rmSync(w.dataDir, { recursive: true });
  assert.equal((await w.check()).files, 'notset none');
  assert.equal(existsSync(w.dataDir), false);
});

test('each thing that can be wrong, one line each', async (t) => {
  const at = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();
  const job = (over) => ({ id: 'scheduled-scan', shown: true, supported: true, on: true, owner: 'mine', reasons: [], lastRun: { state: 'ok' }, ...over });
  for (const [change, key, want] of [
    [{ node: '20.1.0' }, 'parts', 'needs old-node'],
    [{ account: 'out' }, 'ai:claude', 'needs signed-out'],
    [{ account: 'failed' }, 'ai:claude', 'look failed'],
    [{ found: false }, 'ai:claude', 'needs not-found'],
    [{ files: { 'ui-state/settings.json': '{broken' } }, 'settings', 'needs unreadable'],
    [{ scripts: { 'doctor --check-data': { ok: false, tracker: { exists: true, malformedRows: [{ line: 3, text: '| 2 | MARKER |' }] } } } }, 'tracker', 'needs line'],
    [{ scripts: { 'doctor --check-data': { ok: false, tracker: { exists: true, schemaError: 'x' } } } }, 'tracker', 'needs unreadable'],
    [{ scripts: { 'doctor --check-data': { ok: false, tracker: { exists: true }, reportLinks: { dead: [{ num: 4 }] } } } }, 'tracker', 'look reports'],
    [{ scripts: { 'doctor --check-data': { ok: false, tracker: { exists: true }, reportLinks: { dead: [], ambiguous: [{}] } } } }, 'tracker', 'look reports-unsure'],
    [{ care: { unfinished: true, last: { ok: false, code: 'unfinished' } } }, 'backup', 'look unfinished'],
    [{ scripts: { 'doctor --check-data': 'Error: MARKER' } }, 'tracker', 'unchecked broke'],
    [{ scripts: { 'doctor --json': { missing: [], unpersonalized: [{ path: 'config/profile.yml' }] } } }, 'profile', 'notset none'],
    [{ jobs: [job({ owner: 'moved' })] }, 'jobs', 'needs moved'],
    [{ jobs: [job({ reasons: ['last-run-failed'] })] }, 'jobs', 'needs stopped'],
    [{ jobs: [job({ on: null })] }, 'jobs', 'unchecked unreadable'],
    [{ jobs: [job()] }, 'jobs', 'good on'],
    [{ jobs: null }, 'jobs', 'unchecked broke'],
    [{ care: { good: { name: 'made-up', at: at(15), complete: true } } }, 'backup', 'look old'],
    [{ care: { good: { name: 'made-up', at: at(14), complete: true } } }, 'backup', 'good age'],
    [{ care: { good: { name: 'made-up', at: at(1), complete: false }, failed: { code: 'incomplete' }, last: { ok: true } } }, 'backup', 'look incomplete'],
    [{ care: { last: { ok: false, code: 'full' } } }, 'backup', 'look failed'],
    [{ care: { last: { ok: false, code: 'stopped' } } }, 'backup', 'good age'],
    [{ care: { unfinished: true } }, 'backup', 'look unfinished'],
    [{ care: { place: { gone: true, problem: null } } }, 'backup', 'look gone'],
    [{ care: { place: { gone: false, problem: 'link' } } }, 'backup', 'look place'],
    [{ care: { backups: [] } }, 'backup', 'look lost'],
    [{ care: { backups: [{ name: 'other', state: 'ok' }] } }, 'backup', 'look lost'],
    [{ care: { backups: [{ name: 'made-up', state: 'damaged' }] } }, 'backup', 'look damaged'],
    [{ care: { good: null } }, 'backup', 'look unrecorded'],
    [{ care: { unsettled: true } }, 'backup', 'unchecked just-started'],
  ]) assert.equal((await world(t, change).check())[key], want, `${key}: ${JSON.stringify(change)}`);
  for (const [bytes, want] of [[4e8, 'needs low'], [1.9e9, 'look low'], [2e9, 'good free']]) {
    const w = world(t, { fs: { ...nodeFs, statfs: async () => ({ bavail: bytes, bsize: 1 }) } });
    assert.equal((await w.check()).space, want);
  }
  const closed = world(t, { files: { 'notes/a.md': 'x' }, fs: { ...nodeFs, statfs: async () => ({ bavail: 1e10, bsize: 1 }), access: async (path) => { if (path.endsWith('notes')) throw new Error('MARKER'); } } });
  assert.equal((await closed.check()).files, 'needs closed');
  const bare = world(t);
  rmSync(join(bare.rootDir, 'job-search', 'node_modules'), { recursive: true });
  assert.equal((await bare.check()).parts, 'needs no-packages');
  const copy = world(t);
  copy.opts.jobs.testCopy = true;
  assert.equal((await copy.check()).jobs, 'skipped test-copy');
});

test('a new version: only what the last look found, never a new look', async (t) => {
  for (const [saved, want] of [
    [null, 'skipped not-yet'],
    [{ ok: true, behind: 0, checkedAt: NOW.toISOString() }, 'good latest'],
    [{ ok: true, behind: 0, checkedAt: '2026-12-01T00:00:00Z' }, 'skipped not-yet'],
    [{ ok: true, behind: 0 }, 'skipped not-yet'],
    [{ ok: true, behind: 2 }, 'look new'],
    [{ ok: false, behind: 0, reason: 'Could not reach GitHub. Check your internet connection, then press Check now.' }, 'skipped offline'],
  ]) {
    const w = world(t, { files: saved ? { 'ui-state/update-check.json': JSON.stringify(saved) } : {} });
    assert.equal((await w.check()).update, want);
  }
});

test('turned-off parts are left out; the AI line is for the AIs in use, asked through the registry', async (t) => {
  const off = world(t, { modules: { ...ALL_ON, career: false } });
  const got = await off.check();
  assert.deepEqual(['tracker', 'cv', 'profile', 'pdf'].filter((k) => k in got), []);
  assert.deepEqual(off.asked, []);
  const data = temp(t);
  assert.deepEqual(chosenAis(data, ALL_ON), ['claude']);
  put(data, 'ui-state/settings.json', JSON.stringify({ ai: { default: 'codex' } }));
  assert.deepEqual(chosenAis(data, ALL_ON), ['claude', 'codex']);
  assert.deepEqual(chosenAis(data, { ...ALL_ON, career: false }), ['codex']);
  const codex = world(t, { files: { 'ui-state/settings.json': JSON.stringify({ ai: { default: 'codex' } }) }, modules: { ...ALL_ON, career: false } });
  assert.equal((await codex.check())['ai:codex'], 'needs not-found'); // chosen, and not in the registry of this computer
  const line = async (ollama) => (await world(t, { files: { 'ui-state/settings.json': JSON.stringify({ ai: { default: 'ollama', ollamaModel: 'made-up:7b' }, ollama }) } }).check())['ai:ollama'];
  assert.equal(await line({ model: 'made-up:7b', test: { model: 'made-up:7b', state: 'passed' } }), 'good in');
  assert.equal(await line({ model: 'made-up:7b', test: { model: 'made-up:7b', state: 'failed' } }), 'look failed');
  assert.equal(await line({}), 'needs no-model');
});

test('how an AI stood at its last run, from files only', async (t) => {
  const dir = temp(t);
  const settings = (v) => put(dir, 'settings.json', JSON.stringify(v));
  assert.equal(claude.account({ stateDir: dir }), 'unknown');
  for (const [state, want] of [['ok', 'in'], ['signed-out', 'out'], ['failed', 'failed']]) {
    settings({ gettingReady: { claude: { state } } });
    assert.equal(claude.account({ stateDir: dir }), want);
  }
  const asked = [];
  const home = temp(t);
  const codex = createCodex({ block: () => ({}), env: { HOME: home }, ask: (...a) => asked.push(a), sign: () => asked.push('sign') });
  settings({});
  assert.equal(codex.account({ stateDir: dir }), 'out');
  settings({ codexCheck: { state: 'old' } });
  assert.equal(codex.account({ stateDir: dir }), 'unusable');
  assert.deepEqual(asked, []);
});

test('one line that breaks or hangs says so and holds up no other; nothing but keys, states and numbers gets out', async () => {
  const limits = [];
  const lines = [
    { key: 'parts', run: never },
    { key: 'files', run: () => { throw new Error('/Users/MARKER/secret'); } },
    { key: 'pdf', limit: 30000, run: good },
    { key: 'space', run: async () => ({ state: 'needs', code: '/MARKER path', n: 5, name: 'MARKER', job: 'MARKER' }) },
  ];
  const wait = (ms) => { limits.push(ms); return limits.length === 1 ? Promise.resolve() : never(); };
  const result = await runHealth({ lines, wait, now });
  assert.deepEqual(result.lines, [{ key: 'space', state: 'needs', code: '', n: 5 }, { key: 'parts', state: 'unchecked', code: 'late' }, { key: 'files', state: 'unchecked', code: 'broke' }, { key: 'pdf', state: 'good', code: 'ok' }]);
  assert.deepEqual(limits, [15000, 15000, 30000, 15000]);
  assert.equal(result.at, NOW.toISOString());
});

test('a second start joins the check that runs; the result is kept with its time and read again', async (t) => {
  const dataDir = temp(t);
  let made = 0;
  let finish;
  const lines = () => { made++; return [{ key: 'files', run: () => new Promise((done) => { finish = done; }) }]; };
  const health = createHealth({ dataDir, lines, now });
  assert.equal(health.last(), null);
  const first = health.check();
  assert.equal(health.check(), first);
  assert.equal(health.running(), true);
  while (!finish) await new Promise((r) => setImmediate(r));
  finish(good());
  await first;
  assert.deepEqual([made, health.running()], [1, false]);
  assert.deepEqual(createHealth({ dataDir, lines }).last(), { at: NOW.toISOString(), lines: [{ key: 'files', state: 'good', code: 'ok' }] });
  assert.deepEqual(readdirSync(join(dataDir, 'ui-state')), ['health.json']);
  for (const damaged of ['{', 'null', '{"at":"never","lines":[]}', '{"at":"2026-01-01T00:00:00Z","lines":7}']) {
    put(dataDir, 'ui-state/health.json', damaged);
    assert.equal(createHealth({ dataDir, lines }).last(), null, damaged);
  }
  const gone = createHealth({ dataDir: join(dataDir, 'none'), lines: () => [{ key: 'files', run: good }], now });
  await gone.check();
  assert.equal(gone.last().lines.length, 1);
  assert.equal(existsSync(join(dataDir, 'none')), false);
});

test('a backup that did not finish is said without writing it down', async (t) => {
  const w = world(t);
  writeCare(w.dataDir, { started: { run: 'made-up', by: 'weekly', at: '2026-01-01T00:00:00.000Z' } });
  const file = join(w.dataDir, 'ui-state', 'care.json');
  const before = readFileSync(file, 'utf8');
  const care = createCare({ rootDir: w.rootDir, dataDir: w.dataDir, getRuns: () => null, now });
  const before_ = process.env.OWNBUDDY_BACKUP_DIR;
  process.env.OWNBUDDY_BACKUP_DIR = join(temp(t), 'place');
  t.after(() => { if (before_ === undefined) delete process.env.OWNBUDDY_BACKUP_DIR; else process.env.OWNBUDDY_BACKUP_DIR = before_; });
  w.opts.care = care;
  assert.equal((await w.check()).backup, 'look unfinished');
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('the oldest Node is the one the job search asks for', () => {
  for (const v of ['18.20.0', '22.12.9', '22.13.0', '23.3.0', '23.4.0', '24.0.0', '26.1.0']) assert.equal(newEnough(v), nodeFloor(v).pass, v);
});

test('of a broken or dead row only the application number is kept', async (t) => {
  const rows = { malformedRows: [{ line: 3, text: '| 2 | 2026-12-02 | MARKER |' }] };
  for (const [answer, n] of [[{ ok: false, tracker: { exists: true, ...rows } }, 2], [{ ok: false, tracker: { exists: true }, reportLinks: { dead: [{ num: 7, company: 'MARKER' }] } }, 7]]) {
    const w = world(t, { scripts: { 'doctor --check-data': answer } });
    const result = await runHealth({ lines: healthLines(w.opts), now });
    assert.equal(result.lines.find((l) => l.key === 'tracker').n, n);
    assert.doesNotMatch(JSON.stringify(result), /MARKER/);
  }
});

test('a package the job search names that is not there: not all there', async (t) => {
  const w = world(t);
  rmSync(join(w.rootDir, 'job-search', 'node_modules', '@made'), { recursive: true });
  assert.equal((await w.check()).parts, 'needs no-packages');
});

test('what the setup check says only in its warnings is not Ready or Good', async (t) => {
  for (const [warning, key, want] of [
    ['config/profile.yml: invalid YAML at line 3, column 1', 'profile', 'needs unreadable'],
    ['config/profile.yml: YAML file could not be read', 'profile', 'needs unreadable'],
    ['.env sets JOB_SEARCH_PROFILE=made-up, but only some readers load it', 'profile', 'look check'],
    ['portals.yml: invalid YAML at line 2', 'tracker', 'needs job-sites'],
    ['cv.md: no recognizable Experience section\n→ fix', 'cv', 'look no-experience'],
    ['cv.md could not be read (made up)', 'cv', 'unchecked broke'],
  ]) assert.equal((await world(t, { scripts: { 'doctor --json': { missing: [], unpersonalized: [], warnings: [warning] } } }).check())[key], want, warning);
  const none = world(t, { scripts: { 'doctor --json': 'broken' } });
  const got = await none.check();
  assert.deepEqual([got.cv, got.profile, got.tracker], ['unchecked broke', 'unchecked broke', 'unchecked broke']);
  assert.equal(none.asked.filter((n) => n === 'doctor --json').length, 1);
});

test('a chosen or own design that cannot be used, and a choice of AI that is not understood', async (t) => {
  for (const [answer, want] of [
    [{ browser: { present: true }, designs: [], problem: { code: 'unknown-name' } }, 'look design'],
    [{ browser: { present: true }, designs: [{ own: true, usable: false }], problem: null }, 'look own-design'],
  ]) assert.equal((await world(t, { scripts: { 'cvDesign status': answer } }).check()).pdf, want);
  assert.equal((await world(t, { files: { 'ui-state/settings.json': '{"ai":{"default":"made-up"}}' } }).check()).settings, 'needs choice');
});

test('a job that is on but cannot work, or was not seen to, is not said to work', async (t) => {
  const job = (over) => ({ id: 'interview-reminder', shown: true, supported: true, on: true, owner: 'mine', reasons: [], lastRun: { state: 'ok' }, ...over });
  for (const [over, want] of [
    [{ reasons: ['alerts-off'] }, 'look alerts-off'],
    [{ reasons: ['no-saved-searches'] }, 'look no-searches'],
    [{ reasons: ['all-paused'] }, 'look all-paused'],
    [{ on: false, reasons: ['refused'] }, 'look refused'],
    [{ owner: 'unknown', reasons: ['unreadable'] }, 'unchecked unreadable'],
    [{ owner: 'other', reasons: ['other-copy'] }, 'skipped other-copy'],
    [{ lastRun: { state: 'never' } }, 'skipped not-run'],
    [{ lastRun: { state: 'unknown' } }, 'skipped not-run'],
    [{ lastRun: { state: 'running' } }, 'good on'],
  ]) assert.equal((await world(t, { jobs: [job(over)] }).check()).jobs, want, JSON.stringify(over));
});

test('a file that goes away while it is looked at is no fault; a link to a place that is away is said', async (t) => {
  const gone = (name) => ({ ...nodeFs, statfs: async () => ({ bavail: 1e10, bsize: 1 }), access: async (path) => { if (path.endsWith(name)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); } });
  assert.equal((await world(t, { files: { 'notes.tmp': 'x' }, fs: gone('notes.tmp') }).check()).files, 'good ok');
  const w = world(t);
  symlinkSync(join(w.dataDir, 'nowhere'), join(w.dataDir, 'linked'));
  assert.equal((await w.check()).files, 'look away');
});

test('no data folder: no backup yet, not a fault of the backup place', async (t) => {
  const w = world(t, { care: { place: { gone: false, problem: 'data' } } });
  rmSync(w.dataDir, { recursive: true });
  assert.equal((await w.check()).backup, 'notset never');
});

// A real backup in a temp folder, as the app makes one.
async function backedUp(t) {
  const w = world(t, { files: { 'notes/a.md': 'made up' } });
  const place = join(temp(t), 'place');
  const was = process.env.OWNBUDDY_BACKUP_DIR;
  process.env.OWNBUDDY_BACKUP_DIR = place;
  t.after(() => { if (was === undefined) delete process.env.OWNBUDDY_BACKUP_DIR; else process.env.OWNBUDDY_BACKUP_DIR = was; });
  const result = await backup({ dataDir: w.dataDir, place, copyId: copyIdOf(w.dataDir), rootDir: w.rootDir });
  recordBackup(w.dataDir, { by: 'hand', result, place, now: NOW });
  w.opts.care = createCare({ rootDir: w.rootDir, dataDir: w.dataDir, getRuns: () => null, now });
  return { ...w, place, folder: join(place, result.name) };
}

test('Good for a backup only while it is seen in the folder', async (t) => {
  const w = await backedUp(t);
  assert.equal((await w.check()).backup, 'good age');
  chmodSync(w.place, 0o500);
  assert.equal((await w.check()).backup, 'look readonly');
  chmodSync(w.place, 0o000);
  assert.equal((await w.check()).backup, 'look place');
  chmodSync(w.place, 0o700);
  rmSync(join(w.folder, 'files'), { recursive: true });
  assert.equal((await w.check()).backup, 'look damaged');
  rmSync(w.folder, { recursive: true });
  assert.equal((await w.check()).backup, 'look lost');
});

test('a backup by hand that did not finish is said by the Backups page and the check until another backup is made', async (t) => {
  const w = await backedUp(t);
  recordBackup(w.dataDir, { by: 'hand', result: { ok: false, code: 'unfinished' }, now: NOW });
  await w.opts.care.state();
  assert.equal((await w.opts.care.state()).last.code, 'unfinished', 'the page goes on saying it, as the check does');
  assert.equal((await w.check()).backup, 'look unfinished');
});

test('while tests run, the real backup folder is never looked into when the test names none', async (t) => {
  // A home outside the temp folder, made up: with a temp home (the GitHub-like run) the place under it would be fine.
  const was = { OWNBUDDY_BACKUP_DIR: process.env.OWNBUDDY_BACKUP_DIR, HOME: process.env.HOME };
  delete process.env.OWNBUDDY_BACKUP_DIR;
  process.env.HOME = '/made-up-home';
  t.after(() => { for (const [name, value] of Object.entries(was)) if (value !== undefined) process.env[name] = value; });
  const w = world(t);
  const state = await createCare({ rootDir: w.rootDir, dataDir: w.dataDir, getRuns: () => null }).state({ settle: false });
  assert.deepEqual([state.place.path, state.backups], [null, []]);
});
