// The words a page says about the AI that will do a task, or did it: its name, who receives the text, and Beta. With
// Claude every helper gives the words the pages always had, so those pages do not change. A choice that cannot be
// used gives a neutral name, never Claude's. app(): these are words of the app, not of the person.
import { html, app, badge } from './html.mjs';
import { here } from './phone/words.mjs';

const ai = (id, name, receiver, beta = false) => Object.freeze({ id, name: app(name), Name: app(name[0].toUpperCase() + name.slice(1)), receiver, beta });
const CLAUDE = ai('claude', 'Claude', 'Anthropic');
const KNOWN = { claude: CLAUDE, codex: ai('codex', 'Codex', 'OpenAI', true), copilot: ai('copilot', 'Copilot', 'GitHub', true), ollama: { ...ai('ollama', 'Ollama', '', true), get receiver() { return here('Ollama on this computer'); } } };
const CHOSEN = ai('', 'the AI you chose', '');

export const aiWords = (id) => (Object.hasOwn(KNOWN, id ?? '') ? KNOWN[id] : CHOSEN);
// The AI of a saved run. One from before there was a choice has none saved: it was Claude.
export const aiOfRun = (run) => (run?.ai === undefined ? CLAUDE : aiWords(run.ai));

// The AI a task of this kind would get now. params: only where they decide it (the form to fill).
export function aiOfTask(ctx, kind, params) {
  const r = ctx?.runs?.check?.(kind, params);
  if (r?.ai) return aiWords(r.ai.id);
  return r?.error ? CHOSEN : CLAUDE;
}

// A saved run of a task that uses no AI (ai: null, not in the lane of the AI runs) says nothing about who does the work.
const noAi = (r) => r.ai === null && r.lane !== 'claude';

// True when every one of these saved runs, and the current choice for each of these kinds, is Claude.
const PARTS = ['learn-ask', 'letter-ask', 'reminder-draft', 'expense-ask', 'people-ask', 'notes-ask'];
export const onlyClaude = (ctx, runs = [], kinds = PARTS) => runs.every((r) => noAi(r) || aiOfRun(r) === CLAUDE) && kinds.every((k) => aiOfTask(ctx, k) === CLAUDE);

// "Claude’s answer", also where the AI has no name of its own.
export const answerOf = (a) => (a === CHOSEN ? app('The answer of the AI you chose') : app(`${a.Name}’s answer`));

export const betaBadge = (a) => (a.beta ? html` ${badge('Beta', 'warn')}` : '');
// Said before something is sent, where Claude's pages say nothing about it.
export const goesTo = (a) => (a !== CLAUDE && a.receiver ? ` What you send goes to ${a.receiver}.` : '');
// Under a saved answer.
export const writtenBy = (a) => (a.beta ? html`<p class="note">Written by ${a.name}, Beta.</p>` : '');
