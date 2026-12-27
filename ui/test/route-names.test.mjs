// The crawl for the new names (T13): no old page name and no stored status word in the app's own headings, links,
// buttons, chart labels or sentences of the new look. Text a person or Claude wrote is not looked at (walk.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { WORLDS, runWorld, cleanupWorlds } from './reach-world.mjs';
import { walk, SPOKEN } from '../src/look/walk.mjs';
import { newNames, newWord } from '../src/look/phrases.mjs';

const OLD = [/\b(Pipeline|Inbox|Portals|Tracker|Runs|Scan|SKIP|Evaluated|Speculative|Responded|Assessment|Rejected|Discarded)\b/,
  /\b(pipeline|inbox|portals|tracker|scans?)\b/i, /\b(Follow-ups?|Today (tab|page)|on Today|Run page|runs page)\b/,
  /^(Today|Apply for me|Config|Workers|Assistant|History|Analytics)$/,
  /follow(ed)?[- ]?ups?\b/i, /\bSeed\b/, /\bMark followed up\b/, /\bEvaluate\b/, /\bcold pitch\b/i, /\bform helper\b/i, /\bapply checklist\b/i];
// The agreed exceptions: each is not a page name or a status.
const ALLOWED = [
  /^Ask a follow-up$/, // a further question in Study, not a check-in
  /^Runs by itself( - Ownbuddy)?$/, // the jobs that work while Ownbuddy is closed, not the old Runs page
  /^Today$/, // the date group on the reminders page and Home
  /founder[- ]inbox/i, // a file of the project notes, not the job hunt
  /^Made-up (active|paused) scan$/, // the name the person gave a search of theirs
  /^History$/, // a heading for the past of one thing, not the What changed page
];

after(cleanupWorlds);

test('the new look shows no old page name and no stored status word', { timeout: 420000 }, async () => {
  const found = new Map();
  const names = Object.keys(WORLDS);
  const look = (text, url) => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (t && OLD.some((r) => r.test(t)) && !ALLOWED.some((r) => r.test(t))) found.set(t, url);
  };
  let pages = 0;
  while (names.length) {
    for (const world of await Promise.all(names.splice(0, 3).map((n) => runWorld(n, 'route')))) {
      for (const [url, page] of world.pages) {
        pages += 1;
        walk(page.body, { text: (t) => { look(t, url); }, tag: (_, n, a) => { for (const k of SPOKEN) if (a[k]) look(a[k], url); } });
      }
    }
  }
  assert.ok(pages > 500, `only ${pages} pages`);
  assert.deepEqual([...found].map(([t, url]) => `${t.slice(0, 160)} [${url}]`), []);
});

test('sentences of the confirm and result pages are translated; stored values and other people\'s words are not', () => {
  assert.equal(newWord('Set application 3, Acme, from Evaluated to Applied.'), 'Set application 3, Acme, from To decide to Applied.');
  assert.equal(newWord('Add 2 roles to your Inbox.'), 'Add 2 roles to Fresh for you.');
  assert.equal(newWord('Delete application 3, Acme, Engineer, from the tracker.'), 'Delete application 3, Acme, Engineer, from My jobs.');
  const kept = '<option value="SKIP">SKIP</option><input value="Evaluated"><textarea>Pipeline</textarea><pre>the Inbox</pre><p class="private">Rejected</p><option>SKIP</option>';
  assert.equal(newNames(kept), '<option value="SKIP">Not for me</option><input value="Evaluated"><textarea>Pipeline</textarea><pre>the Inbox</pre><p class="private">Rejected</p><option>SKIP</option>');
});
