// Slice B page side (B5 to B8): buttons, forms, selection page, every form is GET or goes through do/confirm with the csrf field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render as applications } from '../src/pages/career-applications.mjs';
import { render as application } from '../src/pages/career-application.mjs';
import { render as inbox } from '../src/pages/career-inbox.mjs';
import { render as selection } from '../src/pages/career-selection.mjs';
import { makeTemp, writeFiles } from './helpers.mjs';

const TRACKER = '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n| 1 | 2026-01-05 | Acme | Dev | 4.0/5 | Applied | no | [1](reports/001-acme.md) | |\n| 2 | 2026-01-06 | Beta | Ops | 3.0/5 | Evaluated | no | | |\n';
const PIPE = '## Pending\n- [ ] https://example.com/a | Open Co | Role A\n- [x] https://example.com/b | Skipped Co | Role B\n- [!] https://example.com/c | Blocked Co | Role C\n';

function setup() {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'career/applications.md': TRACKER, 'career/data/pipeline.md': PIPE });
  return t.dataDir;
}
const ctx = (dir, extra = {}) => ({ dataDir: dir, csrf: 'TOK', today: '2026-12-09', query: new URLSearchParams(), params: {}, ...extra });
const forms = (html) => [...html.matchAll(/<form [^>]*>/g)].map((m) => m[0]);

test('Pipeline: row status forms and the selection button, Compare still GET', async () => {
  const d = setup();
  const b = (await applications(ctx(d))).body.__html;
  assert.match(b, /<form id="st-1" method="post" action="\/career\/do\/status"/);
  assert.match(b, /<select name="status" form="st-1"/);
  assert.match(b, /<button type="submit" form="st-2" class="btn btn-secondary btn-sm">Change<\/button>/);
  assert.match(b, /<form method="get" action="\/career\/compare"/);
  assert.match(b, /formaction="\/career\/selection"/);
  for (const f of forms(b)) assert.ok(/method="get"/.test(f) || /method="post" action="\/career\/do\//.test(f), f);
  assert.equal([...b.matchAll(/name="csrf" value="TOK"/g)].length, 3); // two row forms and the quick evaluate box
});

test('Selection page lists rows and posts to do/status; empty and too many are polite', async () => {
  const d = setup();
  const q = (s) => new URLSearchParams(s);
  const ok = (await selection(ctx(d, { query: q('n=1&n=2') }))).body.__html;
  assert.match(ok, /action="\/career\/do\/status"/);
  assert.equal([...ok.matchAll(/name="n" value="/g)].length, 2);
  assert.match((await selection(ctx(d, { query: q('') }))).body.__html, /No rows are selected/);
  const many = Array.from({ length: 51 }, (_, i) => `n=${i + 1}`).join('&');
  assert.match((await selection(ctx(d, { query: q(many) }))).body.__html, /Too many/);
});

test('application page: status, Mark PDF ready only with a report, red delete zone', async () => {
  const d = setup();
  const one = (await application(ctx(d, { params: { num: 1 } }))).body.__html;
  assert.match(one, /action="\/career\/do\/status"/);
  assert.match(one, /action="\/career\/do\/pdf-ready"/);
  assert.match(one, /class="card danger-zone"/);
  assert.match(one, /action="\/career\/do\/delete"/);
  const two = (await application(ctx(d, { params: { num: 2 } }))).body.__html;
  assert.doesNotMatch(two, /pdf-ready/);
});

test('Inbox: Skip on open, Restore on skipped, nothing on needs-help, only the line number is sent', async () => {
  const d = setup();
  const all = (await inbox(ctx(d, { query: new URLSearchParams('tab=all') }))).body.__html;
  assert.equal([...all.matchAll(/do\/inbox-skip/g)].length, 1);
  assert.equal([...all.matchAll(/do\/inbox-restore/g)].length, 1);
  assert.match(all, /name="line" value="\d+"/);
  assert.doesNotMatch(all, /<input[^>]*name="url"/);
});

test('every form in src is a GET or goes to /career/do, /career/confirm, /notes/do, /notes/confirm, a Notes topic action, the Claude helper of an application, /tasks, /reminders, /letters, /speak/fill or /report', () => {
  const dir = new URL('../src/pages/', import.meta.url).pathname;
  for (const f of readdirSync(dir, { recursive: true }).filter((n) => n.endsWith(".mjs"))) {
    const text = readFileSync(join(dir, f), 'utf8');
    for (const m of text.matchAll(/<form [^>]*method="post"[^>]*>/g)) {
      if (f === 'settings-phone.mjs' && m[0].includes('action="${PAGE}/${to}"')) continue; // its addresses are checked below, one by one
      assert.match(m[0], /action="(\/career\/(do|confirm|draft)\/|\/notes\/do\/|\/notes\/\$\{(t\.)?folder\}\/(ask|summarise|point\/)|\$\{self\}\/save|\$\{base\}\/claude\/|\/tasks\/|\/reminders\/|\/letters\/|\/speak\/fill"|\/report#preview"|\/people\/|\/learn\/|\/expenses\/|\$\{action\})/, `${f}: ${m[0]}`);
    }
  }
  // "Ownbuddy on your iPhone" builds its forms with one helper: exactly these addresses, all answered by phone/wiring.mjs.
  const phone = readFileSync(join(dir, 'settings-phone.mjs'), 'utf8');
  assert.match(phone, /^const PAGE = '\/settings\/iphone';$/m);
  const used = [...new Set([...phone.matchAll(/\bform\((?:ctx\.)?csrf, '([a-z]+)'/g)].map((m) => m[1]))].sort();
  assert.deepEqual(used, ['answer', 'cancel', 'check', 'code', 'off', 'on', 'remove', 'seen']);
  assert.equal(phone.match(/\bform\((?:ctx\.)?csrf, (?!')/g), null, 'every address is written out');
});
