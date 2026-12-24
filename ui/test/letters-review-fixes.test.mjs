// Review fixes for the Documents tab: the reader and the writer agree on ids, an unknown register is never rewritten,
// a failed Save leaves nothing half saved, and a new deadline moves the linked reminder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parseRegister } from '../src/data/letters-book.mjs';
import { parseLetters } from '../src/data/letters.mjs';
import { createLettersWiring } from '../src/letters-wiring.mjs';
import { planClaudeRun } from '../src/run/claude-launch.mjs';
import { TODAY } from './helpers.mjs';

const HEAD = '| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n';
const RUN = '20261209-100000-abcdef12';

function temp(files) {
  const d = mkdtempSync(join(tmpdir(), 'letters-fix-'));
  for (const [p, text] of Object.entries(files)) { mkdirSync(join(d, p, '..'), { recursive: true }); writeFileSync(join(d, p), text); }
  return d;
}
async function post(w, path, body) {
  const buf = Buffer.from(`csrf=tok&${body}`);
  const req = Readable.from([buf]);
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(buf.length), cookie: 'lo_csrf=tok' };
  req.socket = { localPort: 4000 };
  const out = {};
  let sent = null;
  await w.post(req, { writeHead: (s, h) => { out.status = s; out.location = h?.Location; }, end() {}, setHeader() {} }, path, {
    csrf: 'tok', headers: {}, send: (s, t) => { sent = { status: s, text: t }; }, page: (s, r) => { sent = { status: s, page: r.body.__html }; },
  });
  return sent ?? out;
}

test('reader and writer give the same ids and cells, also with an escaped pipe', () => {
  const text = `${HEAD}| 2026-12-01 | Bank | Notice | 12\\|34 | Pay | 2026-12-20 | open | f |\n| 2026-12-01 | Bank | Other | 5 | x |  | done | g |\n`;
  const reg = parseRegister(text);
  assert.deepEqual(reg.odd, []);
  assert.deepEqual(reg.rows.map((r) => [r.id, r.status, r.deadline]), [['2026-12-01-bank', 'open', '2026-12-20'], ['2026-12-01-bank-2', 'done', '']]);
  assert.deepEqual(parseLetters(text, TODAY).map((l) => l.id).sort(), reg.rows.map((r) => r.id).sort());
});

test('a register with columns the app does not know is never rewritten', async () => {
  const odd = `${HEAD.replace('| File |', '| File | Amount |').replace('|---|\n', '|---|---|\n')}| 2026-12-01 | Bank | Notice | 1 | Pay | 2026-12-20 | open | f | 120 |\n`;
  const d = temp({ 'letters/register.md': odd });
  const w = createLettersWiring({ dataDir: d, getRuns: () => ({}), today: () => TODAY, claudeReady: () => true });
  const r = await post(w, '/letters/done/2026-12-01-bank', '');
  assert.equal(r.status, 409);
  assert.match(r.text, /columns or rows the app does not know/);
  assert.equal(readFileSync(join(d, 'letters', 'register.md'), 'utf8'), odd);
});

test('a Save that cannot write the register puts the upload back and can be tried again', async () => {
  const d = temp({ 'letters/register.md': `${HEAD.replace('| File |', '| File | Amount |').replace('|---|\n', '|---|---|\n')}` });
  const name = '0a1b2c3d-1111-2222-3333-444455556666.upload';
  mkdirSync(join(d, 'ui-state', 'letter-uploads'), { recursive: true });
  writeFileSync(join(d, 'ui-state', 'letter-uploads', name), '%PDF');
  const run = { id: RUN, kind: 'letter-read', status: 'done', params: { upload: name, ext: 'pdf' } };
  const runs = { get: (id) => (id === RUN ? run : null), readFile: () => JSON.stringify({ sender: 'Bank', subject: 'Notice', explanation: 'x' }) };
  const w = createLettersWiring({ dataDir: d, getRuns: () => runs, today: () => TODAY, claudeReady: () => true });
  assert.equal((await post(w, `/letters/save/${RUN}`, 'received=2026-12-09&sender=Bank&subject=Notice')).status, 409);
  assert.ok(existsSync(join(d, 'ui-state', 'letter-uploads', name)), 'the upload is back');
  assert.deepEqual(existsSync(join(d, 'letters', 'originals')) ? readdirSync(join(d, 'letters', 'originals')) : [], []);
  writeFileSync(join(d, 'letters', 'register.md'), HEAD);
  const ok = await post(w, `/letters/save/${RUN}`, 'received=2026-12-09&sender=Bank&subject=Notice');
  assert.equal(ok.location, '/letters/2026-12-09-bank?said=Saved.');
});

test('editing the deadline moves the linked reminder', async () => {
  const d = temp({ 'letters/register.md': HEAD });
  const w = createLettersWiring({ dataDir: d, getRuns: () => ({}), today: () => TODAY, claudeReady: () => true });
  await post(w, '/letters/new', 'received=2026-12-09&sender=Bank&subject=Notice&action=Pay&deadline=2026-12-20&remind=1');
  const r = await post(w, '/letters/edit/2026-12-09-bank', 'received=2026-12-09&sender=Bank&subject=Notice&action=Pay&deadline=2027-01-20');
  assert.match(r.location, /The%20reminder%20moved%20to%20the%20new%20deadline/);
  const rem = readFileSync(join(d, 'reminders.md'), 'utf8');
  assert.match(rem, /## Open[\s\S]*\| 2027-01-17 \| Bank: Pay \|/);
  assert.match(rem, /## Done[\s\S]*\| 2026-12-17 \| Bank: Pay \|/);
});

test('a run with files: false may read its own run folder only, not the job search code folder', () => {
  const { argv } = planClaudeRun({ scope: 'localReadOnly', files: false, tempCwd: false, prompt: 'x' }, { dataDir: '/tmp/d', jobSearchDir: '/tmp/js', stateDir: '/tmp/d/ui-state' }, RUN);
  const allowed = argv[argv.indexOf('--allowedTools') + 1];
  assert.match(allowed, /ui-state\/runs\/20261209-100000-abcdef12/);
  assert.doesNotMatch(allowed, /\/tmp\/js/);
  assert.ok(!argv.includes('--add-dir'));
});
