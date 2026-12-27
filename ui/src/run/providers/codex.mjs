// Codex, OpenAI's program on this Mac, as the AI behind a run: text in, text out, every tool switched off, inside a macOS
// block, and stopped at the first line that is not a plain answer. It is in the registry on macOS only (index.mjs), as Beta.
// The block is passed in (createCodex({ block })). Without one Codex is never started with a prompt.
import { accessSync, constants, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { askProgram } from '../exec.mjs';
import { FILL_FORMS } from '../../data/fill-forms.mjs';
import { clearSignIns, keepSignIn, ownFolder, signInFolder, hasSignIn } from '../codex-home.mjs';
import { readSettings } from '../claude.mjs';

const CANNOT_LOCK = 'Ownbuddy cannot lock Codex in on this computer, so it stays off. Claude works as before.';
export const BLOCKED = 'Codex tried to use a tool, so Ownbuddy stopped it. Nothing was changed. Try again, or use Claude.';
const TOO_OLD = 'This Codex is too old for Ownbuddy, so nothing was sent. Update Codex, then try again.';
const TOO_NEW = 'This Codex is newer than Ownbuddy has tested. Update Ownbuddy, or use Claude.';
const UNREADABLE = 'Ownbuddy could not read the version and features of this Codex, so nothing was sent. Update Codex, or use Claude.';
export const SIGNED_OUT = 'Sign in to Codex, then try again. Nothing was sent.';
export const API_KEY = 'Codex is signed in with an API key, so each answer would cost money. Nothing was sent. Sign in with your ChatGPT account.';
const STORE = Object.freeze(['-c', 'cli_auth_credentials_store="file"']); // sign in and runs look in the same place
// How `codex login status` says a person is signed in: 'chatgpt', 'api-key' or '' when it cannot be told.
export const accountOf = (said) => (/api[ -]?key/i.test(said) ? 'api-key' : /^Logged in using ChatGPT\s*$/m.test(said) ? 'chatgpt' : '');
const UNSIGNED = 'This Codex is not signed by OpenAI, or was changed, so Ownbuddy did not start it.';
const MINIMUM = [0, 178, 0];
// OpenAI's team, as on the Codex 0.178.0 the lock tests ran with.
const SIGNER = 'anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"';
export const checkSignature = (program) => { askProgram('/usr/bin/codesign', ['--verify', '--strict', `-R=${SIGNER}`, program], { TMPDIR: tmpdir() }); };
const NO_PROXY = 'If this Mac uses a proxy, Codex does not work through it in Ownbuddy.';
// "Reconnecting... waiting for network (...)" never ends by itself, so the run is stopped there.
const OFFLINE = /^Reconnecting\.\.\. waiting for network\b/;
export const NO_NETWORK = `Codex could not reach the internet. Check the connection, then try again. ${NO_PROXY}`;
export const NETWORK = /connect|network|stream disconnected|error sending request|timed out/i;
const FIRST_LINE = 'You have no tools. Answer only from the text below.';

// Switched off for every run (only the names this Codex knows are passed).
export const OFF = Object.freeze(['shell_tool', 'unified_exec', 'view_image', 'multi_agent', 'goals', 'apps', 'plugins', 'remote_plugin',
  'image_generation', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use', 'sleep_tool', 'tool_suggest', 'hooks',
  'skill_mcp_dependency_install', 'daemon_auto_start', 'daemon_updates']);
// Still shown as on by Codex 0.178.0 with the list above switched off (`codex features list`, 23 December 2026).
// A name in neither list means Codex does not run. Accept a new one only after the lock tests were run again with it.
export const SEEN_ON = Object.freeze(`api_key_cyber_access_programs api_key_model_discovery auth_elicitation bedrock_setup_wizard browser_annotation_api browser_use_full_cdp_access cli_daybreak code_mode_host code_mode_host_output_truncation code_mode_interrupt collaboration_modes command_sessions_world_state compaction_image_budget concurrent_reasoning_summaries content_item_kinds daemon_updates defer_async_user_messaging defer_goal_tools deferred_tool_world_state enable_request_compression fast_mode gateway_setup_wizard gcp_setup_wizard guardian_approval guardian_include_additional_context guardian_reuse_parent_compaction hide_model_catalog_in_context in_app_chat in_app_dictation in_app_local_automation in_app_updates in_app_voice incremental_tools incremental_tools_legacy incremental_tools_legacy_gcp instant_interrupt item_ids mcp_connection_sharing mcp_lazy_stdio_startup mcp_oauth_refresh_coordination mcp_shared_repl_cwd mentions_v2 model_catalog_in_context model_catalog_lookup omit_skill_descriptions pets pets_creation plugin_sharing prediction_preserve_parent_tools realtime_conversation reasoning_effort_override resize_all_images retain_client_tool_outputs shell_snapshot sqlite steer system_proxy_fallback terminal_resize_reflow tool_call_mcp_elicitation tool_search_always_defer_mcp_tools tui_app_server tui_extensions_statusline tui_multi_backend tui_workspace ultrafast_mode unbounded_connection_retries unified_exec unified_exec_tty unified_image_budget untrusted_as_tool_output workspace_dependencies worktrees write_stdin_approval`.split(' '));

// The tasks Codex may do: all their text is in the prompt, and none is a Job hunt task. By name, so that a small file cannot
// slip another one through. A form is filled only when its part is known and is not Job hunt.
const TASKS = ['notes-ask', 'notes-sum', 'notes-summary', 'learn-ask', 'reminder-draft', 'people-ask', 'letter-ask', 'letter-read', 'expense-ask', 'form-fill'];
const formPart = (params) => FILL_FORMS[String(params?.form ?? '')]?.module;
const allows = (kind, params) => (kind === 'codex-check' || TASKS.includes(kind)) && (kind !== 'form-fill' || (!!formPart(params) && formPart(params) !== 'career'));

const blocked = () => [{ type: 'blocked' }];
const failure = (message) => [{ type: 'result', ok: false, text: failed(message), usd: null, tokens: null }];
function failed(message) {
  const line = String(message ?? '').split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 300);
  if (!line) return `Codex could not finish. ${NO_PROXY}`;
  return `Codex could not finish: ${line}${NETWORK.test(line) ? ` ${NO_PROXY}` : ''}`;
}

// The only fields an allowed line may have. A field nobody knows could carry a call, so it blocks like an unknown line.
const FIELDS = {
  'thread.started': ['type', 'thread_id'], 'turn.started': ['type'], 'turn.completed': ['type', 'usage'], 'turn.failed': ['type', 'error'], error: ['type', 'message'],
  'item.started': ['type', 'item'], 'item.updated': ['type', 'item'], 'item.completed': ['type', 'item'],
};
const ITEMS = { reasoning: ['id', 'type', 'text'], agent_message: ['id', 'type', 'text'], error: ['id', 'type', 'message', 'severity'] };
const USAGE = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens'];
const only = (v, names, kind) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([k, x]) => names.includes(k) && (!kind || typeof x === kind));
const RECONNECTING = /^Reconnecting\.\.\. \d+\/\d+(?: \([^\r\n]{1,1000}\))?$/; // Codex trying again, with or without why: the turn goes on

// One line of `codex exec --json`. Only what is listed here is allowed: anything else, known or not, is 'blocked'.
export function parseCodexLine(line) {
  if (!String(line).trim()) return [];
  let o;
  try { o = JSON.parse(line); } catch { return blocked(); }
  if (!Object.hasOwn(FIELDS, o?.type) || !only(o, FIELDS[o.type])) return blocked();
  switch (o.type) {
    case 'item.started':
    case 'item.updated':
    case 'item.completed': {
      const item = o.item;
      if (!Object.hasOwn(ITEMS, item?.type) || !only(item, ITEMS[item.type], 'string')) return blocked();
      if (item.type === 'error') return item.severity === 'warning' ? [] : blocked();
      if (item.type === 'reasoning') return [];
      if (typeof item.text !== 'string') return blocked();
      return o.type === 'item.completed' ? [{ type: 'text', text: item.text.slice(0, 200000) }] : [];
    }
    case 'turn.completed': {
      if (o.usage !== undefined && !only(o.usage, USAGE, 'number')) return blocked();
      const tokens = ['input_tokens', 'output_tokens'].reduce((s, k) => s + (o.usage?.[k] ?? 0), 0);
      return [{ type: 'result', ok: true, text: '', usd: null, tokens: tokens > 0 ? tokens : null }];
    }
    case 'turn.failed':
      return only(o.error, ['message'], 'string') ? failure(o.error.message) : blocked();
    case 'error':
      return typeof o.message !== 'string' ? blocked() : RECONNECTING.test(o.message) ? [] : OFFLINE.test(o.message) ? [{ type: 'result', ok: false, text: NO_NETWORK, usd: null, tokens: null, stop: true }] : failure(o.message);
    default:
      return [];
  }
}

function usable(path) {
  try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; }
}

// The lines of `codex features list` as a Map of name -> on, or null when a line cannot be read.
function features(text) {
  const out = new Map();
  for (const l of text.split('\n').filter((x) => x.trim())) {
    const m = /^(\S+)\s+\S.*?\s+(true|false)\s*$/.exec(l);
    if (!m) return null;
    out.set(m[1], m[2] === 'true');
  }
  return out.size ? out : null;
}

// Fixed environment: never the data folder names, never an API key, and never the person's own CODEX_HOME.
function environment(env, tmp, codexHome) {
  return {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: env.HOME || homedir(), USER: env.USER || '', LANG: 'en_US.UTF-8', TMPDIR: tmp, NO_COLOR: '1',
    CODEX_HOME: codexHome,
  };
}

// block({ program, codexHome, runDir, dataDir, jobSearchDir }) -> { wrap: [sandbox program, ...its arguments], offline:
// the same without any network } or { error }. candidates, env, ask, sign: tests only.
export function createCodex({ block, candidates, env = process.env, ask = askProgram, sign = checkSignature } = {}) {
  let checked = null; // { key, off } of the program file that passed: asked again when the file changes
  let trusted = ''; // the program file whose signature was checked

  const stamp = (program) => { const s = statSync(program); return [program, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('|'); };
  // Signed by OpenAI and unchanged: checked before the first start, and again when the file changes.
  function signed(program) {
    const key = stamp(program);
    if (trusted === key) return;
    try { sign(program); } catch { throw new Error(UNSIGNED); }
    trusted = key;
  }

  const personHome = () => env.HOME || homedir();

  function find({ home } = {}) {
    const places = candidates ?? ['/opt/homebrew/bin/codex', '/usr/local/bin/codex', join(home || personHome(), '.local/bin/codex')];
    const hit = places.filter(usable).map((p) => realpathSync(p)).find((p) => !inCodexFolder(p) && !realWhileTesting(p));
    return hit ? { path: hit, source: 'found' } : { path: null, source: 'none' };
  }

  // While tests run, only a made-up program in the temp folder counts: the real Codex is never started.
  const realWhileTesting = (program) => !!process.env.NODE_TEST_CONTEXT && !program.startsWith(realpathSync(tmpdir()) + sep);

  // A run could change what lies in a Codex folder, so a program there is not used.
  function inCodexFolder(program) {
    const folders = [join(personHome(), 'Library', 'Application Support', 'Ownbuddy', 'codex'), env.CODEX_HOME].filter(Boolean)
      .map((f) => { try { return realpathSync(f); } catch { return f; } });
    return program.split(sep).includes('.codex') || folders.some((f) => program.startsWith(f + sep));
  }

  // Version and features, asked inside the block without network, with an empty Codex folder. No prompt.
  function offList(program, dir, inside) {
    const key = stamp(program);
    if (checked?.key === key) return checked.off;
    const clean = environment(env, dir, dir);
    const run = (args) => { try { return inside(args, clean); } catch { throw new Error(UNREADABLE); } };
    const v = /^codex-cli (\d+)\.(\d+)\.(\d+)\s*$/.exec(run(['--version']));
    if (!v) throw new Error(UNREADABLE);
    const got = v.slice(1).map(Number);
    const at = got.findIndex((n, i) => n !== MINIMUM[i]);
    if (at >= 0 && got[at] < MINIMUM[at]) throw new Error(TOO_OLD);
    const known = features(run(['features', 'list']));
    if (!known) throw new Error(UNREADABLE);
    const off = OFF.filter((n) => known.has(n)).flatMap((n) => ['--disable', n]);
    const after = features(run(['features', 'list', ...off])); // what is really on once they are switched off
    if (!after) throw new Error(UNREADABLE);
    if ([...after].some(([name, on]) => on && !SEEN_ON.includes(name))) throw new Error(TOO_NEW);
    checked = { key, off };
    return off;
  }

  function plan(b, opts) {
    if (!block) throw new Error(CANNOT_LOCK);
    const program = find(opts).path;
    if (!program) throw new Error(provider.missing);
    const runDir = realpathSync(mkdtempSync(join(tmpdir(), 'ownbuddy-codex-')));
    const cleanup = () => rmSync(runDir, { recursive: true, force: true });
    try {
      const [work, tmp, probe] = ['work-', 'tmp-', 'probe-'].map((n) => mkdtempSync(join(runDir, n)));
      signed(program);
      const codexHome = ownFolder(personHome());
      // The block first: everything Codex is asked, and the run itself, happens inside it.
      let lock;
      try { lock = block({ program, codexHome, runDir, dataDir: opts.dataDir, jobSearchDir: opts.jobSearchDir }); } catch { lock = null; }
      if (!lock?.wrap?.length || !lock.offline?.length) throw new Error(CANNOT_LOCK);
      const inside = (args, envOf, both) => ask(lock.offline[0], [...lock.offline.slice(1), program, ...args], envOf, both);
      const off = offList(program, probe, inside);
      const spawnEnv = environment(env, tmp, codexHome);
      let account;
      try { account = accountOf(inside([...STORE, 'login', 'status'], spawnEnv, true)); } catch { throw new Error(SIGNED_OUT); }
      if (account !== 'chatgpt') throw new Error(account === 'api-key' ? API_KEY : SIGNED_OUT);
      const argv = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never',
        '-c', 'web_search="disabled"', '-c', 'approval_policy="never"', '-c', 'cli_auth_credentials_store="file"', ...off, '-C', work, '-'];
      return { wrap: lock.wrap, argv, cwd: work, cleanup, env: spawnEnv, stdin: `${FIRST_LINE}\n\n${b.prompt}` };
    } catch (e) { cleanup(); throw e; }
  }

  const provider = Object.freeze({
    id: 'codex',
    label: 'Codex',
    can: Object.freeze(['text']),
    allows,
    refuses: 'Codex helps with some tasks. This one needs Claude for now.',
    maxPrompt: 100000,
    strict: true, // an answer counts only with a finished turn, and nothing it writes is logged while it runs
    blocked: BLOCKED,
    failed,
    find,
    // What sign in needs (../signin.mjs): the two commands, a new empty Codex folder for them, their clean environment, and
    // keep(), which moves the new sign in into Ownbuddy's own folder. Ownbuddy gives the commands no text.
    signIn: Object.freeze({
      login: Object.freeze([...STORE, 'login']), status: Object.freeze([...STORE, 'login', 'status']),
      folder: (program) => { signed(program); return signInFolder(personHome()); }, environment: (tmp, folder) => environment(env, tmp, folder), keep: (folder) => keepSignIn(personHome(), folder), clear: () => clearSignIns(personHome()),
    }),
    missing: 'Codex was not found on this Mac, or it lies inside a Codex folder, so nothing was sent.',
    notReady: (opts) => (!block ? CANNOT_LOCK : find(opts).path ? '' : provider.missing), // files only: starts nothing
    // How it stood at the last test or run: 'in', 'out', 'failed', 'unusable', 'untested'. Files only: starts nothing.
    account: ({ stateDir }) => {
      const last = readSettings(stateDir).codexCheck?.state;
      if (!block || ['old', 'new', 'no-lock', 'refused', 'stopped'].includes(last)) return 'unusable';
      if (last === 'signed-out' || !hasSignIn(personHome())) return 'out';
      return last === 'passed' ? 'in' : last === 'no-answer' ? 'failed' : 'untested';
    },
    plan,
    parseLine: parseCodexLine,
    hint: (run) => (run?.status === 'interrupted' ? { kind: 'interrupted', text: 'The run was interrupted when the server stopped. Start it again.' } : null),
  });
  return provider;
}
