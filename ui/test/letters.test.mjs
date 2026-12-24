import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLetters, readLetters } from '../src/data/letters.mjs';
import { render } from '../src/pages/letters.mjs';
import { makeTemp, writeFiles, startApp, get, TODAY } from './helpers.mjs';

const HEAD = '| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n';
const REG = HEAD + [
  '| 2026-11-01 | Done Sender | Old | 1 | none | 2026-11-30 | done | originals/old.md |',
  '| 2026-12-01 | Later Co | Later | 2 | Pay | 2027-03-01 | open | originals/later.md |',
  '| 2026-12-02 | No Deadline | Info | 3 | Read |  | open | originals/nd.md |',
  '| 2026-12-03 | Past Co | Past | 4 | Pay | 2026-12-01 | open | originals/past.md |',
  '| 2026-12-04 | Soon Co | Soon | 5 | Pay | 2026-12-15 | open | originals/soon.md |',
  '| 2026-12-05 | Fine Co | Fine | 6 | None |  | no action | originals/fine.md |',
].join('\n') + '\n';

test('open first by deadline, none last, then the rest newest first', () => {
  const l = parseLetters(REG, TODAY);
  assert.deepEqual(l.map((x) => x.sender), ['Past Co', 'Soon Co', 'Later Co', 'No Deadline', 'Fine Co', 'Done Sender']);
});

test('urgency: past and within 7 days only for open letters', () => {
  const u = Object.fromEntries(parseLetters(REG, TODAY).map((x) => [x.sender, x.urgency]));
  assert.equal(u['Past Co'], 'overdue');
  assert.equal(u['Soon Co'], 'soon');
  assert.equal(u['Later Co'], null);
  assert.equal(u['Done Sender'], null);
});

test('within 7 days is marked soon, 8 days is not, done is never marked', () => {
  const t = HEAD + [
    '| 2026-12-01 | A | s | 1 | x | 2026-12-16 | open | f |',
    '| 2026-12-01 | B | s | 2 | x | 2026-12-17 | open | f |',
    '| 2026-12-01 | C | s | 3 | x | 2026-12-01 | done | f |',
  ].join('\n');
  const u = Object.fromEntries(parseLetters(t, TODAY).map((x) => [x.sender, x.urgency]));
  assert.deepEqual(u, { A: 'soon', B: null, C: null });
});

test('page: empty and missing register show the friendly state', async () => {
  const t = makeTemp();
  try {
    assert.match(render({ dataDir: t.dataDir, today: TODAY }).body.__html, /No letters yet/);
    writeFiles(t.dataDir, { 'letters/register.md': '' });
    assert.match(render({ dataDir: t.dataDir, today: TODAY }).body.__html, /No letters yet/);
    writeFiles(t.dataDir, { 'letters/register.md': HEAD });
    assert.match(render({ dataDir: t.dataDir, today: TODAY }).body.__html, /No letters yet/);
  } finally { t.cleanup(); }
});

test('page: HTML in letter text is escaped, File is plain text, badges show', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'letters/register.md': HEAD
      + '| 2026-12-03 | <script>alert(1)</script> | <img src=x onerror=y> | 4 | Pay | 2026-12-01 | open | [x](https://example.com/a.pdf) <b>f</b> |\n',
  });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, '/letters');
    assert.equal(r.status, 200);
    assert.ok(!r.body.includes('<script>alert'));
    assert.ok(!r.body.includes('<img src=x'));
    assert.ok(!r.body.includes('<b>f</b>'));
    assert.match(r.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.ok(!/<a [^>]*>[^<]*(\.pdf|example\.com)/.test(r.body.split('<main>')[1])); // letter titles are links now; the File never is
    assert.match(r.body, /Overdue/);
  } finally { await app.close(); t.cleanup(); }
});

test('deadline with words: sorts and flags by the date inside, shows as written', () => {
  const t = HEAD + [
    '| 2026-12-01 | Words | s | 1 | x | by 2026-12-12 at the latest | open | f |',
    '| 2026-12-01 | Plain | s | 2 | x | 2026-12-10 | open | f |',
    '| 2026-12-01 | Vague | s | 3 | x | end of month | open | f |',
    '| 2026-12-01 | Past | s | 4 | x | before 2026-12-01 please | open | f |',
  ].join('\n');
  const l = parseLetters(t, TODAY);
  assert.deepEqual(l.map((x) => x.sender), ['Past', 'Plain', 'Words', 'Vague']);
  const w = l.find((x) => x.sender === 'Words');
  assert.equal(w.deadline, 'by 2026-12-12 at the latest');
  assert.equal(w.urgency, 'soon');
  assert.equal(w.days, 3);
  assert.equal(l.find((x) => x.sender === 'Vague').deadline, 'end of month');
  assert.equal(l.find((x) => x.sender === 'Past').urgency, 'overdue');
});

test('page: deadline text shown as written with its badge', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'letters/register.md': HEAD + '| 2026-12-01 | Words | s | 1 | x | by 2026-12-12 at the latest | open | f |\n' });
  try {
    const b = render({ dataDir: t.dataDir, today: TODAY }).body.__html;
    assert.match(b, /by 2026-12-12 at the latest/);
    assert.match(b, /Due in 3 days/);
  } finally { t.cleanup(); }
});

test('page: a register over 5 MB shows the too-big note, not a hidden empty list', () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'letters/register.md': HEAD + 'x'.repeat(5 * 1024 * 1024 + 10) });
  try {
    const b = render({ dataDir: t.dataDir, today: TODAY }).body.__html;
    assert.match(b, /too big/);
    assert.ok(!/No letters yet/.test(b));
    assert.throws(() => readLetters(t.dataDir, TODAY), { code: 'OWNBUDDY_TOO_BIG' });
  } finally { t.cleanup(); }
});
