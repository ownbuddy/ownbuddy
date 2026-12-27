// The lines of "Check everything works". Each only looks: no file of the person is changed, no AI is started and nothing
// is sent. The scripts run here read only (doctor --json, doctor --check-data, cv-design status), and no program is
// started in a way that would stop the server. A line answers { state, code, n?, job? }; the words are on the page.
import * as nodeFs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { careerFile } from '../files.mjs';
import { runScript } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { readSettingsStrict } from '../run/claude.mjs';
import { savedChoice, AI_PARTS } from './codex-state.mjs';
import { CAREER_KEYS } from './health.mjs';
import { status, zipVersion } from '../../../scripts/update/update.mjs';

export const PDF_LIMIT_MS = 30_000;
export const SPACE = Object.freeze({ look: 2e9, needs: 5e8 });
export const OLD_BACKUP_DAYS = 14;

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

function parts(o) {
  if (!newEnough(o.node)) return needs('old-node');
  return existsSync(join(jobSearchDirOf(o.rootDir), 'node_modules')) ? good() : needs('no-packages');
}

// The data folder and its first level may be opened and saved into. No test file: a check changes nothing.
async function files({ dataDir, fs }) {
  const may = (path, dir) => fs.access(path, fs.constants.R_OK | fs.constants.W_OK | (dir ? fs.constants.X_OK : 0));
  let entries;
  try {
    await may(dataDir, true);
    entries = await fs.readdir(dataDir, { withFileTypes: true });
  } catch (err) { return err?.code === 'ENOENT' ? notset('none') : needs('closed'); }
  try { await Promise.all(entries.filter((e) => !e.isSymbolicLink()).map((e) => may(join(dataDir, e.name), e.isDirectory()))); } catch { return needs('closed'); }
  return good();
}

function settings({ stateDir }) {
  try { readSettingsStrict(stateDir); return good(); } catch { return needs('unreadable'); }
}

async function space({ dataDir, fs }) {
  let at = dataDir;
  while (!existsSync(at) && at !== dirname(at)) at = dirname(at);
  const s = await fs.statfs(at);
  const free = Math.floor(s.bavail * s.bsize);
  return free < SPACE.needs ? needs('low', { n: free }) : free < SPACE.look ? look('low', { n: free }) : good('free', { n: free });
}

async function tracker(o) {
  const r = await script(o, 'doctor', ['--check-data', '--json']);
  if (!r?.tracker) return unchecked();
  if (r.tracker.exists === false) return notset('none');
  // Only the application's number is kept from a row: it is what My jobs shows.
  const number = (v) => (Number.isSafeInteger(v) && v > 0 ? { n: v } : {});
  const bad = r.tracker.malformedRows;
  if (bad?.length) return needs('line', number(Number(/^\|\s*(\d{1,6})\s*\|/.exec(String(bad[0]?.text))?.[1])));
  if (r.tracker.readable === false || r.tracker.schemaError) return needs('unreadable');
  if (r.ok) return good();
  const dead = number(r.reportLinks?.dead?.[0]?.num);
  return look(dead.n ? 'reports' : 'reports-unsure', dead);
}

function cv({ dataDir }) {
  const text = careerFile(dataDir, 'cv.md');
  return typeof text === 'string' && text.trim() ? good() : notset('none');
}

const PROFILE = ['config/profile.yml', 'modes/_profile.md'];
async function profile(o) {
  const r = await script(o, 'doctor', ['--json']);
  if (!Array.isArray(r?.missing)) return unchecked();
  const open = [...r.missing, ...(Array.isArray(r.unpersonalized) ? r.unpersonalized : [])].map((x) => String(x?.path ?? x));
  return open.some((path) => PROFILE.some((f) => path.endsWith(f))) ? notset('none') : good();
}

async function pdf(o) {
  const r = await script(o, 'cvDesign', ['status']);
  if (!r?.browser) return unchecked();
  return r.browser.present ? good() : look('missing');
}

async function jobs(o) {
  if (o.jobs.testCopy) return skipped('test-copy');
  const states = await o.jobs.read();
  if (!states) return unchecked();
  const shown = states.filter((s) => s.shown && s.supported);
  const moved = shown.find((s) => s.owner === 'moved');
  if (moved) return needs('moved', { job: moved.id });
  const failed = shown.find((s) => s.reasons.includes('last-run-failed'));
  if (failed) return needs('stopped', { job: failed.id });
  if (shown.some((s) => s.on === null)) return unchecked('unreadable');
  return good(shown.some((s) => s.on) ? 'on' : 'off');
}

// Looks only: the state is asked without writing down a backup that did not finish.
async function backup(o) {
  const s = await o.care.state({ settle: false });
  if (s.place.gone) return look('gone');
  if (s.place.problem) return look('place');
  const at = Date.parse(s.good?.at ?? '');
  const days = Number.isNaN(at) ? null : Math.max(0, Math.floor((o.now().getTime() - at) / 86400000));
  if (s.unfinished || s.last?.code === 'unfinished') return look('unfinished');
  if (s.failed || (s.last && !s.last.ok && !['busy', 'empty', 'stopped'].includes(s.last.code))) return look('failed');
  if (days === null) return notset('never');
  if (!s.good.complete) return look('incomplete');
  return days > OLD_BACKUP_DAYS ? look('old', { n: days }) : good('age', { n: days });
}

// What the last look for a new version found. No new look: nothing is sent.
function update({ rootDir, dataDir }) {
  if (zipVersion(rootDir)) return skipped('zip');
  const c = status({ root: rootDir, dataDir });
  if (!c) return skipped('not-yet');
  if (c.behind > 0) return look('new');
  const why = String(c.failReason ?? (c.ok ? '' : c.reason) ?? '');
  if (why.startsWith('Could not reach GitHub')) return skipped('offline');
  return c.ok && !c.failReason ? good('latest') : skipped('not-yet');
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
