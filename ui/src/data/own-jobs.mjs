// The three jobs that run by themselves, as plain states the page can draw. Pure: no files, no processes, no words.
// The caller reads everything and passes it in. File and crontab text is data from outside: bounded, never a throw,
// and anything odd becomes "unknown", which means no switch.
//
// jobStates(facts) -> [state, state, state], in the order of JOB_IDS. facts:
//   platform: process.platform; env: { OWNBUDDY_JOBS }; now: ms; zone: time zone name (this computer's when left out)
//   copy: { moduleDir, dataDir, defaultDataDir }   real paths of this copy
//   exists(path): boolean; real?(path): string     asked about paths found in a job file
//   print: { [label]: result }, disabled: result, crontab: result   result = { code, stdout, stderr, failed? }
//   plists: { [label]: null (no file) | { text: string, or null when it could not be read } }
//   marks: { [id]: null | { pid, start, end, code, alive } }; files: { [id]: ms } time of the log, tick or state file
//   scans: null | { jobs: [{ status, nextRunAt, startAt }], runs: [{ state, at, reason }] }; careerOn, alertsOn
//
// state: { id, shown, supported, on: true|false|null, owner: 'none'|'mine'|'moved'|'other'|'unknown', oldName,
//   lastRun: { state: 'never'|'running'|'ok'|'failed'|'unknown', at: ms|null, code: number|null, reason: a code of reasonOf, or '' },
//   next: ms|null, reasons: [code], controls: { turnOn, turnOff, fix } }
// reasons: test-copy, mac-only, unsupported, unreadable, other-copy, moved, old-name, refused, alerts-off,
//   job-hunt-off, no-saved-searches, all-paused, never-ran, last-run-failed
import { posix } from 'node:path';
import { addDays } from '../dates.mjs';
import { machineZone, momentOf } from './calendar-time.mjs';

export const JOB_IDS = Object.freeze(['interview-reminder', 'scheduled-scan', 'workable-watch']);
export const labelsOf = (id) => [`io.ownbuddy.${id}`, `io.life-ops.${id}`];
export const CRON_MARKERS = Object.freeze(['# ownbuddy recurring scan', '# life-ops recurring scan']);

const PROGRAMS = { 'interview-reminder': 'local-jobs/interview-reminder.mjs', 'scheduled-scan': 'scheduled-scans-runner.mjs', 'workable-watch': 'local-jobs/workable-watch.sh' };
const MAX_PLIST = 64 * 1024;
const MAX_CRONTAB = 256 * 1024;
const MAX_LINE = 8 * 1024;
const NOT_LOADED = 113; // launchctl print: no such service
const RUNNING_FOR = 2 * 3600000;
const WORKABLE_EVERY = 2 * 3600000;
const QUARTER = 15 * 60000;

const XML = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => XML[name]);
const toMs = (v) => { const ms = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(ms) ? ms : null; };

// The text between open and close, from a position on: { text, end }, or null.
function between(text, open, close, from = 0) {
  const a = text.indexOf(open, from);
  const b = a < 0 ? -1 : text.indexOf(close, a + open.length);
  return b < 0 ? null : { text: text.slice(a + open.length, b), start: a, end: b + close.length };
}

// The value of <key>name</key> <string>value</string>, or null.
function keyString(text, name) {
  const key = `<key>${name}</key>`;
  const at = text.indexOf(key);
  if (at < 0) return null;
  const found = between(text, '<string>', '</string>', at + key.length);
  return found && text.slice(at + key.length, found.start).trim() === '' ? unescapeXml(found.text) : null;
}

// The shell command of the saved searches: where it runs, and which data folder it uses.
function readCommand(command) {
  const root = /(?:^|\s)cd '([^']*)'/.exec(command)?.[1];
  if (!root || !command.includes(`'${PROGRAMS['scheduled-scan']}'`)) return null;
  const env = {};
  for (const m of command.matchAll(/ (JOB_SEARCH_ROOT|JOB_SEARCH_DATA_DIR)='([^']*)'/g)) env[m[1]] = m[2];
  // Without a data folder in the command, the tick file beside the saved searches tells it.
  const tick = /touch '([^']*)'/.exec(command)?.[1] ?? '';
  const tail = '/data/scheduled-jobs.json.tick';
  const named = env.JOB_SEARCH_ROOT || env.JOB_SEARCH_DATA_DIR;
  const data = named ? posix.resolve(root, named) : tick.endsWith(tail) ? tick.slice(0, -tail.length) : null;
  return { program: posix.join(root, PROGRAMS['scheduled-scan']), data };
}

// { program, data } from the text of a job file, or null when it is not one we understand.
export function readPlist(id, text) {
  if (typeof text !== 'string' || text.length > MAX_PLIST || !text.includes('<plist') || !text.includes('</plist>')) return null;
  const at = text.indexOf('<key>ProgramArguments</key>');
  const list = at < 0 ? null : between(text, '<array>', '</array>', at);
  if (!list) return null;
  const args = list.text.split('</string>').slice(0, -1).map((part) => {
    const a = part.indexOf('<string>');
    return a < 0 ? '' : unescapeXml(part.slice(a + 8));
  });
  if (id === 'scheduled-scan') {
    const c = args.indexOf('-c');
    return c < 0 ? null : readCommand(args[c + 1] ?? '');
  }
  const program = args.find((a) => a.startsWith('/') && a.endsWith(`/${PROGRAMS[id]}`));
  return program ? { program, data: keyString(text, 'JOB_SEARCH_DATA_DIR') } : null;
}

// Our lines of a crontab: [{ old, job: { program, data } | null }], or null when the text is too long to read.
export function readCrontab(text) {
  if (typeof text !== 'string' || text.length > MAX_CRONTAB) return null;
  const found = [];
  for (const line of text.split('\n')) {
    const marker = CRON_MARKERS.find((m) => line.includes(m));
    if (!marker || line.trimStart().startsWith('#')) continue;
    // cron reads \% as a plain %.
    const job = line.length > MAX_LINE ? null : readCommand(line.replaceAll('\\%', '%'));
    found.push({ old: marker === CRON_MARKERS[1], job });
  }
  return found;
}

// Whose job is this: mine, moved (my folder was moved), or another copy's.
function ownerOf(id, job, { copy, exists, real = (p) => p }) {
  if (!job) return 'unknown';
  const norm = (p) => posix.resolve(real(p));
  const data = job.data === null ? null : norm(job.data);
  const myData = data === norm(posix.join(copy.dataDir, 'career'));
  const usual = norm(copy.dataDir) === norm(copy.defaultDataDir);
  const gone = data === null || !exists(job.data);
  if (norm(job.program) === norm(posix.join(copy.moduleDir, PROGRAMS[id]))) return myData || (data === null && usual) ? 'mine' : 'other';
  if (!exists(job.program)) return myData || (gone && usual) ? 'moved' : 'other';
  return 'other';
}

const worst = (owners) => ['other', 'unknown', 'moved', 'mine'].find((o) => owners.includes(o)) ?? 'none';

// Mac: on from the exit status of "launchctl print" only; whose from the files.
function readMac(id, facts) {
  let on = false;
  let oldName = false;
  let exit = null;
  const owners = [];
  labelsOf(id).forEach((label, i) => {
    const r = facts.print?.[label];
    const file = facts.plists?.[label];
    if (r && !r.failed && r.code === 0) {
      on = on === null ? null : true;
      const code = /last exit code = (\d{1,5})/.exec(String(r.stdout ?? '').slice(0, MAX_PLIST))?.[1];
      if (code !== undefined && exit === null) exit = Number(code);
    } else if (!r || r.failed || r.code !== NOT_LOADED) on = null;
    if (i === 1 && (file || r?.code === 0)) oldName = true;
    if (file) owners.push(ownerOf(id, readPlist(id, file.text), facts));
  });
  const owner = worst(owners);
  const off = String(facts.disabled?.stdout ?? '').slice(0, MAX_CRONTAB);
  const refused = on === false && labelsOf(id).slice(0, 1).some((l) => off.includes(`"${l}" => disabled`) || off.includes(`"${l}" => true`));
  return { on, owner: on && owner === 'none' ? 'unknown' : owner, oldName, exit, refused };
}

function readLinux(facts) {
  const r = facts.crontab;
  const empty = r && !r.failed && r.code !== 0 && String(r.stderr ?? '').includes('no crontab');
  const lines = empty ? [] : r && !r.failed && r.code === 0 ? readCrontab(r.stdout) : null;
  if (!lines) return { on: null, owner: 'unknown', oldName: false, exit: null };
  return { on: lines.length > 0, owner: worst(lines.map((l) => ownerOf('scheduled-scan', l.job, facts))), oldName: lines.some((l) => l.old), exit: null };
}

// Why a saved search failed, as a code. The runner's text can hold paths and addresses, so it never leaves this list.
const FAILURES = [
  ['timeout', /^Scanner timed out/], ['stopped', /^Scanner stopped by /], ['no-words', /require title keywords/],
  ['network', /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|ETIMEDOUT/], ['disk-full', /ENOSPC/], ['not-allowed', /EACCES|EPERM/],
  ['no-settings', /ENOENT.*portals\.yml/], ['bad-settings', /portals\.yml must contain|YAMLException/],
];
export const reasonOf = (message) => (typeof message === 'string' ? FAILURES.find(([, words]) => words.test(message.slice(0, 300)))?.[0] ?? '' : '');

// How long a good run stands for: the shortest time between two runs of the job.
const BETWEEN_RUNS = { 'interview-reminder': 9 * 3600000, 'scheduled-scan': QUARTER, 'workable-watch': WORKABLE_EVERY };

function lastRunOf(id, facts, exit) {
  const run = (state, at = null, code = null, reason = '') => ({ state, at, code, reason });
  const mark = facts.marks?.[id];
  const start = toMs(mark?.start);
  let out;
  if (start !== null) {
    const code = Number.isInteger(mark.code) ? mark.code : null;
    const end = toMs(mark.end);
    // launchd says its last run failed although the mark is good. The mark wins only when it can be a newer run: it is
    // young, and nothing was written to the job's files since it ended (a run by hand). Else a later run failed.
    const written = toMs(facts.files?.[id]);
    const later = end !== null && code === 0 && Boolean(exit) && (facts.now - start >= BETWEEN_RUNS[id] || (written !== null && written > end));
    if (later) out = run('failed', Math.max(start, written ?? 0), exit);
    else if (end !== null) out = run(code === 0 ? 'ok' : 'failed', start, code);
    else if (mark.alive && facts.now - start < RUNNING_FOR) out = run('running', start);
    else out = run('failed', start);
  } else {
    const at = toMs(facts.files?.[id]);
    if (exit !== null) out = run(exit === 0 ? 'ok' : 'failed', at, exit);
    else out = run(at === null ? 'never' : 'unknown', at);
  }
  // The check of every 15 minutes ends well when nothing is due, so a failed search is read from the saved runs. A check
  // that failed itself takes the date and reason of a search saved as failed since it started.
  if (id === 'scheduled-scan' && out.state !== 'running') {
    let newest = null;
    for (const r of facts.scans?.runs ?? []) if (toMs(r?.at) !== null && (!newest || toMs(r.at) > toMs(newest.at))) newest = r;
    const fits = out.state === 'ok' || out.state === 'unknown' || (out.state === 'failed' && toMs(newest?.at) >= (start ?? 0));
    if (newest?.state === 'failed' && fits) out = run('failed', toMs(newest.at), out.state === 'failed' ? out.code : null, newest.reason ?? '');
  }
  return out;
}

const activeScans = (facts) => (facts.scans?.jobs ?? []).filter((j) => j?.status === 'active');

function nextRunOf(id, facts, lastRun) {
  const { now } = facts;
  if (id === 'interview-reminder') {
    const zone = facts.zone ?? machineZone();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
    const times = [today, addDays(today, 1)].flatMap((day) => ['09:00', '18:00'].map((t) => momentOf(day, t, zone).ms));
    return times.find((ms) => ms > now) ?? null;
  }
  if (id === 'scheduled-scan') {
    // The first quarter hour at which a saved search is due. None saved or all paused: nothing will run.
    const due = activeScans(facts).map((j) => toMs(j.nextRunAt ?? j.startAt)).filter((ms) => ms !== null);
    if (facts.scans && !due.length) return null;
    const from = Math.max(now + 1, due.length ? due.reduce((a, b) => Math.min(a, b)) : 0);
    return Math.ceil(from / QUARTER) * QUARTER;
  }
  // Every 2 hours from when the Mac loaded it: only known from the last start.
  const next = lastRun.at === null ? null : lastRun.at + WORKABLE_EVERY;
  return next !== null && next > now ? next : null;
}

function stateOf(id, facts) {
  const mac = facts.platform === 'darwin';
  const supported = mac || (facts.platform === 'linux' && id === 'scheduled-scan');
  const testCopy = facts.env?.OWNBUDDY_JOBS === '0';
  const read = !supported ? { on: false, owner: 'none', oldName: false, exit: null } : mac ? readMac(id, facts) : readLinux(facts);
  const { on, oldName } = read;
  const owner = testCopy && supported ? 'other' : read.owner;
  // Another copy keeps its runs in its own folder, which is not read here.
  const lastRun = owner === 'other' || !supported ? { state: 'unknown', at: null, code: null, reason: '' } : lastRunOf(id, facts, read.exit);
  const next = on === true && owner === 'mine' ? nextRunOf(id, facts, lastRun) : null;

  const reasons = [];
  // A row of another copy says only that: nothing of this copy's is about it.
  const theirs = supported && !testCopy && owner === 'other';
  const add = (code, when) => { if (when && (!theirs || code === 'other-copy')) reasons.push(code); };
  add(mac || facts.platform === 'linux' ? 'mac-only' : 'unsupported', !supported);
  if (supported) {
    add('test-copy', testCopy);
    add('unreadable', !testCopy && (on === null || owner === 'unknown'));
    add('other-copy', !testCopy && owner === 'other');
    add('moved', owner === 'moved');
    add('old-name', oldName && owner !== 'other');
    add('refused', read.refused && !testCopy);
    if (on === true && !testCopy) {
      const saved = facts.scans?.jobs?.filter((j) => j?.status !== 'deleted');
      add('alerts-off', id === 'interview-reminder' && facts.alertsOn === false);
      add('job-hunt-off', facts.careerOn === false);
      add('no-saved-searches', id === 'scheduled-scan' && saved?.length === 0);
      add('all-paused', id === 'scheduled-scan' && saved?.length > 0 && !activeScans(facts).length);
      add('never-ran', lastRun.state === 'never');
      add('last-run-failed', lastRun.state === 'failed');
    }
  }

  const free = supported && !testCopy && on !== null && owner !== 'other' && owner !== 'unknown';
  const controls = {
    turnOn: free && !on && owner !== 'moved',
    turnOff: free && on,
    fix: free && owner === 'moved',
  };
  // Workable is for Berlin only, so its row is there only where it is, or was, on.
  const shown = id !== 'workable-watch' || on === true || toMs(facts.files?.[id]) !== null || labelsOf(id).some((l) => facts.plists?.[l]);
  return { id, shown, supported, on, owner, oldName, lastRun, next, reasons, controls };
}

export const jobStates = (facts) => JOB_IDS.map((id) => stateOf(id, facts));
