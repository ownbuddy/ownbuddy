#!/usr/bin/env node
// Interview reminder (user layer). Reads tracker rows in an active state and
// finds booked interview dates in their Notes ("... interview booked 2026-11-12 09:40 ...").
//   node local-jobs/interview-reminder.mjs            → one Ownbuddy alert for the interviews TOMORROW (once each)
//   node local-jobs/interview-reminder.mjs --list [N] → print interviews in the next N days (default 7), no notification
// Run twice a day by launchd (install with local-jobs/install-launchd.sh).
import { readFileSync, writeFileSync, existsSync, lstatSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const { beginJob, dataFolder } = await import(join(REPO, 'lib', 'own-job.mjs'));
// First thing: mark the run, or stop while the data is held. --list is used by hand and is not a run.
if (process.argv[2] !== '--list' && !beginJob('interview-reminder')) process.exit(0);
const { getJobSearchRoot, resolveTrackerPath } = await import(join(REPO, 'path-resolver.mjs'));
const { detectColumns, parseTrackerRow } = await import(join(REPO, 'tracker-parse.mjs'));
const root = getJobSearchRoot();
const tracker = resolveTrackerPath(root);
const STATE = join(root, 'data', '.interview-reminder-state.json');
const ACTIVE = new Set(['responded', 'assessment', 'interview', 'offer']);

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

// No applications list yet is nothing to remind. One that is there, also as a link, and cannot be read is a failed run.
function trackerText() {
  try { return readFileSync(tracker, 'utf8'); } catch (e) {
    const there = (p) => { try { return !!lstatSync(p); } catch { return false; } };
    if (e.code === 'ENOENT' && ![tracker, join(root, 'data', 'applications.md')].some(there)) return '';
    throw e;
  }
}

function interviews() {
  const out = [];
  const table = trackerText().split('\n');
  const columns = detectColumns(table);
  const lines = table.filter((l) => /^\|\s*\d+\s*\|/.test(l));
  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim());
    const status = cells.find((c) => ACTIVE.has(c.toLowerCase()));
    if (!status) continue;
    const num = cells[1], company = cells[3];
    // The Notes column by its header; a table or row the header does not fit keeps the longest cell.
    const row = columns?.notes == null ? null : parseTrackerRow(line, columns);
    const notes = row ? row.notes : cells.reduce((a, c) => (c.length > a.length ? c : a), '');
    const re = /(?:booked|interview|call)[^;]*?(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?/gi;
    for (const m of notes.matchAll(re)) out.push({ num, company, date: m[1], time: m[2] || '', status });
  }
  return out;
}

const all = interviews();
const args = process.argv.slice(2);

if (args[0] === '--list') {
  const days = Number(args[1] || 7);
  const today = addDays(0), until = addDays(days);
  const up = all.filter((i) => i.date >= today && i.date <= until).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!up.length) console.log(`No interviews booked in the next ${days} days.`);
  for (const i of up) console.log(`${i.date} ${i.time || '--:--'}  #${i.num} ${i.company}${i.date === addDays(1) ? '  ← TOMORROW' : i.date === today ? '  ← TODAY' : ''}`);
  process.exit(0);
}

// The alert is shown by the Ownbuddy app (a click opens Ownbuddy). True only when it was shown: without Ownbuddy, with Mac
// alerts off or with OWNBUDDY_ALERTS=0 there is no alert, and a later run tries again.
async function alert(text) {
  try {
    const data = dataFolder();
    const { createAlertApp } = await import('../../ui/src/run/alert-app.mjs');
    const { mayAlert, readAlerts } = await import('../../ui/src/tasks/alerts.mjs');
    if (!mayAlert() || !existsSync(data) || !readAlerts(data)) return false;
    const saved = join(data, 'ui-state', 'alerts', 'port.txt');
    const port = (existsSync(saved) && Number(readFileSync(saved, 'utf8'))) || 3100;
    return await createAlertApp({ dataDir: data }).send({ title: 'Ownbuddy', text, port });
  } catch (e) { console.error('alert failed:', e.message); return false; }
}

const tomorrow = addDays(1);
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
const due = new Map(all.filter((x) => x.date === tomorrow).map((i) => [`${i.num}-${i.date}-${i.time}`, i]).filter(([key]) => !state[key]));
if (due.size) {
  const names = [...due.values()].map((i) => `${i.company}${i.time ? ` at ${i.time}` : ''}`).join(', ');
  if (await alert(`Interview tomorrow: ${names}. Ask Claude to help you prepare.`)) {
    for (const key of due.keys()) {
      console.log(new Date().toISOString(), 'reminded', key);
      state[key] = new Date().toISOString();
    }
  }
}
// Only the data folder inside the career folder is made: a career folder that is gone stays gone, and the run fails.
try { mkdirSync(dirname(STATE)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
writeFileSync(STATE, JSON.stringify(state, null, 2));
