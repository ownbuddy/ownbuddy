// Cover letter: read it alone, change it, copy it and make a PDF of the changed text. Made-up data; no Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { get, makeTemp, startApp, writeFiles } from './helpers.mjs';
import { splitDraft } from '../src/data/cover-letter.mjs';
import { summarize } from '../src/actions/summary.mjs';

const TOKEN = 'c'.repeat(64);
const RUN = '20261209-101500-ab12cd34';
const MARKED = `<<letter:start>>
Dear team,

I build order services.

- Built the order service.
<<letter:end>>
<<before:start>>
- Terraform is not in your CV.
<<before:end>>
<<country>>{"code":"DE"}

## Step 3: Company research

Internal note.

VERDICT: 5/5 — ok`;
const OLD = `Some step.

## Step 8: Draft

Mia Example

Berlin | mia@example.invalid

────────────────────────

I like **your** routes.

I live in Berlin.

---

**Changes:** none.`;

test('a marked reply gives the letter, the list and the rest apart', () => {
  const d = splitDraft(MARKED);
  assert.equal(d.letter, 'Dear team,\n\nI build order services.\n\n- Built the order service.');
  assert.deepEqual(d.before, ['Terraform is not in your CV.']);
  assert.equal(d.country, 'DE');
  assert.match(d.how, /Internal note/);
  assert.doesNotMatch(d.how, /<<|I build order services|Terraform is not/);
});

test('an older reply: the part under the Draft heading, without the header and ruled line; else the whole text', () => {
  assert.equal(splitDraft(OLD).letter, 'I like your routes.\n\nI live in Berlin.');
  assert.equal(splitDraft('Dear team.\n\nVERDICT: 5/5 — ok').letter, 'Dear team.');
});

function post(port, path, fields) {
  const data = String(new URLSearchParams({ csrf: TOKEN, ...fields }));
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}

test('page and run page show the letter; Make a PDF stages exactly the changed text', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/data/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | 2026-12-01 | Example Co | Engineer | 4.0/5 | Evaluated | ❌ | [3](reports/003-example-co-2026-12-01.md) | |\n',
    'career/reports/003-example-co-2026-12-01.md': '# Evaluation: Example Co\n',
    'career/config/profile.yml': 'candidate:\n  full_name: "Mia Sample"\n  email: "mia@example.invalid"\n',
    [`ui-state/runs/${RUN}/meta.json`]: JSON.stringify({ id: RUN, kind: 'cover', lane: 'claude', label: 'Draft a cover letter', params: { report: '3', why: 'routes', application: 7 }, status: 'done', createdAt: '2026-12-09T10:15:00Z', startedAt: '2026-12-09T10:15:00Z', endedAt: '2026-12-09T10:19:00Z' }),
    [`ui-state/runs/${RUN}/cover-draft.md`]: MARKED,
    [`ui-state/runs/${RUN}/output.md`]: MARKED,
  });
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const page = (await get(app.port, '/career/applications/7/cover-draft')).body;
    assert.match(page, /<textarea id="letter-text" name="letter"[^>]*>Dear team,/);
    assert.match(page, /data-copy="letter-text"[^>]*>Copy letter/);
    assert.match(page, /Make a PDF of this letter/);
    assert.ok(page.indexOf('Before you send') > page.indexOf('letter-text'));
    assert.ok(page.indexOf('Internal note') > page.indexOf('How Claude wrote this'));
    assert.doesNotMatch(page, /&lt;&lt;/);
    const run = (await get(app.port, `/career/runs/${RUN}`)).body;
    assert.match(run, /href="\/career\/applications\/7\/cover-draft">Read your letter/);
    assert.match(run, /<summary>How Claude wrote this/);

    assert.equal((await post(app.port, '/career/do/cover-pdf', { n: '7', runId: RUN, letter: '  ' })).status, 400);
    const sent = await post(app.port, '/career/do/cover-pdf', { n: '7', runId: RUN, letter: 'Dear team,\r\n\r\nMy own words.' });
    assert.equal(sent.status, 303, sent.body);
    assert.match(sent.headers.location, /^\/career\/confirm\//);
    const inputs = join(t.dataDir, 'ui-state', 'inputs');
    const payload = JSON.parse(readFileSync(join(inputs, readdirSync(inputs)[0], 'cover-payload.json'), 'utf8'));
    assert.equal(payload.letter.body, 'Dear team,\n\nMy own words.');
    assert.equal(payload.candidate.name, 'Mia Sample');
    assert.equal(payload.letter.company, 'Example Co');
    assert.deepEqual(payload.user_inputs, ['routes']);
    assert.equal(payload.country, 'DE');
    // the changed text stays in the box, so Cancel does not lose it
    assert.match((await get(app.port, '/career/applications/7/cover-draft')).body, />Dear team,\n\nMy own words\.<\/textarea>/);
  } finally { await app.close(); t.cleanup(); }
});

test('a refused letter says what to change in plain words', () => {
  const seq = { ok: false, failed: { message: 'Fact check failed for cover letter: metric-like claims absent from sources: 4 years, 2 days. These claims are not in cv.md.' }, changed: [] };
  const said = summarize({ action: 'cover-pdf', steps: [{}] }, seq);
  assert.match(said, /^No PDF was made\. Your CV does not show this: 4 years, 2 days\./);
  assert.doesNotMatch(said, /cv\.md/);
});

test('what the CV does not show is listed with the two buttons; only that list can be confirmed', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/data/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | 2026-12-01 | Example Co | Engineer | 4.0/5 | Evaluated | ❌ | [3](reports/003-example-co-2026-12-01.md) | |\n',
    'career/reports/003-example-co-2026-12-01.md': '# Evaluation: Example Co\n',
    'career/config/profile.yml': 'candidate:\n  full_name: "Mia Sample"\n',
    [`ui-state/runs/${RUN}/meta.json`]: JSON.stringify({ id: RUN, kind: 'cover', lane: 'claude', label: 'x', params: { report: '3' }, status: 'done', createdAt: '2026-12-09T10:15:00Z' }),
    [`ui-state/runs/${RUN}/cover-draft.md`]: MARKED,
    [`ui-state/runs/${RUN}/letter-edited.txt`]: 'I have 9 years.',
    [`ui-state/runs/${RUN}/letter-check.json`]: JSON.stringify({ letter: 'I have 9 years.', unsupported: ['9 years'] }),
  });
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const page = (await get(app.port, '/career/applications/7/cover-draft')).body;
    assert.match(page, /<li>9 years<\/li>/);
    assert.ok(page.indexOf('Change the letter') < page.indexOf('These are true, make the PDF'));
    assert.match(page, /formaction="\/career\/do\/cover-pdf-confirmed"/);
    const sent = await post(app.port, '/career/do/cover-pdf-confirmed', { n: '7', runId: RUN, letter: 'I have 9 years.' });
    assert.equal(sent.status, 303, sent.body);
    assert.match(sent.headers.location, /^\/career\/confirm\//);
  } finally { await app.close(); t.cleanup(); }
});
