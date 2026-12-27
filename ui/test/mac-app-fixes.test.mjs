// Findings of the Mac app's first QA round, in the server: the maker's lock, the old error, a running update and the words
// that named a browser. Everything is made up inside the temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { get, mac } from './mac-app-world.mjs';
import { updating } from '../src/actions/update.mjs';
import { savedPage } from '../src/pages/calendar.mjs';
import { queueView } from '../src/pages/paste-queue.mjs';

// Runs the check with a made-up Mac and always closes it.
const onMac = (name, opts, check) => test(name, async () => {
  const m = await mac(opts);
  try { await check(m); } finally { await m.close(); }
});
const buttons = (card) => [...card.matchAll(/<(?:button|a)\b[^>]*class="btn[^"]*"[^>]*>([^<]*)</g)].map((x) => x[1]);

onMac('a lock older than the maker may run is dead, whatever its pid says', {}, async (m) => {
  const lock = join(m.where.support, 'making');
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), String(process.pid));
  const old = new Date(Date.now() - 10 * 60000);
  utimesSync(lock, old, old);
  assert.doesNotMatch(await m.card(), /Making the app\./);
});

onMac('an old error is said once: gone on the next visit', {}, async (m) => {
  m.answer = async () => ({ ok: false, reason: 'name-taken' });
  await m.press('mac-app-make');
  assert.match(await m.card(), /The app could not be made/);
  const next = await m.card();
  assert.doesNotMatch(next, /could not be made/);
  assert.deepEqual(buttons(next), ['Make the app']);
});

onMac('/mac-app/state counts a running update as a task', {}, async (m) => {
  const tasks = async () => JSON.parse((await get(m.app.port, '/mac-app/state', { headers: { 'X-Ownbuddy-App': 'x' } })).body).tasks;
  assert.equal(await tasks(), 0);
  updating.value = true;
  try { assert.equal(await tasks(), 1); } finally { updating.value = false; }
});

test('in the app the calendar page does not speak of a browser; in a browser it does', () => {
  const words = (inApp) => savedPage({ name: 'made-up.ics', fileHref: '/x', from: 'reminders', backHref: '/reminders', inApp }).body.__html;
  assert.match(words(false), /Your browser saves it, usually in Downloads\./);
  assert.match(words(true), /It is saved in Downloads\./);
  assert.doesNotMatch(words(true), /browser/i);
});

test('in the app a PDF opens in a new window, not a new tab', () => {
  const rows = [{ i: 1, jobId: 'j1', title: 'T', company: 'C', apply: { status: 'x' }, parts: { n: 1, cv: 'ready', cover: 'ready' } }];
  for (const [inApp, word] of [[false, 'tab'], [true, 'window']]) {
    const page = queueView({ id: 'l', items: [], status: 'done' }, rows, { csrf: 'c', macApp: { inApp } }).__html;
    assert.equal(page.split(`(opens in a new ${word})`).length, 3, word);
  }
});
