// Follow-ups: what follow-ups.md says (the log, picked dates, cleared lines). The dates come from the career script. Read only.
import { careerFile } from '../files.mjs';
import { tables, clean, lowerKeys } from '../md.mjs';
import { findDate } from '../dates.mjs';

const PIN_ACTIVE = new Set(['applied', 'responded', 'assessment', 'interview', 'offer']);
// Lines are trimmed first, so the patterns start at the mark and need no leading \s*.
const PIN = /^[-*]\s+next\s+#(\d{1,6})\s+(\d{4}-\d{2}-\d{2})(?:\s*\(set\s+(\d{4}-\d{2}-\d{2})\))?/i;
const CLEARED = /^[-*]\s+cleared\s+#(\d{1,6})\s+(\d{4}-\d{2}-\d{2})/i;

// True when the status can have a follow-up or a pin (Applied to Offer).
export const isActiveStatus = (status) => PIN_ACTIVE.has(String(status ?? '').toLowerCase());

// null when there is no follow-ups file, else { log, pins, cleared, badDates, badPins }.
// badDates counts log rows skipped because their date could not be read. Table headers match in any case.
// A pin with no "(set ...)" uses its own date as its set date. A pin whose set date is impossible
// is skipped and counted in badPins.
export function readFollowUps(dataDir) {
  const text = careerFile(dataDir, 'follow-ups.md');
  if (text === null) return null;
  const t = tables(text).find((x) => x.headers.some((h) => ['appnum', 'date'].includes(h.trim().toLowerCase())));
  const log = [];
  let badDates = 0;
  for (const r0 of t ? t.rows : []) {
    const r = lowerKeys(r0);
    const date = findDate(r.date);
    if (!date) { badDates++; continue; }
    const n = /^\d{1,6}$/.test(String(r.appnum ?? '').trim()) ? Number(r.appnum) : null;
    log.push({ appNum: n, date, channel: clean(r.channel ?? ''), contact: clean(r.contact ?? ''), notes: clean(r.notes ?? '') });
  }
  const pins = [];
  const cleared = [];
  let badPins = 0;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const c = CLEARED.exec(line);
    if (c) {
      const d = findDate(c[2]);
      if (d) cleared.push({ appNum: Number(c[1]), date: d });
      continue;
    }
    const m = PIN.exec(line);
    if (!m) continue;
    const date = findDate(m[2]);
    if (!date) continue;
    const set = m[3] === undefined ? date : findDate(m[3]);
    if (!set) { badPins++; continue; }
    pins.push({ appNum: Number(m[1]), date, set });
  }
  return { log, pins, cleared, badDates, badPins };
}

// Latest pin per application: the last pin line in the file wins (as in the career scripts).
export function latestPins(pins) {
  const best = new Map();
  for (const p of pins) best.set(p.appNum, p);
  return best;
}

// The pin for one application and whether it is still in force.
// A pin is used up only by a log row dated strictly after its set date.
// Returns { pin, inForce } or null when there is no pin.
export function pinFor(fu, appNum) {
  const pin = latestPins(fu?.pins ?? []).get(appNum);
  if (!pin) return null;
  const logDates = (fu?.log ?? []).filter((l) => l.appNum === appNum).map((l) => l.date);
  return { pin, inForce: !logDates.some((d) => d > pin.set) };
}
