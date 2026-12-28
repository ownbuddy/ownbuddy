// GitHub Copilot's own program on this Mac, as the AI behind a run: text in, text out, no tools, inside the macOS block,
// and stopped at the first line that is not a plain answer (../copilot-lines.mjs). Everything Copilot writes goes into a
// run folder that is removed afterwards (../copilot-home.mjs). NOT in the registry yet (index.mjs).
// The block is passed in (createCopilot({ block })). Without one Copilot is never started.
import { homedir } from 'node:os';
import { textTask } from '../text-tasks.mjs';
import { askProgram } from '../exec.mjs';
import { findCopilot, parseVersion, signedOnce, stamp, versionState } from '../copilot-find.mjs';
import { hasSignIn, makeRunFolder, removeRunFolder, sweepRunFolders } from '../copilot-home.mjs';
import { harmless, heardCopilot, parseCopilotLine } from '../copilot-lines.mjs';
import * as words from './copilot-words.mjs';

const FIRST_LINE = 'You have no tools. Answer only from the text below.'; // also: a text never starts with "/" or "!"
const HOUR = 60 * 60 * 1000;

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
export function createCopilot({ block, places, env = process.env, ask = askProgram, sign, temp, free, isProgram } = {}) {
  const signed = signedOnce(sign);
  let checked = ''; // the program file whose --version passed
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

  // Asked inside the block without network, in the run folder, before the prompt is given to anything.
  function checkVersion(program, offline, spawnEnv) {
    const key = stamp(program);
    if (checked === key) return;
    let said = '';
    try { said = ask(offline[0], [...offline.slice(1), program, '--version'], spawnEnv); } catch { throw new Error(words.FAILED); }
    const state = versionState(parseVersion(said));
    if (state !== 'ok') throw new Error(REFUSED[state]);
    checked = key;
  }

  function plan(b, opts) {
    const problem = notReady(opts);
    if (problem) throw new Error(problem);
    const program = find(opts).path;
    if (!hasSignIn(personHome())) throw new Error(words.SIGNED_OUT);
    sweep();
    const folders = makeRunFolder({ signInOf: personHome(), temp, free });
    const cleanup = () => removeRunFolder(folders.root);
    try {
      signed(program);
      let lock;
      try { lock = block({ program, codexHome: folders.own, runDir: folders.root, dataDir: opts.dataDir, jobSearchDir: opts.jobSearchDir }); } catch { lock = null; }
      if (!lock?.wrap?.length || !lock.offline?.length) throw new Error(words.CANNOT_LOCK);
      const spawnEnv = environment(env, folders);
      checkVersion(program, lock.offline, spawnEnv);
      const wrap = [...lock.wrap.slice(0, -1), `${lock.wrap.at(-1)}\n${RUN_RULES}`];
      // cwd must be the run folder's work: the sweep finds a Copilot that was left running by it
      return { wrap, argv: [...ARGS], cwd: folders.work, cleanup, env: spawnEnv, stdin: `${FIRST_LINE}\n\n${harmless(b.prompt)}` };
    } catch (e) { cleanup(); throw e; }
  }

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
    plan,
    parseLine: parseCopilotLine,
    hint: (run) => (run?.status === 'interrupted' ? { kind: 'interrupted', text: 'The run was interrupted when the server stopped. Start it again.' } : null),
  });
}
