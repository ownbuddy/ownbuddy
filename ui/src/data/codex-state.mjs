// What Settings knows about Codex, from files and the runs list only: drawing a page starts no program.
// The result of the last test is the "codexCheck" key of {DATA}/ui-state/settings.json: { state, detail, at }. It holds no
// word that Codex wrote. Also read here: the "ai" key, the choice that actions/ai-choice.mjs saves.
import { join } from 'node:path';
import { readSettings, writeSettings } from '../run/claude.mjs';
import { API_KEY, SIGNED_OUT, NETWORK, NO_NETWORK } from '../run/providers/codex.mjs';

// The parts a person may give to Codex, in the order of the page. Job hunt always stays with Claude.
export const AI_PARTS = Object.freeze(['learn', 'notes', 'letters', 'reminders', 'expenses', 'people']);
const AI_IDS = ['claude', 'codex', 'ollama'];
const KEY = 'codexCheck';

const stateDirOf = (dataDir) => join(dataDir, 'ui-state');

// Why a run of Codex failed, by the words of the adapter. These say that Codex cannot be used at all.
const CANNOT = [['old', /^This Codex is too old/], ['new', /^This Codex is newer/], ['no-lock', /^Ownbuddy cannot lock Codex/],
  ['refused', /^(This Codex is not signed|Ownbuddy could not read the version|The Ownbuddy folder for Codex)/]];

function resultOf(run) {
  const error = String(run.error ?? '');
  if (run.status === 'done') return run.cli === 'codex' ? { state: 'passed' } : null;
  if (run.status !== 'failed') return null; // a run that was cancelled or interrupted proved nothing
  if (error === SIGNED_OUT || error === API_KEY) return { state: 'signed-out' };
  const hit = CANNOT.find(([, words]) => words.test(error));
  if (hit) return { state: hit[0], detail: hit[0] === 'refused' ? error : '' };
  if (run.kind !== 'codex-check') return null; // another task can fail for its own reasons
  // no network, or no answer within the time limit: that says nothing about the person's plan
  if (error === NO_NETWORK || /^The run took too long/.test(error) || (/^Codex could not finish:/.test(error) && NETWORK.test(error))) return { state: 'offline' };
  return { state: /^Codex tried to use a tool/.test(error) ? 'stopped' : 'no-answer' };
}

// Called when a run settles. Never throws: a damaged settings file is left as it is.
export function recordCodexRun(dataDir, run, now = new Date()) {
  if (run?.ai !== 'codex') return;
  const result = resultOf(run);
  if (!result) return;
  try { writeSettings(stateDirOf(dataDir), { [KEY]: { detail: '', ...result, at: now.toISOString() } }); } catch { /* bookkeeping only */ }
}

// A new sign in: what the last test showed was about the one before.
export function forgetCodexCheck(stateDir) {
  try { if (Object.hasOwn(readSettings(stateDir), KEY)) writeSettings(stateDir, { [KEY]: undefined }); } catch { /* bookkeeping only */ }
}

export const testRunning = (ctx) => !!ctx.runs?.list().some((r) => r.kind === 'codex-check' && (r.status === 'queued' || r.status === 'running'));

// -> { state, detail, usable }. state: testing | missing | no-lock | old | new | refused | start | untested | ready |
// no-answer | stopped | offline. usable: it is set up and the last test passed, so it may be chosen.
export function codexState(ctx) {
  const facts = ctx.signIn.codexFacts();
  const saved = readSettings(stateDirOf(ctx.dataDir))[KEY];
  const last = typeof saved?.state === 'string' ? saved.state : '';
  const usable = facts.installed && facts.lockable && facts.signedIn && last === 'passed';
  const out = (state) => ({ state, detail: typeof saved?.detail === 'string' ? saved.detail : '', last, usable });
  if (testRunning(ctx)) return out('testing');
  if (!facts.installed) return out('missing');
  if (!facts.lockable) return out('no-lock');
  if (CANNOT.some(([state]) => state === last)) return out(last);
  if (!facts.signedIn || last === 'signed-out') return out('start');
  if (last === 'passed') return out('ready');
  return out(['no-answer', 'stopped', 'offline'].includes(last) ? last : 'untested');
}

// The saved choice for each part: { set, understood, parts: { learn: 'claude' | 'codex' | 'ollama', ... } }.
export function savedChoice(dataDir) {
  const settings = readSettings(stateDirOf(dataDir));
  const set = Object.hasOwn(settings, 'ai');
  const ai = settings.ai;
  const parts = Object.fromEntries(AI_PARTS.map((p) => [p, ai?.areas?.[p] ?? ai?.default ?? 'claude']));
  const understood = !set || (!!ai && typeof ai === 'object' && Object.values(parts).every((id) => AI_IDS.includes(id)));
  return { set, understood, parts: understood ? parts : Object.fromEntries(AI_PARTS.map((p) => [p, 'claude'])) };
}

// The AIs that do some of the work now: the choice for each part that is on, and Claude for Job hunt.
export function chosenAis(dataDir, modules) {
  const { parts } = savedChoice(dataDir);
  const ids = new Set(AI_PARTS.filter((p) => modules[p] !== false).map((p) => parts[p]));
  if (modules.career !== false) ids.add('claude');
  return ['claude', 'codex', 'ollama'].filter((id) => ids.has(id));
}
