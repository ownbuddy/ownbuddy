// What the Getting ready checklist remembers, in one key (gettingReady) of {DATA}/ui-state/settings.json:
// the last Claude check, when the "You are ready" message was shown, and a hidden flag. A UI note, no personal data.
// Every write keeps all other keys. A settings file that cannot be read is left untouched (writeSettings refuses).
import { readSettings, writeSettings } from '../run/claude.mjs';
import { runErrorHint } from '../run/stream.mjs';

const KEY = 'gettingReady';
const STATES = ['ok', 'signed-out', 'failed'];
const iso = (d) => (d instanceof Date ? d : new Date(d ?? Date.now())).toISOString();
const firstLine = (s) => (String(s ?? '').split(/\r?\n/).find((l) => l.trim()) || '').trim().slice(0, 200);

// { claude: { state, at, detail } | null, readyShownAt: '', hidden: false }; anything odd is dropped.
export function readGettingReady(stateDir) {
  const g = readSettings(stateDir)[KEY];
  const c = g && typeof g === 'object' ? g.claude : null;
  const claude = c && typeof c === 'object' && STATES.includes(c.state)
    ? { state: c.state, at: typeof c.at === 'string' ? c.at : '', detail: firstLine(c.detail) }
    : null;
  return { claude, readyShownAt: typeof g?.readyShownAt === 'string' ? g.readyShownAt : '', hidden: g?.hidden === true };
}

// Writes the new value of the key; returns the new value, or null when the file could not be changed.
function update(stateDir, change) {
  try {
    const now = readGettingReady(stateDir);
    const next = change(now);
    if (!next) return null;
    writeSettings(stateDir, { [KEY]: next });
    return next;
  } catch { return null; }
}

// Called when a Claude run settles. run: { kind, cli, status, error }. hint: runErrorHint(run) (looked up when not given).
// A claude-check run sets ok, signed-out or failed (a missing program is not stored: the install item shows it).
// Any other Claude run that fails with the sign-in hint sets signed-out; one that ends done sets ok.
// Returns the stored claude entry, or null when nothing was written.
export function recordClaudeRun(stateDir, run, hint, now = new Date()) {
  if (!run || typeof run !== 'object') return null;
  const h = hint === undefined ? runErrorHint(run) : hint;
  const check = run.kind === 'claude-check';
  if (!check && run.cli !== 'claude') return null;
  let entry = null;
  if (run.status === 'done') entry = { state: 'ok', detail: '' };
  else if (run.status === 'failed' && h?.kind === 'auth') entry = { state: 'signed-out', detail: firstLine(run.error) };
  else if (run.status === 'failed' && check && h?.kind !== 'missing') entry = { state: 'failed', detail: firstLine(run.error) };
  if (!entry) return null;
  const out = update(stateDir, (g) => ({ ...g, claude: { ...entry, at: iso(now) } }));
  return out ? out.claude : null;
}

// True when this call is the first to show the ready message (it stores the time); false when it was shown before
// or when the note could not be saved (then nothing is shown, so the message never repeats).
export function markReadyShown(stateDir, now = new Date()) {
  if (readGettingReady(stateDir).readyShownAt) return false;
  return update(stateDir, (g) => ({ ...g, readyShownAt: iso(now) })) !== null;
}

// "Show Getting ready on Home again" in Settings.
export function showAgain(stateDir) {
  return update(stateDir, (g) => ({ ...g, readyShownAt: '', hidden: false })) !== null;
}
