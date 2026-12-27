// What a restore changes in the coming data, so that nothing starts by itself and today's backup wishes stay
// (settings-care-tech.md, 2.5). Works only inside .restore/new, before the swap. The files come from a backup: anything
// that is not what it should be is left as it is, since the app's stores do not read such a file either.
import { join } from 'node:path';
import { there, writeAtomic } from './journal.mjs';

const MAX = 1024 * 1024;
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

// The backup's settings with today's `backup` key. When today's cannot be read, the backup's without that key.
function settings(fs, data, fresh) {
  const today = read(fs, join(data, 'ui-state', 'settings.json'));
  const file = inside(fs, fresh, 'ui-state/settings.json');
  if (!file || there(fs, file)?.isSymbolicLink()) return;
  const coming = read(fs, file);
  const wish = today?.backup;
  if (coming === null && wish === undefined) return;
  const { backup, ...rest } = coming ?? {};
  save(fs, file, wish === undefined ? rest : { ...rest, backup: wish });
}

function eachJson(fs, fresh, rel, change) {
  const dir = inside(fs, fresh, `${rel}/x`) && join(fresh, rel);
  if (!dir) return;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const value = read(fs, join(dir, name));
    if (value && change(value)) save(fs, join(dir, name), value, 0);
  }
}

// A list of pasted jobs that is being read or applied goes on by itself when the app starts.
function pasteList(list) {
  if (!Array.isArray(list.items) || !['reading', 'applying'].includes(list.status)) return false;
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
  if (!['running', 'waiting'].includes(job.status) || !job.steps || typeof job.steps !== 'object') return false;
  let stop = '';
  for (const [key, step] of Object.entries(job.steps)) {
    if (!['running', 'waiting'].includes(step?.status)) continue;
    job.steps[key] = { ...step, status: 'stopped', error: STOPPED };
    stop ||= key;
  }
  Object.assign(job, { status: 'stopped', stopStep: stop || Object.keys(job.steps)[0] || '', reasonText: STOPPED, ask: '', nearest: [], loginRun: '' });
  return true;
}

// The background search runs what is active and due: every search comes back paused. Resuming sets its next time.
function searches(fs, fresh) {
  const file = inside(fs, fresh, 'career/data/scheduled-jobs.json');
  const store = file && read(fs, file);
  if (!store || !Array.isArray(store.jobs)) return;
  for (const job of store.jobs) if (job?.status === 'active') job.status = 'paused';
  for (const run of Array.isArray(store.runs) ? store.runs : []) if (['queued', 'running'].includes(run?.state)) run.state = 'cancelled';
  store.queue = [];
  save(fs, file, store);
}

export function settle(fs, data, fresh) {
  fs.mkdirSync(join(fresh, 'ui-state'), { recursive: true, mode: 0o700 });
  settings(fs, data, fresh);
  eachJson(fs, fresh, 'ui-state/paste', pasteList);
  eachJson(fs, fresh, 'ui-state/one-click', oneClick);
  searches(fs, fresh);
}
