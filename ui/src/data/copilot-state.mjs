// What Settings knows about Copilot, from files and the runs list only: drawing a page starts no program.
// The result of the last test is the "copilotCheck" key of {DATA}/ui-state/settings.json: { state, detail, program, at }.
// program names the program file that was tested: when that file changes, Copilot counts as not tested again. No word that
// Copilot wrote is kept.
import { join } from 'node:path';
import { readSettings, writeSettings } from '../run/claude.mjs';
import * as words from '../run/providers/copilot-words.mjs';

const KEY = 'copilotCheck';
const stateDirOf = (dataDir) => join(dataDir, 'ui-state');
const BY_WORDS = { [words.SIGNED_OUT]: 'signed-out', [words.REJECTED]: 'signed-out', [words.TOO_OLD]: 'old', [words.TOO_NEW]: 'new', [words.CANNOT_LOCK]: 'no-lock' };
const REFUSED = [words.UNSIGNED, words.NOT_SAFE];
const BY_TEST = { [words.LIMIT]: 'limit', [words.NO_NETWORK]: 'offline', [words.STOPPED]: 'stopped' };

function resultOf(run) {
  const error = String(run.error ?? '');
  if (run.status === 'done') return run.cli === 'copilot' ? { state: 'passed' } : null;
  if (run.status !== 'failed') return null; // a run that was cancelled or interrupted proved nothing
  if (Object.hasOwn(BY_WORDS, error)) return { state: BY_WORDS[error] };
  if (REFUSED.includes(error)) return { state: 'refused', detail: error };
  if (run.kind !== 'copilot-check') return null; // another task can fail for its own reasons
  if (error === words.NO_SPACE) return { state: 'refused', detail: error };
  if (/^The run took too long/.test(error)) return { state: 'offline' };
  return { state: Object.hasOwn(BY_TEST, error) ? BY_TEST[error] : 'no-answer' };
}

function write(stateDir, value) {
  try { writeSettings(stateDir, { [KEY]: value }); } catch { /* bookkeeping only */ }
}

// Called when a run settles. Never throws. program: the program file the run was planned with.
export function recordCopilotRun(dataDir, run, program = '', now = new Date()) {
  if (run?.ai !== 'copilot') return;
  const result = resultOf(run);
  if (result) write(stateDirOf(dataDir), { detail: '', ...result, program, at: now.toISOString() });
}

// A new sign in: what the last test showed was about the one before.
export function forgetCopilotCheck(stateDir) {
  try { if (Object.hasOwn(readSettings(stateDir), KEY)) write(stateDir, undefined); } catch { /* bookkeeping only */ }
}
export const noteSignedOut = (stateDir, program) => write(stateDir, { state: 'signed-out', detail: '', program, at: new Date().toISOString() });

export const copilotTestRunning = (ctx) => !!ctx.runs?.list().some((r) => r.kind === 'copilot-check' && (r.status === 'queued' || r.status === 'running'));
const signingIn = (ctx) => { const s = ctx.signIn.get(); return s.ai === 'copilot' && ['waiting', 'confirming'].includes(s.phase); };

// -> { state, detail, last, signedIn, usable }. state: testing | signing | missing | no-lock | old | new | refused | start |
// untested | ready | no-answer | limit | stopped | offline. usable: set up and the last test passed, so it may be chosen.
export function copilotState(ctx) {
  const facts = ctx.signIn.copilotFacts();
  const saved = readSettings(stateDirOf(ctx.dataDir))[KEY];
  const last = typeof saved?.state === 'string' && saved.program === facts.program ? saved.state : '';
  const usable = facts.installed && facts.version === 'ok' && facts.lockable && facts.signedIn && last === 'passed';
  const out = (state) => ({ state, detail: typeof saved?.detail === 'string' ? saved.detail : '', last, signedIn: facts.signedIn, usable });
  if (copilotTestRunning(ctx)) return out('testing');
  if (signingIn(ctx)) return out('signing');
  if (!facts.installed) return out('missing');
  if (!facts.lockable) return out('no-lock');
  if (facts.version !== 'ok') return out(facts.version);
  if (['old', 'new', 'no-lock', 'refused'].includes(last)) return out(last);
  if (!facts.signedIn || last === 'signed-out') return out('start');
  if (last === 'passed') return out('ready');
  return out(['no-answer', 'limit', 'stopped', 'offline'].includes(last) ? last : 'untested');
}
