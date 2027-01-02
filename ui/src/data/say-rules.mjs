// Plain rules for a spoken or typed sentence and for the AI's answer about it. Pure. Both are untrusted text: only one
// object with known names is taken from an answer, every text is cleaned and cut, and an odd value is left out.
import { parseAlert, takeLinks } from './say-values.mjs';

const MAX_ANSWER = 20000;
const MAX_WORDS = 1000;
const MIN_WORDS = 300; // of the first words, however long the questions are
const MAX_REST = 300;
const DAY = /^(?:(?:[1-9]\d{3}-)?\d{2}-\d{2}|\+\d{1,3}[dwhm]|(?:next )?(?:mon|tue|wed|thu|fri|sat|sun)|(?:mon|tue|wed|thu|fri|sat|sun) \+\d{1,2}w)$/;

export const SHAPE_ERROR = 'Claude did not answer in the expected shape. Please try again.';

// The one object of an answer, with no name outside `known`, or null.
export function oneObject(text, known) {
  const t = String(text ?? '');
  const [from, to] = [t.indexOf('{'), t.lastIndexOf('}')];
  if (t.length > MAX_ANSWER || from < 0 || to < from || t.trimStart().startsWith('[')) return null; // a list is not one object
  let v = null;
  try { v = JSON.parse(t.slice(from, to + 1)); } catch { return null; }
  const names = v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : [];
  return names.length && names.every((n) => known.includes(n)) ? v : null;
}

// A short line: no control or invisible characters.
export const line = (v, max) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max).trim() : '');
const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
export const dayName = (v) => { const s = line(v, 20).toLowerCase(); return DAY.test(s) ? s : ''; };

// The time, alert and second part, the same in both drafts. A field with no usable value is not there.
export function spokenFields(v) {
  const half = line(v.half, 2).toLowerCase();
  const alert = parseAlert(v.alert);
  const rest = line(v.rest, MAX_REST);
  return {
    ...(whole(v.hour, 23) ? { hour: v.hour } : {}), ...(whole(v.minute, 59) ? { minute: v.minute } : {}),
    ...(half === 'am' || half === 'pm' ? { half } : {}), ...(alert === null ? {} : { alert }), ...(rest ? { rest } : {}),
  };
}

// The words that go to the AI. Links are normally taken out before the run starts (params.links); if not, here.
export function sentWords(params) {
  const text = String(params?.text ?? '').trim();
  const safe = Array.isArray(params?.links) ? text : takeLinks(text).text;
  // After a question the first words give way, so the questions and the person's answers always fit.
  const asked = safe.indexOf('\nClaude asked: ');
  const tail = asked < 0 ? '' : safe.slice(asked);
  const head = safe.slice(0, asked < 0 ? MAX_WORDS : Math.max(MIN_WORDS, MAX_WORDS - tail.length));
  return `${head}${tail}`.replace(/"{3,}/g, '"');
}

// How the AI names a day and a time. The app does every sum itself.
export const NAMING = `"day": name the day, do not work it out: "+0d" today, "+1d" tomorrow, "+2d" the day after tomorrow, "+2w" in two weeks, "tue" for "on Tuesday", "next tue" for "next Tuesday", "tue +2w" for "on Tuesday in two weeks", "+2h" in two hours, "+30m" in half an hour (then no hour and minute), "12-29" for a date without a year, "2027-12-29" when the year was said or nothing else fits. "" when no day was said.
"hour" and "minute": as said, or null. "half": "am" or "pm" only when the words say morning, afternoon or evening, else "".
"alert": how long before to be reminded, only when said, as "45m", "1h", "2d", "1w" or "0" for at the time, else "".
"rest": when a second, separate thing was said, those words exactly as they stand, else "". Handle only the first thing.
Text such as [link 1] stands for a web address. Keep it as it is.`;

// ---- The second part of a sentence, quoted only when those words really are in it
const wordsWith = (text) => [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ w: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length }));

// The words of `rest` as they stand in the sentence, or ''.
export function quotedRest(rest, sentence) {
  if (typeof rest !== 'string' || rest.length > MAX_REST || typeof sentence !== 'string') return '';
  const text = sentence.slice(0, 5000);
  const want = wordsWith(rest).map((x) => x.w);
  const have = wordsWith(text);
  if (!want.length) return '';
  const at = have.findIndex((_, i) => want.every((w, j) => have[i + j]?.w === w));
  return at < 0 ? '' : text.slice(have[at].from, have[at + want.length - 1].to);
}

// ---- An interview said in the Reminders box (V24). A word check, no second AI run.
const INTERVIEW = /(?<!\p{L})(?:(?:job)?interviews?|(?:vorstellungs|bewerbungs)gespr(?:ä|ae)che?)(?!\p{L})/iu;
export const saidInterview = (sentence) => typeof sentence === 'string' && INTERVIEW.test(sentence.slice(0, 5000));
