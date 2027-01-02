// Which AI does a run, and whether it may. The choice is the "ai" key of {DATA}/ui-state/settings.json:
//   { "default": "claude", "areas": { "letters": "..." }, "ollamaModel": "name:tag" }
// No key means Claude and nothing is written here. A key that cannot be understood (and, once there is a second AI, a
// settings file that is not a JSON object) refuses the run: never Claude instead,
// because the person may have chosen another AI to keep that text away from it. The AI is fixed when a run is started and
// saved with it (run.ai). Only an AI of the registry can ever be used: a request or a settings file gives a name at most.
import { REGISTRY } from './providers/index.mjs';
import { scopeName } from './claude-args.mjs';
import { homedir } from 'node:os';
import { createState } from '../state.mjs';
import { hasSignIn } from './codex-home.mjs';
import { hasSignIn as hasCopilotSignIn } from './copilot-home.mjs';
import { FILL_FORMS } from '../data/fill-forms.mjs';
import { TEXT_EXT } from '../data/letters-files.mjs';

export const AREAS = Object.freeze({
  career: ['evaluate', 'pdf', 'cover', 'research', 'cv-ingest', 'cv-rewrite', 'ai-search', 'apply-prefill', 'assistant', 'company-ideas',
    'interview-draft', 'interview-prep', 'offer-help', 'outreach-draft', 'pitch-research', 'pitch-write', 'profile-update', 'project-read', 'search-advice', 'training-check'],
  learn: ['learn-ask'],
  letters: ['letter-read', 'letter-ask'],
  reminders: ['reminder-draft'],
  expenses: ['expense-ask'],
  people: ['people-ask'],
  notes: ['notes-summary', 'notes-ask', 'notes-sum'],
});
export const ALWAYS_CLAUDE = Object.freeze(['claude-check']); // it checks the Claude sign in, and sends nothing personal
export const ALWAYS_CODEX = Object.freeze(['codex-check']); // the same for Codex
export const ALWAYS_COPILOT = Object.freeze(['copilot-check']); // the same for Copilot
export const ALWAYS_OLLAMA = Object.freeze(['ollama-look', 'ollama-check']); // which models are here, and the test of one
// kind -> the AI it always gets, whatever the person chose: the tests of each AI.
const ALWAYS = Object.freeze(Object.fromEntries([...ALWAYS_CLAUDE.map((k) => [k, 'claude']), ...ALWAYS_CODEX.map((k) => [k, 'codex']), ...ALWAYS_COPILOT.map((k) => [k, 'copilot']), ...ALWAYS_OLLAMA.map((k) => [k, 'ollama'])]));
export const BY_FORM = Object.freeze(['form-fill']); // the area is the part that owns the form
export const NEXT_STEP = { 'notes-transcribe': 'notes-summary' }; // no AI itself, but it starts one: fixed already now
const GOES_ON_FROM = { // kind -> [the param naming the earlier run, its kind]
  'pitch-write': ['research', 'pitch-research'], pdf: ['fixRun', 'pdf'], cover: ['fixRun', 'cover'], evaluate: ['postingRun', 'evaluate'],
};

export function areaOf(kind, params) {
  if (BY_FORM.includes(kind)) return FILL_FORMS[String(params?.form ?? '')]?.module;
  return Object.keys(AREAS).find((a) => AREAS[a].includes(kind));
}

// What a run needs, from what the kind returned: 'web', 'text' or 'files'.
export function needOf(b) {
  const scope = scopeName(b.scope);
  if (scope === 'networkReadOnly') return 'web';
  return scope === 'noTools' || b.pack ? 'text' : 'files';
}

// The same answer before a run is built, from the kind and the params it would get: a page asks before it takes a file or
// shows a confirm page. A kind with a pack list reads nothing itself. The gate below still decides.
const WEB = ['ai-search', 'company-ideas', 'pitch-research', 'project-read', 'research', 'training-check'];
const FILES = ['apply-prefill', 'assistant', 'cover', 'cv-rewrite', 'evaluate', 'interview-prep', 'offer-help', 'outreach-draft', 'pdf', 'pitch-write', 'profile-update', 'search-advice'];
// A kind marked pack: true on its definition hands its files to the packer, so text is all it needs from the AI.
const FROM_FILE = { // only with a file the AI has to open itself
  'letter-read': (p) => typeof p.text !== 'string' && !!p.upload && !TEXT_EXT.includes(String(p.ext)),
  'cv-ingest': (p) => String(p.input?.file ?? '').endsWith('.pdf'),
  'expense-ask': (p) => p.mode !== 'message' && !!p.receipts?.length,
};
export function needFor(kind, params, def) {
  if (WEB.includes(kind)) return 'web';
  if (def?.pack) return 'text';
  return FILES.includes(kind) || FROM_FILE[kind]?.(params ?? {}) ? 'files' : 'text';
}

const UNDERSTOOD = 'Your choice of AI in settings.json could not be understood, so nothing was sent to any AI. Check the "ai" entry in settings.json in the ui-state folder, then try again.';
const UNREADABLE = 'Your settings file could not be read, so Ownbuddy does not know which AI you chose and sent nothing. Check that settings.json in the ui-state folder is a normal file that can be read, then try again.';
// With a second AI the app has a way out of its own (Settings), so the sentences name it.
const UNDERSTOOD_SEVERAL = 'Your choice of AI in settings.json could not be understood, so nothing was sent to any AI. Open Settings, AI, to fix it.';
const UNREADABLE_SEVERAL = 'Your settings file could not be read, so Ownbuddy does not know which AI you chose and sent nothing. Open Settings, AI, to fix it.';
const GONE = 'The AI chosen for this task is not available in this Ownbuddy, so nothing was sent to any AI. Start the task again from its own page.';
const NO_AREA = 'Ownbuddy does not know which part this task belongs to, so it cannot tell which AI you chose for it and sent nothing to any AI.';
const NEEDS = { web: 'to search the web', files: 'to open files on this computer', text: 'to answer in text' };
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Could the person have chosen Codex or Ollama, when the file cannot say? Files only: its name in the raw text, a sign in in
// Ownbuddy's own Codex folder, a saved run that Ollama did, or a model that passed its test. A person with none of these never chose one.
// Copilot counts the same way (its name, or a sign in in Ownbuddy's own folder), but only while it is in the registry.
function mayBeOther(text, all, usedOllama) {
  const raw = String(text ?? '').replace(/\0/g, '').toLowerCase();
  if (raw.includes('codex') || raw.includes('ollama') || usedOllama()) return true;
  if (all.copilot && (raw.includes('copilot') || hasCopilotSignIn(homedir()))) return true;
  const home = all.codex?.signIn?.environment('', '').HOME;
  return !!home && hasSignIn(home);
}

// The "ai" value of the settings: { ai } (undefined when there is none) or { error }. Never writes.
// A file that cannot be read or is not a JSON object: with Claude alone it changes nothing (unless it names "ai"). With
// more than one AI it stops the task only when another one may have been chosen; else Claude does it.
function readAi(stateDir, all, usedOllama) {
  const several = Object.keys(all).length > 1;
  const understood = several ? UNDERSTOOD_SEVERAL : UNDERSTOOD;
  let text;
  try { text = createState(stateDir).readText('settings.json'); } catch { return several && mayBeOther(null, all, usedOllama) ? { error: UNREADABLE_SEVERAL } : {}; }
  if (text === null) return {};
  try {
    const v = JSON.parse(text);
    if (isMap(v)) {
      if (Object.keys(v).some((k) => k !== 'ai' && k.toLowerCase() === 'ai')) return { error: understood };
      return Object.hasOwn(v, 'ai') ? { ai: v.ai, set: true } : {};
    }
  } catch { /* a damaged file: below */ }
  return (several ? mayBeOther(text, all, usedOllama) : text.includes('"ai"')) ? { error: understood } : {};
}

// Does this run keep its AI for what comes after it? Not one that was refused before anything was sent, unless an earlier
// run stands behind it (run.inherited): then that run's text is in this one too.
const holds = (r) => !!r && (!r.unsent || !!r.inherited);

// createAiChoice({ stateDir, providers, runs: { get, all } }). providers: more AIs, registry: another
// system's registry, both only from the program that builds the manager (tests).
export function createAiChoice({ stateDir, providers, registry = REGISTRY, runs }) {
  const all = Object.freeze({ ...registry, ...providers, claude: registry.claude }); // Claude cannot be replaced
  const known = (id) => typeof id === 'string' && Object.hasOwn(all, id);
  const usedOllama = () => runs.all().some((r) => r.ai === 'ollama' && r.kind !== 'ollama-look' && (r.kind !== 'ollama-check' || r.status === 'done'));
  const refused = new Map(); // id of a chained run -> why it may not start

  function choose(area) {
    const { ai, set, error } = stateDir ? readAi(stateDir, all, usedOllama) : {};
    if (error) return { error };
    if (!set) return { id: 'claude' };
    const fine = isMap(ai)
      && Object.keys(ai).every((k) => ['default', 'areas', 'ollamaModel'].includes(k))
      && (ai.default === undefined || known(ai.default))
      && (ai.ollamaModel === undefined || typeof ai.ollamaModel === 'string')
      && (ai.areas === undefined || (isMap(ai.areas) && Object.entries(ai.areas).every(([a, id]) => Object.hasOwn(AREAS, a) && known(id))));
    if (!fine) return { error: Object.keys(all).length > 1 ? UNDERSTOOD_SEVERAL : UNDERSTOOD };
    if (!area) return { error: NO_AREA };
    return { id: ai.areas?.[area] ?? ai.default ?? 'claude' };
  }

  // The AI of the earlier run this one goes on from, when the params name one of the right kind.
  function earlier(kind, params) {
    if (!Object.hasOwn(GOES_ON_FROM, kind) || ((kind === 'pdf' || kind === 'cover') && !params?.fixKind)) return null;
    const [name, want] = GOES_ON_FROM[kind];
    const source = runs.get(String(params?.[name] ?? ''));
    return source?.kind === want && holds(source) ? source.ai : null;
  }

  const cannot = (ai, need) => `${ai.label} cannot do this task, because the task needs ${NEEDS[need]}. ${Object.values(all).filter((p) => p.can.includes(need)).map((p) => p.label).join(' or ')} can.`;

  // Why this AI may not do this task, or ''. Some AIs have a list of tasks they may do, whatever a task needs.
  const unfit = (ai, need, kind, params) => {
    if (!ai.can.includes(need)) return cannot(ai, need);
    return ai.allows && !ai.allows(kind, params) ? ai.refuses : '';
  };

  return {
    // Is a task refused now because the settings file cannot be read or understood? Settings then offers a way out.
    trouble: () => !!choose('learn').error,
    // Before anything is made: { ai } the adapter the task would get, { error } when it cannot be used for it, {} when the
    // task uses no AI. Changes nothing.
    check(kind, params, from, def) {
      if (def?.lane !== 'claude') return {};
      if (Object.hasOwn(ALWAYS, kind)) return known(ALWAYS[kind]) ? { ai: all[ALWAYS[kind]] } : { error: GONE };
      let id = this.kept(from)?.ai || earlier(kind, params);
      if (!id) {
        const chosen = choose(areaOf(kind, params));
        if (chosen.error) return { error: chosen.error };
        id = chosen.id;
      }
      if (!known(id)) return { error: GONE };
      const error = unfit(all[id], needFor(kind, params, def), kind, params);
      return error ? { ai: all[id], error } : { ai: all[id] };
    },
    // The AI a task of this kind would get now, to save on a job or a list. '' when the choice cannot be used.
    current: (kind) => choose(areaOf(kind)).id ?? '',
    // What start() is told to keep: { after: id } takes the AI from the manager's own record of that earlier run (a
    // follow-up or "Try again"); { ai } is the one saved on a job or list: undefined on one from before there was a choice,
    // so Claude; '' when the choice could not be used. Null when there is none: the current choice, which may refuse.
    // After a chat message it is the chat's newest run that holds its AI, whichever message is named.
    kept(from) {
      let source = from?.after ? runs.get(String(from.after)) : null;
      const chat = source?.kind === 'assistant' ? source.params?.chatId : null;
      if (chat) source = runs.all().filter((r) => r.kind === 'assistant' && r.params?.chatId === chat && holds(r)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
      const old = !!from && Object.hasOwn(from, 'ai') && from.ai === undefined;
      const id = from?.after ? (holds(source) ? source.ai : null) : old ? 'claude' : from?.ai;
      return id ? { ai: id } : null;
    },
    // Fixes run.ai at the start. parent: { ai } of the run that chains to this one, or what kept() gave. Returns '' or why the run must not be made;
    // a chained run is always made, so the person sees why it did not go on.
    fix(run, def, params, parent) {
      if (def.lane !== 'claude' && !Object.hasOwn(NEXT_STEP, run.kind)) return '';
      if (Object.hasOwn(ALWAYS, run.kind)) { run.ai = ALWAYS[run.kind]; return ''; }
      const kept = parent?.ai || earlier(run.kind, params);
      if (kept) { run.ai = kept; run.inherited = true; return ''; }
      const { id, error } = choose(areaOf(NEXT_STEP[run.kind] ?? run.kind, params));
      run.ai = id ?? null;
      if (!error || def.lane !== 'claude') return ''; // a step without AI is never refused
      if (!parent) return error;
      refused.set(run.id, error);
      return '';
    },
    // Just before the start: { ai } the adapter, or { error }.
    gate(run, b, def) {
      if (refused.has(run.id)) return { error: refused.get(run.id) };
      if (!known(run.ai)) return { error: GONE };
      const ai = all[run.ai];
      const error = unfit(ai, needOf(b), run.kind, run.params);
      return error ? { error } : { ai };
    },
    // The adapter that reads this run's output and explains its failure.
    of: (run) => (known(run?.ai) ? all[run.ai] : all.claude),
  };
}
