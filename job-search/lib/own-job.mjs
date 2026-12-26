// The jobs that run by themselves (workable-watch, interview-reminder, scheduled-scan) call beginJob first. It leaves a
// mark in {DATA}/ui-state/jobs/<id>.json (pid, start, then end and exit code, nothing else) and says false while
// {DATA}/.restore/hold exists, so that nothing writes while the data is being replaced.
import * as nodeFs from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { renameSyncWithRetry } from './rename-retry.mjs';

const MODULE = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUNNING_FOR = 2 * 60 * 60 * 1000; // an older mark does not count as running

const same = (a, b) => { try { return nodeFs.realpathSync(a) === nodeFs.realpathSync(b); } catch { return false; } };

// The usual folder is data beside job-search, also when its career folder is a link to another place. A career folder
// somewhere else names its parent only when the app has used that parent (it has ui-state).
export function dataFolder(env = process.env, { module = MODULE } = {}) {
  const own = env.OWNBUDDY_DATA_DIR || (process.env.NODE_TEST_CONTEXT ? '' : env.LIFE_OPS_DATA_DIR); // the second is the earlier name
  if (own) return resolve(own);
  const career = env.JOB_SEARCH_DATA_DIR && resolve(env.JOB_SEARCH_DATA_DIR);
  const usual = join(module, '..', 'data');
  if (!career || same(career, join(usual, 'career'))) return usual;
  return basename(career) === 'career' && nodeFs.existsSync(join(dirname(career), 'ui-state')) ? dirname(career) : usual;
}

// True when the mark belongs to another process that is still at work.
function othersRun(fs, file, proc, at) {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (m.end || m.pid === proc.pid || !(at - Date.parse(m.start) < RUNNING_FOR)) return false;
    proc.kill(m.pid, 0);
    return true;
  } catch (e) { return e.code === 'EPERM'; }
}

export function beginJob(id, { env = process.env, fs = nodeFs, proc = process, now = () => new Date() } = {}) {
  const data = dataFolder(env);
  const held = () => fs.existsSync(join(data, '.restore', 'hold'));
  if (held()) return false;

  const ui = join(data, 'ui-state');
  const file = join(ui, 'jobs', `${id}.json`);
  const mark = { pid: proc.pid, start: now().toISOString() };
  // Written beside and renamed, so a reader never sees half a mark. A mark that cannot be written never stops the job.
  const write = () => {
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(mark));
      renameSyncWithRetry(tmp, file, fs.renameSync);
      return true;
    } catch {
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clear */ }
      return false;
    }
  };
  let marked = false;
  // ui-state is the app's folder: a job never makes it. A run that is still going keeps its mark.
  if (fs.existsSync(ui) && !othersRun(fs, file, proc, now())) {
    try { fs.mkdirSync(dirname(file)); } catch { /* there already, or write() fails */ }
    marked = write();
  }
  // Looked at again: the app sets the hold first and then reads the marks, so one of the two sees the other.
  if (held()) {
    if (marked) try { fs.rmSync(file, { force: true }); } catch { /* the pid ends now */ }
    return false;
  }
  if (marked) proc.on('exit', (code) => { Object.assign(mark, { end: now().toISOString(), code }); write(); });
  return true;
}
