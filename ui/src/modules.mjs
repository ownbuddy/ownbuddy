// Which parts of ownbuddy show in the UI. The choice is one key ("modules") in
// {DATA}/ui-state/settings.json. It changes what the UI shows only: no files of
// a turned-off part are touched. Writes go through writeSettings (state.mjs).
import { join } from 'node:path';
import { readSettings, writeSettings } from './run/claude.mjs';

export const MODULE_KEYS = Object.freeze(['career', 'learn', 'letters', 'reminders', 'expenses', 'people', 'notes']);
export const DEFAULT_MODULES = Object.freeze({
  career: true, learn: false, letters: false, reminders: false, expenses: false, people: false, notes: false,
});
export const ALL_ON = Object.freeze(Object.fromEntries(MODULE_KEYS.map((k) => [k, true])));
export const DESCRIPTIONS = Object.freeze({
  career: 'Find jobs, apply and follow up.',
  learn: 'Topics you study and the answers you saved.',
  letters: 'Letters and papers, and their deadlines.',
  reminders: 'One list of dates and deadlines.',
  expenses: 'What you spend, month by month.',
  people: 'Birthdays and contacts.',
  notes: 'Topics you talk about, their calls, and a handover for a new project.',
});

const stateDirOf = (dataDir) => join(dataDir, 'ui-state');
const anyOn = (m) => MODULE_KEYS.some((k) => m[k] === true);

// Always returns a full map of the six keys. Never throws, never makes the folder.
export function readModules(dataDir) {
  let raw;
  try { raw = readSettings(stateDirOf(dataDir)).modules; } catch { return { ...DEFAULT_MODULES }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_MODULES };
  const out = {};
  for (const k of MODULE_KEYS) out[k] = typeof raw[k] === 'boolean' ? raw[k] : DEFAULT_MODULES[k];
  return anyOn(out) ? out : { ...DEFAULT_MODULES };
}

// Changes one key. Turning off the last part that is on is refused.
export function setModule(dataDir, key, on) {
  if (!MODULE_KEYS.includes(key)) return { error: 'unknown' };
  // writeSettings throws (and writes nothing) if settings.json is there but unreadable. All synchronous, so no lock is needed.
  const next = { ...readModules(dataDir), [key]: on === true };
  if (!anyOn(next)) return { error: 'last' };
  writeSettings(stateDirOf(dataDir), { modules: next });
  return { ok: true, modules: next };
}

// Home and Project (any key not in the list) are always on.
// Does a reminder of this area (its Module column) still belong on Home? One of no tab stays with Reminders.
export const tabShown = (modules, area) => isOn(modules, String(area ?? '').toLowerCase());

export function isOn(modules, key) {
  if (!MODULE_KEYS.includes(key)) return true;
  return (modules ?? ALL_ON)[key] === true;
}
