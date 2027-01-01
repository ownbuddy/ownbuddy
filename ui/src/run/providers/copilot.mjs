// GitHub Copilot's own program on this Mac, as the AI behind a run: text in, text out, no tools, inside the macOS block,
// and stopped at the first line that is not a plain answer (../copilot-lines.mjs). Everything Copilot writes goes into a
// run folder that is removed afterwards (../copilot-home.mjs).
// The block is passed in (createCopilot({ block })). Without one Copilot is never started.
import { homedir } from 'node:os';
import { textTask } from '../text-tasks.mjs';
import { askProgramSoon } from '../exec.mjs';
import { readSettings } from '../claude.mjs';
import { findCopilot, parseVersion, signedOnce, stamp, versionState } from '../copilot-find.mjs';
import { hasSignIn, keepSignIn, makeRunFolder, removeRunFolder, signOut, sweepRunFolders } from '../copilot-home.mjs';
import { harmless, heardCopilot, parseCopilotLine } from '../copilot-lines.mjs';
import * as words from './copilot-words.mjs';

const FIRST_LINE = 'You have no tools. Answer only from the text below.'; // also: a text never starts with "/" or "!"
const HOUR = 60 * 60 * 1000;
const VERSION_LIMIT = 30000; // `--version` unpacks Copilot first, about 4 seconds on a new Mac
const LEAVE_LIMIT = 10000; // a cancelled run ends at once; the sign out never waits longer than this

// Added to the block for a run, not for a sign in. The last matching rule wins: Copilot may not listen, and of the
// network it may reach only port 443 of other computers.
export const RUN_RULES = [
  '(deny network-inbound)',
  '(deny network-bind)',
  '(deny network-outbound (remote ip "*:*"))',
  '(allow network-outbound (remote tcp "*:443"))',
  '(deny network-outbound (remote ip "localhost:*"))',
].join('\n');

// --disable-builtin-mcps and --sync-session=off are required: without them GitHub's own tools or a copy of the text on
// GitHub could come with a signed-in Copilot.
export const ARGS = Object.freeze(['--output-format', 'json', '--available-tools=', '--disable-builtin-mcps', '--no-custom-instructions', '--no-ask-user',
  '--no-auto-update', '--sync-session=off', '--disallow-temp-dir', '--log-level', 'none', '--no-color']);

// A fixed list, nothing else: no token, no data folder, no proxy, and HOME inside the run folder.
const environment = (env, folders) => ({
  PATH: '/usr/bin:/bin', HOME: folders.home, USER: env.USER || '', LANG: 'en_US.UTF-8', TMPDIR: folders.tmp, NO_COLOR: '1',
  COPILOT_HOME: folders.home, COPILOT_CACHE_HOME: folders.cache, COPILOT_AUTO_UPDATE: 'false', COPILOT_TELEMETRY_DISABLED: 'true',
  COPILOT_ALLOW_PROCESS_SPAWN: '0', COPILOT_DISABLE_LOGIN_SHELL_ENV: '1', COPILOT_PLUGIN_DIR_ONLY: 'true', COPILOT_DISABLE_KEYTAR: '1',
});

const REFUSED = { old: words.TOO_OLD, new: words.TOO_NEW };

// block: as for Codex (../ai-block.mjs). places, env, ask, sign, temp, free, isProgram: tests only.
export function createCopilot({ block, places, env = process.env, ask = askProgramSoon, sign, temp, free, isProgram } = {}) {
  const signed = signedOnce(sign);
  // What `--version` said about one program file (path, size, times): { key, pending, problem, keep }.
  let asked = null;
  let used = ''; // the program file the last run was planned with
  const open = new Set(); // one promise for each run folder that is not removed yet
  let leaving = false; // while a sign out waits for them
  const personHome = () => env.HOME || homedir();
  const find = ({ home } = {}) => findCopilot({ home: home || personHome(), ...places });
  const sweep = () => sweepRunFolders({ temp, isProgram });
  sweep(); // at the start of Ownbuddy, then every hour, and before each run
  setInterval(sweep, HOUR).unref();

  const notReady = (opts) => {
    if (!block) return words.CANNOT_LOCK;
    const found = find(opts);
    return found.path ? REFUSED[found.state] ?? '' : words.MISSING;
  };

  // The block around one run folder. Its two commands, or our sentence that there is none.
  function lockFor(program, folders, opts) {
    let lock;
    try { lock = block({ program, codexHome: folders.own, runDir: folders.root, dataDir: opts.dataDir, jobSearchDir: opts.jobSearchDir }); } catch { lock = null; }
    if (!lock?.wrap?.length || !lock.offline?.length) throw new Error(words.CANNOT_LOCK);
    return lock;
  }

  // Asks inside the block without network, in an empty folder of its own, before anything has a prompt or a sign in.
  async function askVersion(program, opts) {
    const folders = makeRunFolder({ temp, free });
    try {
      signed(program);
      const { offline } = lockFor(program, folders, opts);
      let said;
      try { said = await ask(offline[0], [...offline.slice(1), program, '--version'], environment(env, folders), VERSION_LIMIT); } catch { throw new Error(words.FAILED); }
      const state = versionState(parseVersion(said));
      if (state !== 'ok') throw new Error(REFUSED[state]);
    } finally { removeRunFolder(folders.root); }
  }

  // Something to wait for before Copilot can be started, or null. The server goes on meanwhile. Asked once per program
  // file; an answer about the program itself is remembered, any other failure only until it has been told.
  function prepare(opts) {
    if (notReady(opts)) return null; // plan() says why
    const program = find(opts).path;
    const key = stamp(program);
    if (asked?.key === key) return asked.pending;
    const mine = asked = { key, pending: null, problem: '', keep: true };
    mine.pending = askVersion(program, opts)
      .catch((e) => { mine.problem = e.message; mine.keep = e.message === words.TOO_OLD || e.message === words.TOO_NEW; })
      .finally(() => { mine.pending = null; });
    return mine.pending;
  }

  // The program to start, once prepare() has its answer.
  function checked(opts) {
    const problem = notReady(opts);
    if (problem) throw new Error(problem);
    const program = find(opts).path;
    used = stamp(program);
    if (asked?.key !== used || asked.pending) throw new Error(words.FAILED);
    const answer = asked;
    if (!answer.keep) asked = null; // told once, then asked again
    if (answer.problem) throw new Error(answer.problem);
    signed(program);
    return program;
  }

  function plan(b, opts) {
    const problem = notReady(opts);
    if (problem) throw new Error(problem);
    used = stamp(find(opts).path);
    if (leaving || !hasSignIn(personHome())) throw new Error(words.SIGNED_OUT);
    const program = checked(opts);
    sweep();
    const folders = makeRunFolder({ signInOf: personHome(), temp, free });
    let gone;
    const held = new Promise((ok) => { gone = ok; });
    open.add(held);
    const cleanup = () => { removeRunFolder(folders.root); open.delete(held); gone(); };
    try {
      const lock = lockFor(program, folders, opts);
      const wrap = [...lock.wrap.slice(0, -1), `${lock.wrap.at(-1)}\n${RUN_RULES}`];
      // cwd must be the run folder's work: the sweep finds a Copilot that was left running by it
      return { wrap, argv: [...ARGS], cwd: folders.work, cleanup, env: environment(env, folders), stdin: `${FIRST_LINE}\n\n${harmless(b.prompt)}` };
    } catch (e) { cleanup(); throw e; }
  }

  // The command of a sign in (../signin.mjs starts it): GitHub's web flow, in a new run folder that holds no sign in, inside
  // the block without the extra rules of a run, because Copilot has to listen for the answer of the browser.
  function signInJob(opts) {
    const program = checked(opts);
    const folders = makeRunFolder({ temp, free });
    const over = () => removeRunFolder(folders.root);
    try {
      const { wrap } = lockFor(program, folders, opts);
      return { program: wrap[0], argv: [...wrap.slice(1), program, 'login', '--web-flow'], cwd: folders.work, env: environment(env, folders), over, keep: () => keepSignIn(personHome(), folders.home) };
    } catch (e) { over(); throw e; }
  }

  // Sign out, after the runs were cancelled: their folders hold a copy of the sign in, so they go first. No new run starts.
  async function out() {
    leaving = true;
    let timer;
    try {
      await Promise.race([Promise.all(open), new Promise((ok) => { timer = setTimeout(ok, LEAVE_LIMIT); })]);
      signOut(personHome(), { temp, isProgram });
    } finally { clearTimeout(timer); leaving = false; }
  }

  const fileNow = (opts) => { const { path } = find(opts); return path ? stamp(path) : ''; };
  // For the pages. Files only: starts nothing.
  const facts = (opts) => {
    const found = find(opts);
    return { installed: !!found.path, version: found.state ?? '', lockable: !!block, signedIn: hasSignIn(personHome()), program: found.path ? stamp(found.path) : '' };
  };

  return Object.freeze({
    id: 'copilot',
    label: 'Copilot',
    can: Object.freeze(['text']),
    allows: (kind, params) => kind === 'copilot-check' || textTask(kind, params),
    refuses: words.REFUSES,
    maxPrompt: 100000,
    timeLimit: (kind) => (kind === 'copilot-check' ? undefined : 300000), // the test keeps its own 60 seconds
    strict: true,
    single: true, // one run at a time: each one unpacks about 335 MB
    removeAtExit: true, // its run folder holds the text and a copy of the sign in
    blocked: words.STOPPED,
    failed: () => words.FAILED,
    heard: heardCopilot,
    missing: words.MISSING,
    find,
    notReady, // files only: starts nothing
    prepare,
    facts,
    used: (opts) => used || fileNow(opts), // the program file a result is about
    signIn: Object.freeze({ start: signInJob, out }),
    // How it stood at the last test or run: 'in', 'out', 'failed', 'unusable', 'untested'. Files only: starts nothing.
    account: ({ stateDir }) => {
      const saved = readSettings(stateDir).copilotCheck;
      const last = saved?.program === fileNow({}) ? saved.state : ''; // a changed program file: not tested
      if (notReady({}) || ['old', 'new', 'no-lock', 'refused', 'stopped'].includes(last)) return 'unusable';
      if (last === 'signed-out' || !hasSignIn(personHome())) return 'out';
      return last === 'passed' ? 'in' : ['no-answer', 'limit'].includes(last) ? 'failed' : 'untested';
    },
    plan,
    parseLine: parseCopilotLine,
    hint: (run) => (run?.status === 'interrupted' ? { kind: 'interrupted', text: 'The run was interrupted when the server stopped. Start it again.' } : null),
  });
}
