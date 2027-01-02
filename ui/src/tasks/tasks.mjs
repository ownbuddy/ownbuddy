// The shared "Claude task" model: which tab a run belongs to, its plain state, the Ask router and the
// small store of the founder's decisions (a Needs you task that was applied or skipped). Pure, starts nothing.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createState } from '../state.mjs';
import { localToday } from '../dates.mjs';

// The Ask box router: tab -> its default run kind and up to 4 ready-made buttons. Free text goes to the default.
export const ASK_ROUTES = Object.freeze({
  reminders: Object.freeze({
    href: '/reminders',
    kind: 'reminder-draft',
    presets: Object.freeze([Object.freeze({ id: 'add-reminder', label: 'Add a reminder from my words', kind: 'reminder-draft' })]),
  }),
  // Said or typed about one interview, on Next up or on a job's page. No ready-made buttons.
  interview: Object.freeze({ href: '/career', kind: 'interview-draft', presets: Object.freeze([]) }),
});

// routeAsk({ tab, preset, text, n }) -> (n: the job of the page, for an interview) { kind, params, href } or { error: 'pick-tab' | 'empty', href }.
// The page's own word for why nothing was asked. It goes before a "#part", or the page never sees it.
export function askHref(href, ask) {
  const [path, part] = href.split('#');
  return `${path}${path.includes('?') ? '&' : '?'}ask=${ask}${part ? `#${part}` : ''}`;
}

export function routeAsk({ tab, preset, text, n } = {}) {
  const r = Object.hasOwn(ASK_ROUTES, String(tab)) ? ASK_ROUTES[tab] : null;
  if (!r) return { error: 'pick-tab', href: '/tasks' };
  // An interview asked from a job's page goes back there, also when nothing was asked.
  const job = String(tab) === 'interview' && /^[1-9]\d{0,5}$/.test(String(n ?? '')) ? Number(n) : null;
  const href = job ? `/career/applications/${job}#interview-date` : r.href;
  const words = String(text ?? '').trim().slice(0, 1000);
  if (!words) return { error: 'empty', href };
  const p = preset ? r.presets.find((x) => x.id === preset) : null;
  if (preset && !p) return { error: 'pick-tab', href: '/tasks' };
  const kind = p ? p.kind : r.kind;
  if (job && kind === 'interview-draft') return { kind, params: { text: words, n: job }, href };
  return { kind, params: { text: words }, href: r.href };
}

const TAB_OF_KIND = { 'reminder-draft': 'reminders', 'morning-brief': 'reminders', 'interview-draft': 'career', 'notes-transcribe': 'notes', 'notes-summary': 'notes', 'letter-read': 'letters', 'expense-ask': 'expenses', 'letter-ask': 'letters', 'notes-ask': 'notes', 'notes-sum': 'notes', 'people-ask': 'people', 'learn-ask': 'learn', 'setup-claude': 'home', backup: 'home', restore: 'home' };
export const tabOf = (run) => TAB_OF_KIND[run?.kind] ?? 'career';

// The kinds whose finished result waits for the person's Save (or Yes) before anything is written.
export const SAVE_KINDS = Object.freeze(['people-ask', 'learn-ask', 'expense-ask', 'reminder-draft', 'interview-draft', 'letter-read', 'notes-sum', 'interview-prep', 'outreach-draft', 'offer-help']);

// Needs you: a finished run whose result waits for a yes (a proposal not yet applied, a reminder draft or a letter to save), not skipped.
export function needsYou(run, decisions = {}) {
  if (!run || run.status !== 'done' || decisions[run.id]) return false;
  if (run.params?.bulk) return false; // a pasted list's score waits on its own Review page, not in Needs you
  if (SAVE_KINDS.includes(run.kind)) return true; // a draft waits for Save (letters, notes, job hunt helpers) or Yes (reminders)
  return !!(run.hasProposal && !run.appliedLogId);
}

// The kinds a person can also fill in by hand when the AI could not.
export const DRAFT_KINDS = Object.freeze(['reminder-draft', 'interview-draft']);

// The plain state a card shows: waiting, working, needs-you, done, failed, stopped.
export function stateOf(run, decisions = {}) {
  if (!run) return 'failed';
  if (run.status === 'queued') return 'waiting';
  if (run.status === 'running') return 'working';
  if (run.status === 'done') return needsYou(run, decisions) ? 'needs-you' : 'done';
  if (DRAFT_KINDS.includes(run.kind) && decisions[run.id] === 'applied') return 'done'; // it gave no draft, and was saved by hand
  if (run.status === 'cancelled') return 'stopped';
  return 'failed'; // failed, interrupted
}

// Steps of a page that the page itself shows while it waits (Speak turns voice into text, Claude fills a form, the tests on
// Settings): never a task.
export const HIDDEN_KINDS = new Set(['speak-transcribe', 'form-fill', 'codex-check', 'copilot-check', 'ollama-look', 'ollama-check']);
// A weekly backup that did not work is one line on Home and on the Backups page, not a task a day.
const quietFailure = (r) => r?.kind === 'backup' && r.params?.by === 'weekly' && ['failed', 'interrupted', 'cancelled'].includes(r.status);
export const shown = (runs = []) => runs.filter((r) => !HIDDEN_KINDS.has(r?.kind) && !quietFailure(r));

// The badge on the header icon: waiting, working and needs you.
export function trayCount(runs = [], decisions = {}) {
  return shown(runs).filter((r) => ['waiting', 'working', 'needs-you'].includes(stateOf(r, decisions))).length;
}

// Groups for the /tasks page, newest first inside each. tab: only that tab's tasks when given.
export function groupTasks(runs = [], decisions = {}, { today = localToday(), tab = '' } = {}) {
  const g = { needs: [], working: [], today: [], earlier: [] };
  for (const r of shown(runs)) {
    if (tab && tabOf(r) !== tab) continue;
    const s = stateOf(r, decisions);
    if (s === 'needs-you') g.needs.push(r);
    else if (s === 'waiting' || s === 'working') g.working.push(r);
    else {
      const at = r.endedAt || r.createdAt;
      const day = at ? localToday(new Date(at)) : '';
      (day === today ? g.today : g.earlier).push(r);
    }
  }
  return g;
}

// The decisions store: {DATA}/ui-state/tasks.json, { "<run id>": "applied" | "skipped" }. Reading never makes the folder.
const FILE = 'tasks.json';
export function createDecisions(stateDir) {
  const read = () => {
    if (!stateDir || !existsSync(join(stateDir, FILE))) return {};
    try { const v = JSON.parse(createState(stateDir).readText(FILE) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
  };
  return {
    all: read,
    set(runId, value) {
      const next = { ...read(), [runId]: value };
      const keys = Object.keys(next).sort().slice(-20000); // one short line each; a forgotten answer would ask for you again
      createState(stateDir).writeAtomic(FILE, `${JSON.stringify(Object.fromEntries(keys.map((k) => [k, next[k]])), null, 2)}\n`);
    },
  };
}
