import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, writeFiles } from './helpers.mjs';

const TRACKER = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-01 | Acme Example | Engineer | 4.2/5 | Evaluated | | [001](reports/001-acme-2026-12-01.md) | |
| 2 | 2026-12-02 | Beta Example | Analyst | 3.0/5 | Applied | | | |
`;
const REPORT = '# Report\n\n**URL:** https://example.com/job/1\n';
const PROFILE = 'candidate:\n  full_name: "Jane Example"\n  email: "jane@example.com"\n  phone: "+49 111 222"\ncompensation:\n  target: "99999"\n';
const CV = '# CV\n\n## Experience\n\n### Dev at Foo <script>x</script>\n- built things\n\n## Education\n\n- BSc Example\n';

const fake = (saved, draft = null) => ({
  applicationAnswers: async (_p, o) => (o?.draft ? { ok: true, data: draft } : { ok: true, data: saved }),
});
async function setup(opts = {}, files = {}) {
  const app = await startApp(opts);
  writeFiles(app.temp.dataDir, {
    'career/data/applications.md': TRACKER,
    'career/reports/001-acme-2026-12-01.md': REPORT,
    'career/config/profile.yml': PROFILE,
    'career/cv.md': CV,
    ...files,
  });
  return app;
}

test('full page: copy blocks, contact, work, education, no compensation, no style', async () => {
  const app = await setup({ scriptReads: fake({ freeText: [{ question: 'Why us?', answer: 'Because <b>x</b>' }], files: [{ label: 'CV', value: 'cv.pdf' }] }) });
  try {
    const r = await get(app.port, '/career/applications/1/apply');
    assert.equal(r.status, 200);
    assert.match(r.body, /never fills or sends a form/);
    assert.match(r.body, /Why us\?/);
    assert.match(r.body, /Because &lt;b&gt;x&lt;\/b&gt;/);
    assert.doesNotMatch(r.body, />draft</);
    assert.match(r.body, /https:\/\/example\.com\/job\/1/);
    assert.match(r.body, /Jane Example/);
    assert.match(r.body, /\+49111222/);
    assert.match(r.body, /Dev at Foo &lt;script&gt;x&lt;\/script&gt;/);
    assert.match(r.body, /BSc Example/);
    assert.doesNotMatch(r.body, /99999/);
    assert.doesNotMatch(r.body, /style=/);
    assert.match(r.body, /name="status" value="Applied"/);
    assert.match(r.body, /name="back" value="\/career\/applications\/1\/apply"/);
    assert.match(r.body, /name="csrf"/);
  } finally { await app.close(); }
});

test('draft answers are labelled when nothing is saved', async () => {
  const app = await setup({ scriptReads: fake(null, { freeText: [{ question: 'Q1', answer: 'drafted' }] }) });
  try {
    const r = await get(app.port, '/career/applications/1/apply');
    assert.match(r.body, /drafted/);
    assert.match(r.body, /draft/i);
    assert.match(r.body, /check before pasting/);
  } finally { await app.close(); }
});

test('no answers, failing read, no report, no profile, no cv each give a note', async () => {
  let app = await setup({ scriptReads: fake(null, null) });
  try {
    assert.match((await get(app.port, '/career/applications/1/apply')).body, /No answers saved or drafted/);
  } finally { await app.close(); }
  app = await setup({ scriptReads: { applicationAnswers: async () => ({ ok: false, message: 'boom' }) } });
  try {
    assert.match((await get(app.port, '/career/applications/1/apply')).body, /not available right now: boom/);
  } finally { await app.close(); }
  app = await setup({ scriptReads: fake(null) }, {});
  try {
    const r = await get(app.port, '/career/applications/2/apply');
    assert.equal(r.status, 200);
    assert.match(r.body, /No answers saved or drafted/);
    assert.match(r.body, /No link saved/);
  } finally { await app.close(); }
  app = await startApp({ scriptReads: fake(null) });
  try {
    writeFiles(app.temp.dataDir, { 'career/data/applications.md': TRACKER });
    const r = await get(app.port, '/career/applications/1/apply');
    assert.equal(r.status, 200);
    assert.match(r.body, /No profile found/);
    assert.match(r.body, /No CV found/);
  } finally { await app.close(); }
});

test('Mark Applied hidden at Applied or later; unknown number is 404', async () => {
  const app = await setup({ scriptReads: fake(null) });
  try {
    const r = await get(app.port, '/career/applications/2/apply');
    assert.doesNotMatch(r.body, /Mark Applied/);
    assert.equal((await get(app.port, '/career/applications/99/apply')).status, 404);
  } finally { await app.close(); }
});
