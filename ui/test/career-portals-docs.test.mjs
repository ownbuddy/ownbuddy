// Portals, documents and the usage meter (task W8, part two). Made-up data only; the home folder is never read.
import { forgetReads } from '../src/run/read-cache.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { listDocuments, findDocument } from '../src/data/documents.mjs';
import { usageSection, usageTotals } from '../src/pages/career-settings-usage.mjs';
import { claudeUsageTokens } from '../src/data/claude-usage.mjs';
import { runKind as portalCheck, parseHealth } from '../src/run/run-kinds/portal-check.mjs';
import { runKind as portalFind, parseSuggestion } from '../src/run/run-kinds/portal-find.mjs';
import { WRITE_KINDS } from '../src/run/exec.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';

const TOKEN = 'e'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const PORTALS = `# my comments
title_filter:
  positive:
    - "AI"
location_filter:
  block_hard:
    - "Mars"
tracked_companies:
  - name: Example Co
    careers_url: https://boards.example.com/old
  - name: Other Co
    careers_url: https://example.org/jobs
`;

async function setup({ runs } = {}) {
  const f = makeFakeRoot();
  made.push(f.root);
  const career = join(f.dataDir, 'career');
  mkdirSync(join(career, 'output'), { recursive: true });
  mkdirSync(join(career, 'data'), { recursive: true });
  writeFileSync(join(career, 'portals.yml'), PORTALS);
  const answer = (file, obj) => { forgetReads(); writeFileSync(join(f.jobSearchDir, `answer-${file}.json`), JSON.stringify(obj)); };
  answer('ui-read.mjs', { ok: true, command: 'portals', configured: true,
    companies: [{ name: 'Example Co', enabled: true, url: 'https://boards.example.com/old', host: 'boards.example.com' }, { name: 'Evil <script>alert(1)</script> Co', enabled: false, url: '', host: '' }],
    filters: { positive: ['AI', '<b>x</b>'], negative: [], allow: [], block: [], alwaysAllow: [], blockHard: ['Mars'] } });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, scriptReads: { clear: () => {} }, ...(runs ? { runs } : {}) });
  const post = (path, body = '') => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  return { f, app, post, career, answer, close: () => app.close() };
}

const getBinary = (port, path) => new Promise((ok, fail) => {
  const req = request({ host: '127.0.0.1', port, path, method: 'GET', setHost: false, headers: { Host: `localhost:${port}` } }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.on('error', fail); req.end();
});

test('documents: empty folder, listing, kinds, symlinks and odd files left out', async () => {
  const t = await setup();
  try {
    assert.match((await get(t.app.port, '/career/documents')).body, /No PDF has been made yet/);
    const out = join(t.career, 'output');
    writeFileSync(join(out, 'cv-example-co.pdf'), '%PDF-1.4 made up');
    writeFileSync(join(out, 'cover-example-co.pdf'), '%PDF-1.4 made up');
    writeFileSync(join(out, 'notes.txt'), 'not a pdf');
    writeFileSync(join(out, 'evil<b>.pdf'), 'x');
    writeFileSync(join(t.f.root, 'outside.pdf'), '%PDF-1.4 outside');
    symlinkSync(join(t.f.root, 'outside.pdf'), join(out, 'link.pdf'));
    writeFileSync(join(t.career, 'data', 'pdf-index.tsv'), '7\toutput/cv-example-co.pdf\tx\tletter\t2026-12-01\tcv\n');
    const docs = listDocuments(t.f.dataDir);
    assert.deepEqual(docs.map((d) => d.filename).sort(), ['cover-example-co.pdf', 'cv-example-co.pdf']);
    assert.equal(docs.find((d) => d.filename === 'cv-example-co.pdf').reportId, '7');
    assert.equal(docs.find((d) => d.filename === 'cover-example-co.pdf').kind, 'cover');
    const page = await get(t.app.port, '/career/documents');
    assert.match(page.body, /cv-example-co\.pdf/);
    assert.ok(!/link\.pdf|outside\.pdf/.test(page.body));
    const cv = await get(t.app.port, '/career/documents?tab=cv');
    assert.ok(!/cover-example-co/.test(cv.body.split('<main>')[1]));
  } finally { await t.close(); }
});

test('documents: a PDF opens with the safe headers; bad ids, non PDF files and traversal never give a PDF', async () => {
  const t = await setup();
  try {
    const out = join(t.career, 'output');
    writeFileSync(join(out, 'cv-ok.pdf'), '%PDF-1.4 made up');
    writeFileSync(join(out, 'cv-fake.pdf'), 'this is text, not a pdf');
    const ok = findDocument(t.f.dataDir, listDocuments(t.f.dataDir).find((d) => d.filename === 'cv-ok.pdf').id);
    assert.ok(ok);
    const r = await getBinary(t.app.port, `/career/documents/${ok.id}/pdf`);
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-type'], 'application/pdf');
    assert.match(r.headers['content-disposition'], /^inline; filename="cv-ok\.pdf"$/);
    assert.match(r.headers['content-security-policy'], /plugin-types application\/pdf/);
    assert.equal(r.body.subarray(0, 5).toString(), '%PDF-');
    const fake = listDocuments(t.f.dataDir).find((d) => d.filename === 'cv-fake.pdf');
    const notPdf = async (path) => { const x = await getBinary(t.app.port, path); assert.ok(x.status === 404 || (x.status === 200 && /text\/html/.test(x.headers['content-type'])), path); assert.ok(!x.body.toString().startsWith('%PDF-'), path); return x; };
    assert.match((await notPdf(`/career/documents/${fake.id}/pdf`)).body.toString(), /not in the output folder/);
    for (const id of ['0000000000000000', 'cv-ok.pdf', '..', '%2e%2e%2fetc']) await notPdf(`/career/documents/${id}/pdf`);
    assert.equal(findDocument(t.f.dataDir, '../../etc/passwd'), null);
  } finally { await t.close(); }
});

test('usage meter: counts from a made-up projects folder, never message text', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ownbuddy-usage-'));
  made.push(root);
  mkdirSync(join(root, 'proj-a'), { recursive: true });
  const now = Date.parse('2026-12-10T12:00:00Z');
  const line = (ts, usage, text) => JSON.stringify({ timestamp: new Date(ts).toISOString(), message: { role: 'assistant', content: text, usage } });
  writeFileSync(join(root, 'proj-a', 'one.jsonl'), [
    line(now - 3600e3, { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000 }, 'SECRET MESSAGE TEXT'),
    line(now - 3 * 24 * 3600e3, { input_tokens: 10, output_tokens: 5 }, 'ANOTHER SECRET'),
    line(now - 30 * 24 * 3600e3, { input_tokens: 999 }, 'too old'),
    'not json "usage"',
    '',
  ].join('\n'));
  const totals = await usageTotals(root, () => now);
  assert.deepEqual(totals.window5h, { tokens: 1150, messages: 1 });
  assert.deepEqual(totals.window7d, { tokens: 1165, messages: 2 });
  const h = (await usageSection({ usageRoot: root })).__html;
  assert.match(h, /Claude usage/);
  assert.match(h, /counts only/i);
  assert.ok(!/SECRET|ANOTHER/.test(h));
  assert.ok(!/ style=/.test(h));
  assert.equal(claudeUsageTokens({ input_tokens: -5, output_tokens: 'x', cache_read_input_tokens: 7 }), 7);
  const empty = (await usageSection({ usageRoot: join(root, 'does-not-exist') })).__html;
  assert.match(empty, /0 messages/);
});

test('portals page: companies, filters and forms; every field escaped; each button posts to the right action', async () => {
  const t = await setup();
  try {
    const r = await get(t.app.port, '/career/portals');
    assert.equal(r.status, 200);
    assert.ok(!/<script>alert/.test(r.body));
    assert.match(r.body, /Evil &lt;script&gt;alert\(1\)&lt;\/script&gt; Co/);
    assert.match(r.body, /&lt;b&gt;x&lt;\/b&gt;/);
    assert.match(r.body, /action="\/career\/do\/portals-filters"/);
    assert.match(r.body, /action="\/career\/do\/portals-set-url"/);
    assert.match(r.body, /name="kind" value="portal-check"/);
    assert.match(r.body, /name="kind" value="portal-find"/);
    assert.match(r.body, /Not checked yet/);
    assert.ok(!/ style=/.test(r.body));
  } finally { await t.close(); }
});

test('portals page: no portals.yml and a failing script are plain lines', async () => {
  const t = await setup();
  try {
    t.answer('ui-read.mjs', { ok: true, command: 'portals', configured: false, companies: [], filters: {} });
    assert.match((await get(t.app.port, '/career/portals')).body, /There is no job boards list yet/);
    t.f.setMode('fail');
    assert.match((await get(t.app.port, '/career/portals')).body, /could not be read/);
  } finally { await t.close(); }
});

test('portals page shows the last health check from a finished run', async () => {
  const runs = {
    list: () => [{ id: '20261210-100000-abcdef01', kind: 'portal-check', status: 'done', createdAt: '2026-12-10T10:00:00Z', endedAt: '2026-12-10T10:01:00Z' }],
    readFile: () => JSON.stringify({ companies: [{ name: 'Example Co', status: 'broken', detail: 'slug not found' }] }),
  };
  const t = await setup({ runs });
  try {
    const r = await get(t.app.port, '/career/portals');
    assert.match(r.body, /Does not answer/);
    assert.match(r.body, /slug not found/);
    assert.match(r.body, /href="\/career\/runs\/20261210-100000-abcdef01"/);
  } finally { await t.close(); }
});

test('portals-set-url end to end: confirm page with before and after, dry run, exact argv', async () => {
  const t = await setup();
  try {
    const r = await t.post('/career/do/portals-set-url', `name=Example+Co&url=${encodeURIComponent('https://jobs.example.com/careers')}&back=/career/portals`);
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /Example Co: https:\/\/boards\.example\.com\/old/);
    assert.match(page.body, /https:\/\/jobs\.example\.com\/careers/);
    assert.match(page.body, /may not be able to read jobs from this address/);
    assert.deepEqual(t.f.calls().map((c) => c.argv), [['portals-set-url', '--name', 'Example Co', '--to', 'https://jobs.example.com/careers', '--dry-run', '--json']]);
    assert.equal((await t.post(r.headers.location)).status, 303);
    assert.deepEqual(t.f.calls().filter((c) => !c.argv.includes('--dry-run')).map((c) => c.argv), [['portals-set-url', '--name', 'Example Co', '--to', 'https://jobs.example.com/careers', '--json']]);
    assert.equal(t.f.calls().at(-1).script, 'ui-write.mjs');
  } finally { await t.close(); }
});

test('portals-set-url refuses an unknown company, a plain http address and a script address', async () => {
  const t = await setup();
  try {
    for (const body of ['name=Nobody&url=https://x.example.com', 'name=Example+Co&url=http://x.example.com', 'name=Example+Co&url=javascript:alert(1)', 'name=Example+Co&url=', 'url=https://x.example.com']) {
      assert.equal((await t.post('/career/do/portals-set-url', body)).status, 400, body);
    }
    assert.equal(t.f.calls().length, 0);
  } finally { await t.close(); }
});

test('portals-filters end to end: before and after rows, only changed lists are sent, a no change plan does nothing', async () => {
  const t = await setup();
  try {
    const r = await t.post('/career/do/portals-filters', `positive=${encodeURIComponent('AI\nData\nai\n\n')}&blockHard=Mars&back=/career/portals`);
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /Title words to keep: AI\s+→\s+AI, Data/);
    assert.ok(!/Places never allowed/.test(page.body.split('Technical details')[0]), 'an unchanged list is not listed');
    const dry = t.f.calls()[0].argv;
    assert.deepEqual(dry, ['portals-filters', '--dry-run', '--json']); // the lists come on standard input, not in the argument list
    t.f.setMode('ok', { recordStdin: true });
    await t.post(r.headers.location);
    const real = t.f.calls().filter((c) => !c.argv.includes('--dry-run'));
    assert.equal(real.length, 1);
    assert.deepEqual(real[0].argv, ['portals-filters', '--json']);
    assert.deepEqual(JSON.parse(readFileSync(join(t.f.root, 'stdin.txt'), 'utf8').split('\n--end--')[0]), { positive: ['AI', 'Data'] });
    const same = await t.post('/career/do/portals-filters', 'positive=AI&back=/career/portals');
    const sp = await get(t.app.port, same.headers.location);
    assert.match(sp.body, /already like this/);
    assert.equal((await t.post('/career/do/portals-filters', 'back=/career/portals')).status, 400);
  } finally { await t.close(); }
});

test('portals-add: plan sentence and rows, dry run first, exact argv, the dry sentence is shown, bad and listed names refused', async () => {
  const t = await setup();
  try {
    t.answer('ui-write.mjs', { ok: true, changed: false, added: 0, sentence: 'Made Up Inc has a recruitee job board with 3 open jobs: https://made-up.recruitee.com. Few jobs: check it is really their board.' });
    const r = await t.post('/career/do/portals-add', 'name=Made+Up+Inc&back=/career/portals');
    const page = await get(t.app.port, r.headers.location); // a 303 with a confirm address
    for (const re of [/Add Made Up Inc to your company list\./, /A copy of the old job boards list is kept/, /Made Up Inc has a recruitee job board with 3 open jobs/]) assert.match(page.body, re);
    assert.deepEqual(t.f.calls().map((c) => c.argv), [['portals-add', '--name', 'Made Up Inc', '--dry-run', '--json']]);
    await t.post(r.headers.location); assert.deepEqual(t.f.calls().at(-1).argv, ['portals-add', '--name', 'Made Up Inc', '--json']);
    for (const body of ['name=', 'name=-bad', 'name=a%2Fb', 'name=Example+Co', 'name=example+co']) assert.equal((await t.post('/career/do/portals-add', body)).status, 400, body);
  } finally { await t.close(); }
});
test('write kinds build exact argv and refuse bad values', () => {
  assert.deepEqual(WRITE_KINDS.portalsSetUrl({ name: 'A Co', url: 'https://a.example.com' }).args.map((a) => (typeof a === 'string' ? a : a.value)), ['portals-set-url', '--name', 'A Co', '--to', 'https://a.example.com', '--json']);
  assert.ok(WRITE_KINDS.portalsSetUrl({ name: 'A', url: 'http://a.example.com' }).error);
  assert.ok(WRITE_KINDS.portalsSetUrl({ name: '', url: 'https://a.example.com' }).error);
  assert.deepEqual(WRITE_KINDS.portalsAdd({ name: 'A Co', dryRun: true }).args.map((a) => (typeof a === 'string' ? a : a.value)), ['portals-add', '--name', 'A Co', '--dry-run', '--json']);
  assert.ok(WRITE_KINDS.portalsAdd({ name: '-A' }).error);
  assert.ok(WRITE_KINDS.portalsFilters({}).error);
  assert.ok(WRITE_KINDS.portalsFilters({ input: { file: 'x.json' } }).error);
  assert.equal(WRITE_KINDS.portalsFilters({ input: { inputId: '20261209-000000-00000000', file: 'x.json' } }).stdinFile.file, 'x.json');
  assert.deepEqual(WRITE_KINDS.followupRemove({ num: 3 }).args, ['remove', '3', '--json']);
  assert.ok(WRITE_KINDS.followupRemove({ num: '3; rm' }).error);
  assert.equal(WRITE_KINDS.followupRemove({ num: 3 }).key, 'followupLog');
});

test('run kind portal-check: node run of verify-portals with no flags; the output becomes a list', () => {
  const b = portalCheck.build({});
  assert.deepEqual([b.program, b.key, b.args], ['node', 'verifyPortals', []]);
  const list = parseHealth('Checking...\n  ✅ Example Co — greenhouse (12 jobs)\n  🟡 Quiet Co — live but empty\n  ❌ Broken Co — 404\n  ➖ Skip Co — skipped\nsummary line');
  assert.deepEqual(list.map((c) => c.status), ['live', 'empty', 'broken', 'skipped']);
  const fin = portalCheck.finalize('  ❌ Broken Co — 404\n');
  assert.deepEqual(JSON.parse(fin.artifacts['health.json']).companies, [{ name: 'Broken Co', status: 'broken', detail: '404' }]);
  assert.equal(fin.proposal, null);
  assert.equal(RUN_KINDS['portal-check'].lane, 'scan');
});

test('run kind portal-find: --add with the name; a found board becomes a confirmed portalsSetUrl proposal', () => {
  assert.ok(portalFind.build({ name: '' }).error);
  assert.ok(portalFind.build({ name: '--strict' }).error);
  const b = portalFind.build({ name: 'Example Co' });
  assert.deepEqual([b.program, b.key, b.args[0], b.args[1].value], ['node', 'verifyPortals', '--add', 'Example Co']);
  const out = "Probing 3 slug candidate(s)...\n\n  ✅ greenhouse: exampleco (14 jobs)\n\nSuggested: careers_url for greenhouse → slug 'exampleco'\n";
  assert.equal(parseSuggestion(out).url, 'https://job-boards.greenhouse.io/exampleco');
  const fin = portalFind.finalize(out, { params: { name: 'Example Co' } });
  assert.deepEqual(fin.proposal.steps, [{ kind: 'portalsSetUrl', params: { name: 'Example Co', url: 'https://job-boards.greenhouse.io/exampleco' } }]);
  const none = portalFind.finalize('  ❌ No slug variant resolved on any ATS. Check the careers_url manually.\n', { params: { name: 'Example Co' } });
  assert.equal(none.proposal, null);
  assert.equal(parseSuggestion("Suggested: careers_url for evil → slug '../x'"), null);
});

test('portals-filters with lists longer than one argument may be: staged in ui-state/inputs and piped, never in argv', async () => {
  const t = await setup();
  try {
    const long = Array.from({ length: 50 }, (_, i) => `Title word number ${i} ${'x'.repeat(40)}`);
    const body = `positive=${encodeURIComponent(long.join('\n'))}&block=${encodeURIComponent(long.map((x) => `${x}b`).join('\n'))}&back=/career/portals`;
    const r = await t.post('/career/do/portals-filters', body);
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.equal(page.status, 200);
    t.f.setMode('ok', { recordStdin: true });
    await t.post(r.headers.location);
    const real = t.f.calls().filter((c) => !c.argv.includes('--dry-run'));
    assert.equal(real.length, 1);
    assert.deepEqual(real[0].argv, ['portals-filters', '--json']);
    const sent = JSON.parse(readFileSync(join(t.f.root, 'stdin.txt'), 'utf8').split('\n--end--')[0]);
    assert.ok(JSON.stringify(sent).length > 2000);
    assert.equal(sent.positive.length, 50);
    assert.ok(readdirSync(join(t.f.dataDir, 'ui-state', 'inputs')).length >= 1);
    assert.equal(existsSync(join(t.f.dataDir, 'ui-state', 'runs')), false); // staged inputs never sit among the runs
  } finally { await t.close(); }
});
