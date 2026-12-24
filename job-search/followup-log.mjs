#!/usr/bin/env node
/**
 * followup-log.mjs — record a sent follow-up, or snooze the next one.
 *
 * WHY: nothing on the command line could log a follow-up that was SENT, and
 * pins could only be set by importing code. The web UI must not write data
 * files itself, so this is the one small writer it calls.
 *
 * Usage:
 *   node followup-log.mjs log <appNum> [--date YYYY-MM-DD] [--channel Email|LinkedIn|Phone|Other]
 *                         [--contact=TEXT] [--note=TEXT] [--dry-run] [--json]
 *   node followup-log.mjs snooze <appNum> --to YYYY-MM-DD [--dry-run] [--json]
 *   node followup-log.mjs remove <num> [--dry-run] [--json]
 *   node followup-log.mjs clear <appNum> [--dry-run] [--json]
 *
 * clear   drops the pinned next-date lines of ONE application (`- next #<appNum> ...`), so the cadence
 *         default applies again. Every other line is kept byte for byte, a .bak copy is kept, and the
 *         write is atomic under the same lock. Logged table rows are never touched.
 * remove  drops ONE logged table row of follow-ups.md by its own `num` (mistake
 *         correction). Every other line is kept byte for byte, a .bak copy of the
 *         file is kept, and the write is atomic under the same lock. Bullet lines
 *         and pins carry no num and cannot be removed.
 * log     appends one table row to follow-ups.md, in the exact format
 *         followup-cadence.mjs parses. Company and role come from the tracker.
 * snooze  appends one pin line `- next #<appNum> <date> (set <today>)`. It never
 *         removes older pin lines (the last pin wins), so nothing is deleted.
 *
 * Only ever adds lines. Runs under the follow-ups lock. --dry-run takes no lock
 * and writes nothing. Contact and note text are never printed; --json reports
 * only their lengths.
 *
 * Exit codes: 0 done, 1 usage or validation, 2 row not found, 3 shared number,
 * 4 lock timeout.
 */

import { readFileSync, existsSync, mkdirSync, copyFileSync } from 'fs';
import { dirname } from 'path';
import { localToday } from './lib/local-today.mjs';
import { writeFileAtomic } from './tracker-utils.mjs';
import { resolveColumns, parseTrackerRow } from './tracker-parse.mjs';
import { parseFollowups } from './followup-cadence.mjs';
import { getJobSearchRoot, resolveTrackerPath } from './path-resolver.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import {
  withFollowupsLock,
  resolveFollowupsPath,
  isValidCalendarDate,
  formatPinLine,
} from './followup-seed.mjs';

const CHANNELS = ['Email', 'LinkedIn', 'Phone', 'Other'];
const MAX_CONTACT = 120;
const MAX_NOTE = 500;
const HEADER = '| num | appNum | date | company | role | channel | contact | notes |';
const SEPARATOR = '|---|---|---|---|---|---|---|---|';

const USAGE = `Usage:
  node followup-log.mjs log <appNum> [--date YYYY-MM-DD] [--channel Email|LinkedIn|Phone|Other]
                        [--contact=TEXT] [--note=TEXT] [--dry-run] [--json]
  node followup-log.mjs snooze <appNum> --to YYYY-MM-DD [--dry-run] [--json]
  node followup-log.mjs remove <num> [--dry-run] [--json]
  node followup-log.mjs clear <appNum> [--dry-run] [--json]

  clear    drop the pinned next date of one application (keeps a .bak copy)
  remove   drop one logged follow-up row by its num (keeps a .bak copy)
  log      record that a follow-up was sent (appends a row to follow-ups.md)
  snooze   move the next follow-up date (appends a pin line, removes nothing)
  --dry-run  compute and print, write nothing
  --json     machine-readable output
  --help, -h print this and exit`;

const EXIT = { USAGE: 1, VALIDATION: 1, NOT_FOUND: 2, SHARED_NUMBER: 3, LOCK_TIMEOUT: 4 };

class LogError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function clean(text) {
  return String(text ?? '').replace(/\r\n|\r|\n/g, ' ').replace(/\|/g, '/').trim();
}

function parseArgs(argv) {
  const o = { help: false, json: false, dryRun: false, command: null, appNum: null,
    date: null, channel: null, contact: '', note: '', to: null };
  const positionals = [];
  const valued = new Set(['--date', '--channel', '--to', '--contact', '--note']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--json') o.json = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq === -1 ? a : a.slice(0, eq);
      if (!valued.has(name)) throw new LogError('USAGE', `Unknown flag: ${name}`);
      let val;
      if (eq !== -1) val = a.slice(eq + 1);
      else {
        // `--contact` and `--note` may take any next word, even one starting with a dash.
        if (i + 1 >= argv.length) throw new LogError('USAGE', `${name} requires a value`);
        val = argv[++i];
      }
      o[name.slice(2)] = val;
    } else positionals.push(a);
  }
  if (o.help) return o;
  const [command, raw, ...rest] = positionals;
  if (!['log', 'snooze', 'remove', 'clear'].includes(command)) throw new LogError('USAGE', 'First argument must be log, snooze, remove or clear');
  if (raw === undefined || rest.length) throw new LogError('USAGE', `Usage: node followup-log.mjs ${command} <appNum> ...`);
  const n = parseInt(raw, 10);
  if (!Number.isInteger(n) || n <= 0 || String(n) !== raw.trim()) throw new LogError('USAGE', `Invalid appNum: ${raw}`);
  o.command = command;
  o.appNum = n;
  if (command === 'remove' || command === 'clear') {
    if (o.to !== null || o.date !== null || o.channel !== null || o.contact || o.note) throw new LogError('USAGE', `${command} takes only the ${command === 'clear' ? 'application' : 'follow-up'} number`);
  } else if (command === 'snooze') {
    if (o.to === null) throw new LogError('USAGE', 'snooze requires --to YYYY-MM-DD');
    if (o.date !== null || o.channel !== null || o.contact || o.note) {
      throw new LogError('USAGE', 'snooze takes only --to');
    }
  } else if (o.to !== null) {
    throw new LogError('USAGE', 'log does not take --to');
  }
  return o;
}

function findRow(appNum) {
  const trackerPath = resolveTrackerPath(getJobSearchRoot());
  if (!existsSync(trackerPath)) throw new LogError('NOT_FOUND', 'Tracker not found');
  const lines = readFileSync(trackerPath, 'utf-8').split('\n');
  const parseOptions = { allowTabs: true, allowIndentation: true };
  const colmap = resolveColumns(lines, parseOptions);
  const matches = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap, parseOptions);
    if (row && row.num === appNum) matches.push(row);
  }
  if (matches.length === 0) throw new LogError('NOT_FOUND', `Application #${appNum} not found in the tracker`);
  if (matches.length > 1) throw new LogError('SHARED_NUMBER', `Number ${appNum} is used by more than one tracker row`);
  return matches[0];
}

function withFinalNewline(text) {
  return text.endsWith('\n') ? text : `${text}\n`;
}

function hasHeader(content) {
  return content.split('\n').some((line) => {
    if (!line.startsWith('|')) return false;
    const first = line.split('|')[1]?.trim().toLowerCase();
    return first === 'num' || first === '#';
  });
}

/** Pure: the new file content and the new row number for a log entry. */
function planLog(existing, entry) {
  const content = existing ?? '';
  const num = parseFollowups(content).reduce((m, e) => (e.num != null && e.num > m ? e.num : m), 0) + 1;
  const row = `| ${num} | ${entry.appNum} | ${entry.date} | ${clean(entry.company)} | ${clean(entry.role)} | ${entry.channel} | ${entry.contact} | ${entry.note} |`;
  let base;
  if (existing == null || existing.trim() === '') base = '# Follow-ups\n\n';
  else base = withFinalNewline(existing);
  const head = hasHeader(content) ? '' : `${base.endsWith('\n\n') ? '' : '\n'}${HEADER}\n${SEPARATOR}\n`;
  return { num, text: `${base}${head}${row}\n` };
}

function planSnooze(existing, appNum, date, today) {
  const base = existing == null || existing.trim() === '' ? '# Follow-ups\n\n' : withFinalNewline(existing);
  return `${base}${formatPinLine(appNum, date, today)}\n`;
}

/**
 * Pure: the file text without the follow-ups table row whose first cell is `num`, or null when there is none.
 * Only a table whose header names appNum and date counts, so a row of any other table in the file is never touched.
 */
export function planRemove(existing, num) {
  const lines = String(existing ?? '').split('\n');
  let inTable = false;
  let at = -1;
  for (let i = 0; i < lines.length && at === -1; i += 1) {
    const line = lines[i];
    if (!line.startsWith('|')) { inTable = false; continue; }
    const cells = line.split('|').slice(1, -1).map((c) => c.trim().toLowerCase());
    if (cells.includes('appnum') && cells.includes('date') && (cells[0] === 'num' || cells[0] === '#')) { inTable = true; continue; }
    if (!inTable) continue;
    if (/^\d+$/.test(cells[0] ?? '') && Number.parseInt(cells[0], 10) === num) at = i;
  }
  if (at === -1) return null;
  lines.splice(at, 1);
  return lines.join('\n');
}

/** Pure: the file text without the pin lines of application `appNum`, or null when it has none. */
export function planClear(existing, appNum) {
  const pin = new RegExp(`^-\\s+next\\s+#${appNum}\\s`, 'i');
  const lines = String(existing ?? '').split('\n');
  const kept = lines.filter((line) => !pin.test(line));
  return kept.length === lines.length ? null : kept.join('\n');
}

async function runRemove(opts, path) {
  const clearing = opts.command === 'clear';
  const result = clearing
    ? { ok: true, changed: !opts.dryRun, command: 'clear', appNum: opts.appNum }
    : { ok: true, changed: !opts.dryRun, command: 'remove', num: opts.appNum };
  if (!existsSync(path)) throw new LogError('NOT_FOUND', 'There is no follow-up log');
  const build = () => {
    const text = (clearing ? planClear : planRemove)(readFileSync(path, 'utf-8'), opts.appNum);
    if (text === null) throw new LogError('NOT_FOUND', clearing ? `No pinned next date for #${opts.appNum}` : `Follow-up #${opts.appNum} not found`);
    return text;
  };
  if (opts.dryRun) {
    build();
    result.dryRun = true;
    return result;
  }
  try {
    await withFollowupsLock(path, () => {
      const text = build();
      copyFileSync(path, `${path}.bak`);
      writeFileAtomic(path, text);
    });
  } catch (err) {
    if (err?.code === 'LOCK_TIMEOUT') throw new LogError('LOCK_TIMEOUT', err.message);
    throw err;
  }
  return result;
}

export async function run(opts) {
  const today = localToday();
  const path = resolveFollowupsPath();
  if (opts.command === 'remove' || opts.command === 'clear') return runRemove(opts, path);
  let date;
  let channel;
  let contact = '';
  let note = '';

  if (opts.command === 'log') {
    date = opts.date ?? today;
    if (!isValidCalendarDate(date)) throw new LogError('VALIDATION', 'The date must be a real calendar date in YYYY-MM-DD form');
    if (date > today) throw new LogError('VALIDATION', 'The date cannot be in the future');
    if (opts.channel === null) channel = 'Other';
    else {
      channel = CHANNELS.find((c) => c.toLowerCase() === String(opts.channel).trim().toLowerCase());
      if (!channel) throw new LogError('VALIDATION', `Channel must be one of ${CHANNELS.join(', ')}`);
    }
    contact = clean(opts.contact);
    note = clean(opts.note);
    if (contact.length > MAX_CONTACT) throw new LogError('VALIDATION', `Contact is longer than ${MAX_CONTACT} characters`);
    if (note.length > MAX_NOTE) throw new LogError('VALIDATION', `Note is longer than ${MAX_NOTE} characters`);
  } else {
    date = opts.to;
    if (!isValidCalendarDate(date)) throw new LogError('VALIDATION', '--to must be a real calendar date in YYYY-MM-DD form');
    if (date < today) throw new LogError('VALIDATION', '--to cannot be in the past');
  }

  const row = findRow(opts.appNum);
  const result = { ok: true, changed: !opts.dryRun, command: opts.command, appNum: opts.appNum, date };

  const build = () => {
    const existing = existsSync(path) ? readFileSync(path, 'utf-8') : null;
    if (opts.command === 'snooze') return { text: planSnooze(existing, opts.appNum, date, today) };
    return planLog(existing, { appNum: opts.appNum, date, company: row.company, role: row.role, channel, contact, note });
  };
  if (opts.command === 'log') {
    result.channel = channel;
    result.contactLength = contact.length;
    result.noteLength = note.length;
  }

  if (opts.dryRun) {
    const plan = build();
    if (plan.num != null) result.num = plan.num;
    result.dryRun = true;
    return result;
  }

  try {
    await withFollowupsLock(path, () => {
      const plan = build();
      mkdirSync(dirname(path), { recursive: true });
      writeFileAtomic(path, plan.text);
      if (plan.num != null) result.num = plan.num;
    });
  } catch (err) {
    if (err?.code === 'LOCK_TIMEOUT') throw new LogError('LOCK_TIMEOUT', err.message);
    throw err;
  }
  return result;
}

function fail(json, code, message) {
  if (json) console.log(JSON.stringify({ ok: false, error: message, code }));
  console.error(`❌ ${message}`);
  process.exit(EXIT[code] ?? 1);
}

async function main() {
  const argv = process.argv.slice(2);
  // --json is read from raw argv so a parse failure still answers in JSON.
  const json = argv.includes('--json');
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    return fail(json, err.code || 'USAGE', err.message);
  }
  if (opts.help) {
    console.log(USAGE);
    process.exit(0);
  }
  try {
    const result = await run(opts);
    if (json) console.log(JSON.stringify(result));
    else {
      const tag = result.dryRun ? ' [dry-run]' : '';
      const what = result.command === 'clear' ? `Cleared the pinned next date for #${result.appNum}` : result.command === 'remove' ? `Removed follow-up #${result.num}` : result.command === 'log' ? `Logged follow-up for #${result.appNum} on ${result.date} (${result.channel})` : `Next follow-up for #${result.appNum} moved to ${result.date}`;
      console.log(`✅ ${what}${tag}`);
    }
    process.exit(0);
  } catch (err) {
    fail(json, err.code && EXIT[err.code] ? err.code : 'VALIDATION', err.message);
  }
}

if (isMainModule(import.meta.url)) main();
