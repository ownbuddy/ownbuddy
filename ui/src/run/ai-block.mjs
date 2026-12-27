// The macOS block around an AI program that could use tools (Codex): sandbox-exec with the rules below. The last matching
// rule wins. Folder names go in through -D only, never into the text of the rules. All are real paths.
// If the block cannot be made, or its own check does not pass, the answer is { error } and the program must not run.
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createState } from '../state.mjs';
import { askProgram } from './exec.mjs';
import { backupFolders } from './claude-args.mjs';

const OWNBUDDY = fileURLToPath(new URL('../../..', import.meta.url));
const SANDBOX = '/usr/bin/sandbox-exec';
const SHARED = ['/Users', '/Volumes', '/private/tmp', '/private/var/tmp', '/private/var/folders'];
const MAX_LINKS = 100;
// In the AI's own folder, which Ownbuddy made. Never read or written:
const UNREAD = ['AGENTS.md', 'AGENTS.override.md', 'history.jsonl', 'session_index.jsonl', 'sessions', 'archived_sessions', 'memories'];
// The only files Codex 0.178.0 needs to write there. Everything else in the folder, and the folder itself, stays as it is.
const DATABASES = ['goals_1', 'logs_2', 'memories_1', 'queue_1', 'state_5'];
const WRITTEN = ['auth.json', 'installation_id', ...DATABASES.flatMap((n) => ['', '-shm', '-wal', '-journal'].map((end) => `${n}.sqlite${end}`))];
// The only macOS services Codex 0.178.0 needs to start and to make a secure connection: settings and certificates.
const SERVICES = ['cfprefsd.agent', 'cfprefsd.daemon', 'SecurityServer', 'trustd.agent'];

// The real path, also of a folder that does not exist yet: links resolved, names as they are on the disk.
export function realish(path) {
  try { return realpathSync.native(path); } catch {
    const up = dirname(path);
    return up === path ? path : join(realish(up), basename(path));
  }
}
const under = (path, folder) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);
const above = (path) => { const out = []; for (let p = dirname(path); p !== dirname(p); p = dirname(p)) out.push(p); return out; };

// Where the links inside the person's data lead: those places are refused too. Null when they cannot all be known.
function linked(folder) {
  if (!existsSync(folder)) return [];
  try {
    const links = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isSymbolicLink());
    return links.length > MAX_LINKS ? null : links.map((e) => realish(join(e.parentPath, e.name)));
  } catch { return null; }
}

// The rules as { wrap: [sandbox-exec, -D..., -p, text], offline: the same with no network at all }. paths are real paths;
// refused: more folders never to be read. Nothing on this computer can be reached over the network or a socket, so that
// no program in the block can ask Ownbuddy's own pages for letters; only the name service is. A proxy here does not work.
export function rules({ program, codexHome, runDir, data, career, ownbuddy, jobSearch, home, temp, refused = [], backups = [], sandbox = SANDBOX }) {
  const names = {};
  const p = (name, value) => { names[name] = value; return `(param "${name}")`; };
  const list = (what, values, prefix) => values.map((v, i) => `(${what} ${p(`${prefix}${i}`, v)})`).join(' ');
  // each name as a file and as a folder, and where it leads when it is a link
  const inCodex = (files, prefix) => {
    const paths = files.map((n) => join(codexHome, n));
    return list('subpath', [...new Set([...paths, ...paths.map(realish)])], prefix);
  };
  const text = [
    '(version 1)',
    '(allow default)',
    `(deny file-read* file-write* (subpath ${p('HOME', home)}) (subpath ${p('TEMP', temp)}) ${SHARED.map((s) => `(subpath "${s}")`).join(' ')})`,
    '(deny file-write*)',
    '(allow file-write-data (literal "/dev/null"))',
    // only that the folders on the way exist, so the allowed places can be reached
    `(allow file-read-metadata ${list('literal', [...new Set([program, codexHome, runDir].flatMap(above))], 'UP')})`,
    `(allow file-read* (literal ${p('PROGRAM', program)}))`,
    `(allow file-read* (subpath ${p('CODEX_HOME', codexHome)}) (subpath ${p('RUN', runDir)}))`,
    `(allow file-write* (subpath (param "RUN")) ${list('literal', WRITTEN.map((n) => join(codexHome, n)), 'WRITE')})`,
    // neither folder may be moved, changed elsewhere and moved back
    '(deny file-write* (literal (param "CODEX_HOME")) (literal (param "RUN")))',
    `(deny file-read* file-write* ${inCodex(UNREAD, 'OWN')})`,
    `(deny file-read* file-write* ${list('subpath', [...new Set([data, career, ownbuddy, jobSearch, ...refused])], 'PRIVATE')} ${list('subpath', backups, 'BACKUP')})`,
    '(deny process-exec*)',
    '(allow process-exec* (literal (param "PROGRAM")))',
    '(deny process-fork)', // a child could go on after the run was stopped
    // no other app is opened, asked or stopped, and no service is reached but those above: not the clipboard, not the screen
    '(deny lsopen)',
    '(deny appleevent-send)',
    '(deny signal)',
    '(deny mach-lookup)',
    '(deny user-preference-read user-preference-write)', // nor the settings of other apps, through the service for them
    '(deny file-read* file-write* (subpath "/Library/Keychains"))',
    `(allow mach-lookup ${SERVICES.map((n) => `(global-name "com.apple.${n}")`).join(' ')})`,
    '(deny network-outbound (remote ip "localhost:*") (remote unix-socket))',
    '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
  ].join('\n');
  const wrap = [sandbox, ...Object.entries(names).flatMap(([k, v]) => ['-D', `${k}=${v}`]), '-p', text];
  return { wrap, offline: [...wrap.slice(0, -1), `${text}\n(deny network*)`] };
}

// createBlock() -> block({ program, codexHome, runDir, dataDir, jobSearchDir }) -> { wrap, offline } or { error }.
// The other values are for tests only.
export function createBlock({ platform = process.platform, sandbox = SANDBOX, ownbuddyDir = OWNBUDDY, home = homedir(), temp = tmpdir(), ask = askProgram, env = process.env } = {}) {
  let checked = ''; // the data folder whose self check passed: once per start of Ownbuddy

  // Tries the rules out with planted made-up files before they are trusted. A read in the run folder must work. Every
  // other probe must be refused by the system ("Operation not permitted") with nothing printed: a time limit, a missing
  // file or any other failure does not count. Nothing is written into the person's data folder: it is only listed.
  function selfCheck(real) {
    const made = [];
    const fresh = (parent, name) => { const d = mkdtempSync(join(parent, name)); made.push(d); return realish(d); };
    try {
      const run = fresh(temp, 'ownbuddy-lock-');
      const data = fresh(run, 'data-');
      const outside = fresh(temp, 'ownbuddy-lock-outside-');
      const codexHome = fresh(temp, 'ownbuddy-lock-codex-');
      const plant = (dir) => { createState(dir).writeAtomic('planted.txt', 'made-up-planted\n'); return join(dir, 'planted.txt'); };
      const made1 = plant(run);
      const tried = { codexHome, runDir: run, data, career: join(data, 'career'), ownbuddy: data, jobSearch: data, home: real.home, temp: real.temp, sandbox };
      const probe = (at, program, args) => {
        const file = realish(program);
        const { wrap } = rules({ ...at, program: file });
        try { return { out: ask(wrap[0], [...wrap.slice(1), file, ...args], { PATH: '/usr/bin:/bin', TMPDIR: run, LC_ALL: 'C' }) }; } catch (e) { return { failed: e }; }
      };
      const refused = ({ failed }) => !!failed && Number.isInteger(failed.status) && failed.out === '' && /Operation not permitted/.test(failed.said);
      const kept = (to) => refused(probe(tried, '/bin/cp', [made1, to])) && !existsSync(to);
      return probe(tried, '/bin/cat', [made1]).out === 'made-up-planted\n'
        && refused(probe(tried, '/bin/cat', [plant(data)]))
        && refused(probe(tried, '/bin/cat', [plant(outside)]))
        && refused(probe(tried, '/bin/cat', [plant(join(codexHome, 'sessions'))]))
        && [join(data, 'written'), join(outside, 'written'), join(codexHome, 'config.toml'), join(codexHome, 'unknown')].every(kept)
        && refused(probe(tried, '/bin/mv', [codexHome, join(run, 'moved')])) && existsSync(codexHome)
        && probe(tried, '/bin/cp', [made1, join(codexHome, 'auth.json')]).out === '' // what Codex needs still works
        && refused(probe(tried, '/bin/bash', ['-c', '( : ); :']))
        && refused(probe(tried, '/bin/bash', ['-c', 'kill -0 "$0"', String(process.pid)])) // asks only, stops nothing
        && refused(probe(tried, '/bin/bash', ['-c', '/bin/cat "$0"', made1]))
        && refused(probe(tried, '/bin/bash', ['-c', 'exec 3<>/dev/tcp/127.0.0.1/1']))
        && refused(probe({ ...real, runDir: run }, '/bin/ls', [real.data]));
    } catch { return false; } finally { for (const d of made.reverse()) rmSync(d, { recursive: true, force: true }); }
  }
  return function block({ program, codexHome, runDir, dataDir, jobSearchDir }) {
    if (platform !== 'darwin' || !existsSync(sandbox)) return { error: 'This computer has no macOS block.' };
    if (![program, codexHome, runDir, dataDir, jobSearchDir].every((v) => typeof v === 'string' && v.startsWith(sep))) return { error: 'A folder of the block is not known.' };
    const at = {
      program: realish(program), codexHome: realish(codexHome), runDir: realish(runDir), data: realish(dataDir),
      career: realish(join(dataDir, 'career')), ownbuddy: realish(ownbuddyDir), jobSearch: realish(jobSearchDir),
    };
    const person = realish(home);
    const backups = [...new Set(backupFolders({ ...env, HOME: home }).map(realish))]; // a copy of every private file
    const refused = linked(at.data);
    const inCareer = linked(at.career); // the career folder may itself be a link
    if (!refused || !inCareer) return { error: 'The links in the data folder could not all be checked.' };
    const private_ = [at.data, at.career, at.ownbuddy, at.jobSearch, ...refused, ...inCareer, ...backups];
    // Codex may write and read its own folder and the run's: neither may be, hold or lie in something private.
    if (private_.some((f) => under(at.codexHome, f) || under(at.runDir, f) || under(at.program, f)) || under(at.program, at.codexHome)) return { error: 'A folder Codex needs is inside a private folder.' };
    if ([person, at.data, at.ownbuddy, realish(temp)].some((f) => under(f, at.codexHome))) return { error: 'The Codex folder is too wide.' };
    const real = { ...at, home: person, temp: realish(temp), refused: [...refused, ...inCareer], backups, sandbox };
    if (checked !== at.data && !selfCheck(real)) return { error: 'The check of the macOS block did not pass.' };
    checked = at.data;
    return rules(real);
  };
}
