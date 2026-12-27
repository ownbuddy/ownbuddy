// What a restore changes in the coming data, so that nothing starts by itself and today's backup wishes stay
// (settings-care-tech.md, 2.5). Works only inside .restore/new, before the swap. The files come from a backup: one of these
// that is too large or cannot be read could hide something that starts, so it is left out (it stays in the backup).
import { join, relative, sep } from 'node:path';
import { removeTree, there, writeAtomic } from './journal.mjs';

const MAX = 1024 * 1024;
// Today's, not the backup's: where backups go, which AI gets the data, and which program that is.
const TODAYS = ['backup', 'ai', 'claudePath'];
const STOPPED = 'Stopped when your files were put back.';

// The object in a normal file, null when there is no file, undefined when it cannot be read as an object.
function read(fs, file) {
  const st = there(fs, file);
  if (!st) return null;
  if (!st.isFile() || st.size > MAX) return undefined;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return undefined; }
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined; } catch { return undefined; }
}
const save = (fs, file, value, indent = 2) => writeAtomic(fs, file, `${JSON.stringify(value, null, indent)}\n`);

// The path of `rel` under `root`, only when every folder on the way is a real folder: a link leads to today's own files,
// which a restore never changes.
function inside(fs, root, rel) {
  let at = root;
  for (const part of rel.split('/').slice(0, -1)) {
    at = join(at, part);
    if (!there(fs, at)?.isDirectory()) return null;
  }
  return join(root, rel);
}

// The backup's file, ready to be changed: null when there is none, or when it was left out now.
function coming(fs, file, dropped) {
  const value = read(fs, file);
  if (value !== undefined) return value;
  if (there(fs, file)?.isFile()) { removeTree(fs, file); dropped.n++; dropped.files.push(file); }
  return null;
}

// The backup's settings with today's TODAYS keys. When today's cannot be read, the backup's without those keys.
function settings(fs, data, fresh, dropped) {
  const today = read(fs, join(data, 'ui-state', 'settings.json'));
  const file = inside(fs, fresh, 'ui-state/settings.json');
  if (!file || there(fs, file)?.isSymbolicLink()) return;
  const next = coming(fs, file, dropped);
  const wishes = TODAYS.filter((key) => today?.[key] !== undefined);
  if (next === null && !wishes.length) return;
  const rest = Object.fromEntries(Object.entries(next ?? {}).filter(([key]) => !TODAYS.includes(key)));
  save(fs, file, { ...rest, ...Object.fromEntries(wishes.map((key) => [key, today[key]])) });
}

function eachJson(fs, fresh, rel, dropped, change) {
  const dir = inside(fs, fresh, `${rel}/x`) && join(fresh, rel);
  if (!dir) return;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json') || there(fs, join(dir, name))?.isSymbolicLink()) continue;
    const value = coming(fs, join(dir, name), dropped);
    if (value && change(value)) save(fs, join(dir, name), value, 0);
  }
}

// A list of pasted jobs that is being read or applied goes on by itself when the app starts. The AI it names is dropped:
// today's choice counts.
function pasteList(list) {
  const named = Object.hasOwn(list, 'ai') && delete list.ai;
  if (!Array.isArray(list.items) || !['reading', 'applying'].includes(list.status)) return named;
  for (const it of list.items) {
    if (!it || typeof it !== 'object') continue;
    if (['pending', 'running'].includes(it.link)) Object.assign(it, { link: 'missing', linkRun: '', score: 'pending', error: STOPPED });
    else if (['pending', 'running'].includes(it.score) && it.link === 'found') Object.assign(it, { score: 'failed', scoreRun: '', error: STOPPED });
    if (['queued', 'saving'].includes(it.apply?.status)) it.apply = { ...it.apply, status: 'skipped', error: STOPPED };
  }
  list.status = list.status === 'reading' ? 'review' : 'done';
  list.pausedUntil = '';
  return true;
}

// A one click job that is running or waiting is picked up again by the app: stopped, with a retry.
function oneClick(job) {
  const named = Object.hasOwn(job, 'ai') && delete job.ai;
  if (!['running', 'waiting'].includes(job.status)) return named;
  const steps = job.steps && typeof job.steps === 'object' ? job.steps : (job.steps = {});
  let stop = '';
  for (const [key, step] of Object.entries(steps)) {
    if (!['running', 'waiting'].includes(step?.status)) continue;
    steps[key] = { ...step, status: 'stopped', error: STOPPED };
    stop ||= key;
  }
  Object.assign(job, { status: 'stopped', stopStep: stop || Object.keys(steps)[0] || '', reasonText: STOPPED, ask: '', nearest: [], loginRun: '' });
  return true;
}

// The background search runs what is active and due: every search comes back paused. Resuming sets its next time.
function searches(fs, fresh, dropped) {
  const file = inside(fs, fresh, 'career/data/scheduled-jobs.json');
  const store = file && coming(fs, file, dropped);
  if (!store || !Array.isArray(store.jobs)) return;
  for (const job of store.jobs) if (job?.status === 'active') job.status = 'paused';
  for (const run of Array.isArray(store.runs) ? store.runs : []) if (['queued', 'running'].includes(run?.state)) run.state = 'cancelled';
  store.queue = [];
  save(fs, file, store);
}

// Returns how many files were left out; `names` gets which.
export function settle(fs, data, fresh, names = []) {
  fs.mkdirSync(join(fresh, 'ui-state'), { recursive: true, mode: 0o700 });
  const dropped = { n: 0, files: [] };
  settings(fs, data, fresh, dropped);
  eachJson(fs, fresh, 'ui-state/paste', dropped, pasteList);
  eachJson(fs, fresh, 'ui-state/one-click', dropped, oneClick);
  searches(fs, fresh, dropped);
  names.push(...dropped.files.map((file) => relative(fresh, file).split(sep).join('/')));
  return dropped.n;
}
