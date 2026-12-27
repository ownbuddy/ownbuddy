// The lines of "Check everything works". Each only looks: no file of the person is changed, no AI is started and nothing
// is sent. The scripts run here read only (doctor --json, doctor --check-data, cv-design status), and no program is
// started in a way that would stop the server. A line answers { state, code, n?, job? }; the words are on the page.
import * as nodeFs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { careerFile } from '../files.mjs';
import { runScript } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { readSettingsStrict } from '../run/claude.mjs';
import { savedChoice, AI_PARTS } from './codex-state.mjs';
import { CAREER_KEYS } from './health.mjs';
import { status, zipVersion } from '../../../scripts/update/update.mjs';
import { stale } from '../pages/settings-backups.mjs';

export const PDF_LIMIT_MS = 30_000;
export const SPACE = Object.freeze({ look: 2e9, needs: 5e8 });
export const OLD_BACKUP_DAYS = 14;
const OLD_LOOK_MS = 2 * 86400000; // Ownbuddy looks for a new version every hour while it runs

// The oldest Node Ownbuddy runs on: 22.13, and in the 23 line 23.4 (health.test.mjs compares it with the job search's own).
export const newEnough = (version) => {
  const [major, minor] = String(version).split('.').map(Number);
  return major > 23 || (major === 23 && minor >= 4) || (major === 22 && minor >= 13);
};

const good = (code = 'ok', more = {}) => ({ state: 'good', code, ...more });
const needs = (code, more = {}) => ({ state: 'needs', code, ...more });
const look = (code, more = {}) => ({ state: 'look', code, ...more });
const notset = (code) => ({ state: 'notset', code });
const skipped = (code) => ({ state: 'skipped', code });
const unchecked = (code = 'broke') => ({ state: 'unchecked', code });

// The AIs that do some of the work now: the choice for each part that is on, and Claude for Job hunt.
export function chosenAis(dataDir, modules) {
  const { parts } = savedChoice(dataDir);
  const ids = new Set(AI_PARTS.filter((p) => modules[p] !== false).map((p) => parts[p]));
  if (modules.career !== false) ids.add('claude');
  return ['claude', 'codex'].filter((id) => ids.has(id));
}

const ACCOUNT = { in: () => good('in'), out: () => needs('signed-out'), unusable: () => needs('unusable'), failed: () => look('failed'), untested: () => skipped('untested'), unknown: () => skipped('unknown') };

function aiLine(id, { registry, stateDir, claudePath }) {
  return () => {
    const provider = Object.hasOwn(registry, id) ? registry[id] : null;
    if (!provider || !provider.find({ stateDir, claudePath }).path) return needs('not-found');
    // What the AI's own last run showed: its sign in is not asked now, which could reach its maker.
    return (ACCOUNT[provider.account?.({ stateDir })] ?? ACCOUNT.unknown)();
  };
}

// The JSON a read script of the job search prints, or null. It may end with 1 and still answer.
async function script(o, key, args) {
  const r = await o.run({ jobSearchDir: jobSearchDirOf(o.rootDir), dataDir: o.dataDir, key, args });
  try {
    const v = JSON.parse(String(r.stdout).slice(Math.max(0, String(r.stdout).indexOf('{'))));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

// Every package the job search names has to be there, not only the folder they go into.
function parts(o) {
  if (!newEnough(o.node)) return needs('old-node');
  const dir = jobSearchDirOf(o.rootDir);
  let names;
  try { names = Object.keys(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies ?? {}); } catch { return unchecked(); }
  return names.every((name) => existsSync(join(dir, 'node_modules', ...name.split('/'), 'package.json'))) ? good() : needs('no-packages');
}

// The data folder and its first level may be opened and saved into. No test file: a check changes nothing.
async function files({ dataDir, fs }) {
  const may = (path, dir) => fs.access(path, fs.constants.R_OK | fs.constants.W_OK | (dir ? fs.constants.X_OK : 0));
  let entries;
  try {
    await may(dataDir, true);
    entries = await fs.readdir(dataDir, { withFileTypes: true });
  } catch (err) { return err?.code === 'ENOENT' ? notset('none') : needs('closed'); }
  // A file that goes away while it is looked at is not a fault. A link whose target is away is: that part is not there.
  const one = async (e) => {
    try { await may(join(dataDir, e.name), e.isDirectory()); } catch (err) {
      if (err?.code !== 'ENOENT') return 'closed';
      if (e.isSymbolicLink()) return 'away';
    }
    return '';
  };
  const found = await Promise.all(entries.map(one));
  return found.includes('closed') ? needs('closed') : found.includes('away') ? look('away') : good();
}

// The file can be read, and the choice of AI in it is one the app understands (else the AI tasks stop).
function settings({ stateDir, dataDir }) {
  try { readSettingsStrict(stateDir); } catch { return needs('unreadable'); }
  return savedChoice(dataDir).understood ? good() : needs('choice');
}

async function space({ dataDir, fs }) {
  let at = dataDir;
  while (!existsSync(at) && at !== dirname(at)) at = dirname(at);
  const s = await fs.statfs(at);
  const free = Math.floor(s.bavail * s.bsize);
  return free < SPACE.needs ? needs('low', { n: free }) : free < SPACE.look ? look('low', { n: free }) : good('free', { n: free });
}

// What the job search's own setup check says, asked once for a check. Its warnings name the files it cannot use.
async function onboarding(o) {
  o.asked ??= script(o, 'doctor', ['--json']);
  const r = await o.asked;
  if (!Array.isArray(r?.missing)) return null;
  const paths = (list) => (Array.isArray(list) ? list : []).map((x) => String(x?.path ?? x));
  return { missing: paths(r.missing), unpersonalized: paths(r.unpersonalized), warnings: paths(r.warnings) };
}

async function tracker(o) {
  const [r, set] = await Promise.all([script(o, 'doctor', ['--check-data', '--json']), onboarding(o)]);
  if (!r?.tracker || !set) return unchecked();
  const jobSites = set.warnings.some((w) => w.startsWith('portals.yml: '));
  if (r.tracker.exists === false) return jobSites ? needs('job-sites') : notset('none');
  // Only the application's number is kept from a row: it is what My jobs shows.
  const number = (v) => (Number.isSafeInteger(v) && v > 0 ? { n: v } : {});
  const bad = r.tracker.malformedRows;
  if (bad?.length) return needs('line', number(Number(/^\|\s*(\d{1,6})\s*\|/.exec(String(bad[0]?.text))?.[1])));
  if (r.tracker.readable === false || r.tracker.schemaError) return needs('unreadable');
  if (jobSites) return needs('job-sites');
  if (r.ok) return good();
  const dead = number(r.reportLinks?.dead?.[0]?.num);
  return look(dead.n ? 'reports' : 'reports-unsure', dead);
}

async function cv(o) {
  const text = careerFile(o.dataDir, 'cv.md');
  if (typeof text !== 'string' || !text.trim()) return notset('none');
  const set = await onboarding(o);
  if (!set || set.warnings.some((w) => w.startsWith('cv.md could not be read'))) return unchecked();
  return set.warnings.some((w) => w.startsWith('cv.md:') && w.includes('Experience section')) ? look('no-experience') : good();
}

const PROFILE = ['config/profile.yml', 'modes/_profile.md'];
async function profile(o) {
  const set = await onboarding(o);
  if (!set) return unchecked();
  if (set.warnings.some((w) => /^config\/profile\.yml\b.*(invalid YAML|could not be read)/.test(w))) return needs('unreadable');
  if ([...set.missing, ...set.unpersonalized].some((path) => PROFILE.some((f) => path.endsWith(f)))) return notset('none');
  return set.warnings.some((w) => w.startsWith('.env sets JOB_SEARCH_PROFILE')) ? look('check') : good();
}

// The program that draws PDF files, and whether a CV could be made with the design that is chosen.
async function pdf(o) {
  const r = await script(o, 'cvDesign', ['status']);
  if (!r?.browser || !Array.isArray(r.designs)) return unchecked();
  if (!r.browser.present) return look('missing');
  if (r.problem) return look('design');
  return r.designs.some((d) => d?.own && !d.usable) ? look('own-design') : good();
}

// Only a job of this copy that is on and has been seen to run counts as working. The first fault that fits is said.
const HELD = [['alerts-off', 'alerts-off'], ['no-saved-searches', 'no-searches'], ['all-paused', 'all-paused'], ['refused', 'refused']];
async function jobs(o) {
  if (o.jobs.testCopy) return skipped('test-copy');
  const states = await o.jobs.read();
  if (!states) return unchecked();
  const shown = states.filter((s) => s.shown && s.supported);
  const first = (fits) => shown.find(fits);
  const say = (state, code, s) => ({ state, code, job: s.id });
  const has = (s, code) => s.reasons.includes(code);
  let s;
  if ((s = first((x) => x.owner === 'moved'))) return say('needs', 'moved', s);
  if ((s = first((x) => has(x, 'last-run-failed')))) return say('needs', 'stopped', s);
  for (const [reason, code] of HELD) if ((s = first((x) => has(x, reason)))) return say('look', code, s);
  if ((s = first((x) => x.on === null || x.owner === 'unknown' || has(x, 'unreadable')))) return say('unchecked', 'unreadable', s);
  if ((s = first((x) => x.owner === 'other'))) return say('skipped', 'other-copy', s);
  const on = shown.filter((x) => x.on && x.owner === 'mine');
  if ((s = on.find((x) => ['never', 'unknown'].includes(x.lastRun?.state)))) return say('skipped', 'not-run', s);
  return good(on.length ? 'on' : 'off');
}

// Looks only: the state is asked without writing down a backup that did not finish. Good is said only for a backup that
// is seen in the folder now.
async function backup(o) {
  if (!existsSync(o.dataDir)) return notset('never');
  const s = await o.care.state({ settle: false });
  // A backup that did not work comes before the state of the place: it is told until one works.
  // A weekly backup that is not complete is kept as a weekly failure too: that one is not "did not work".
  const failed = s.last && !s.last.ok && !['busy', 'empty', 'stopped', 'unfinished'].includes(s.last.code) && !stale(s, s.last.code); // as Backups says it
  if (!s.unsettled && s.unfinished) return look('unfinished');
  if (!s.unsettled && (failed || (s.failed && s.failed.code !== 'incomplete'))) return look('failed');
  if (s.place.gone) return look('gone');
  if (s.place.problem === 'disk-looking') return unchecked();
  // "Connect it" only for a disk that is away; the others are told on the Backups page.
  if (s.place.problem) return look(!s.place.disk ? 'place' : s.place.problem === 'disk-readonly' ? 'disk-readonly' : s.place.problem === 'disk-away' ? 'disk' : 'disk-other');
  if (s.place.exists && !s.place.disk) { // a disk was looked at already, and is not asked twice
    try { await o.fs.access(s.place.path, o.fs.constants.W_OK | o.fs.constants.X_OK); } catch { return look('readonly'); }
  }
  if (s.unsettled) return unchecked('just-started');
  if (!s.good) return s.backups.length ? look('unrecorded') : notset('never');
  // A last backup left on a disk that is not the chosen one is not in this list, though a twin of its name may be.
  if (s.good.onDisk && !s.good.here) return look('other-place');
  const row = s.backups.find((b) => b.name === s.good.name && (!b.where || b.where === (s.good.onDisk ? 'disk' : 'computer')));
  if (!row) return look('lost');
  if (row.state === 'unread') return unchecked();
  if (row.state !== 'ok' && row.state !== 'partial') return look('damaged');
  if (!s.good.complete || row.state === 'partial') return look('incomplete');
  if (s.good.files > 0 && row.where !== 'disk') {
    const kept = await o.fs.readdir(join(row.at ?? s.place.path, row.name, 'files')).catch(() => []);
    if (!kept.length) return look('damaged');
  }
  const days = Math.max(0, Math.floor((o.now().getTime() - Date.parse(s.good.at)) / 86400000));
  return days > OLD_BACKUP_DAYS ? look('old', { n: days }) : good('age', { n: days });
}

// What the last look for a new version found. No new look: nothing is sent.
function update({ rootDir, dataDir, now }) {
  if (zipVersion(rootDir)) return skipped('zip');
  const c = status({ root: rootDir, dataDir });
  if (!c) return skipped('not-yet');
  if (c.behind > 0) return look('new');
  const why = String(c.failReason ?? (c.ok ? '' : c.reason) ?? '');
  if (why.startsWith('Could not reach GitHub')) return skipped('offline');
  const lately = now().getTime() - Date.parse(c.checkedAt) < OLD_LOOK_MS;
  return c.ok && !c.failReason && lately ? good('latest') : skipped('not-yet');
}

// modules, registry, jobs (createJobs), care (createCare), claudePath. run, fs, node, now: tests only.
export function healthLines({ rootDir, dataDir, modules, registry, jobs: own, care, claudePath, run = runScript, fs = nodeFs, node = process.versions.node, now = () => new Date() }) {
  const o = { rootDir, dataDir, stateDir: join(dataDir, 'ui-state'), registry, jobs: own, care, claudePath, run, fs: { constants: nodeFs.constants, ...fs }, node, now };
  const line = (key, fn, limit) => ({ key, run: () => fn(o), ...(limit && { limit }) });
  const all = [
    line('parts', parts), ...chosenAis(dataDir, modules).map((id) => ({ key: `ai:${id}`, run: aiLine(id, o) })),
    line('files', files), line('settings', settings), line('space', space), line('tracker', tracker), line('cv', cv), line('profile', profile),
    line('pdf', pdf, PDF_LIMIT_MS), line('jobs', jobs), line('backup', backup), line('update', update),
  ];
  const unsupported = !['darwin', 'linux'].includes(own.platform);
  return all.filter((l) => (modules.career !== false || !CAREER_KEYS.includes(l.key)) && !(l.key === 'jobs' && unsupported));
}
