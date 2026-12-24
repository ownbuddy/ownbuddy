// The look of the app: 'classic' (today's) or 'route' (the new one). One key ("look") in {DATA}/ui-state/settings.json.
// Only a saved 'classic' keeps the classic look: nothing saved, an unknown value or an unreadable file mean the new one.
import { join } from 'node:path';
import { readSettings, writeSettings } from '../run/claude.mjs';

export const LOOKS = Object.freeze(['classic', 'route']);
const stateDirOf = (dataDir) => join(dataDir, 'ui-state');

export function readLook(dataDir) {
  try { return readSettings(stateDirOf(dataDir)).look === 'classic' ? 'classic' : 'route'; } catch { return 'route'; }
}

// Throws (and writes nothing) if settings.json is there but cannot be read.
export function setLook(dataDir, look) {
  writeSettings(stateDirOf(dataDir), { look });
}

// Got it on the one-time Home line about the new look. Kept next to "look"; writing either keeps the other.
export const lookNoticeSeen = (dataDir) => readSettings(stateDirOf(dataDir)).lookNoticeSeen === true;
export function setLookNoticeSeen(dataDir) {
  writeSettings(stateDirOf(dataDir), { lookNoticeSeen: true });
}
