import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { makeTemp, writeFiles } from './helpers.mjs';
import { readInbox, seniorityFromTitle, firstSeenMap, sourceFromUrl } from '../src/data/inbox.mjs';

const TODAY = '2026-12-09';
function run(files, today = TODAY) {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, files);
    return readInbox(t.dataDir, today);
  } finally { t.cleanup(); }
}
const PIPE = (body) => `# Pipeline\n\n## Pending\n\n${body}\n\n## Processed\n\n- [ ] https://example.com/old | Old Co | Old role\n`;

test('open and skipped lines, full and short shapes', () => {
  const r = run({
    'career/data/pipeline.md': PIPE([
      '- [ ] https://boards.greenhouse.io/acme/jobs/1 | Acme | Senior Engineer | Berlin | EUR 90k | posted: 2026-12-01 | note: hello',
      '- [x] https://example.com/jobs/2 | Beta | Junior Analyst',
      '- [ ] https://example.com/jobs/3',
    ].join('\n')),
  });
  assert.equal(r.state, 'ok');
  assert.equal(r.items.length, 3);
  const [a, b, c] = r.items;
  assert.deepEqual([a.company, a.role, a.location, a.compensation, a.posted, a.note, a.source, a.skipped],
    ['Acme', 'Senior Engineer', 'Berlin', 'EUR 90k', '2026-12-01', 'hello', 'greenhouse', false]);
  assert.equal(a.seniority, 'senior');
  assert.equal(a.age, 8);
  assert.equal(a.line, 5);
  assert.equal(b.skipped, true);
  assert.equal(b.seniority, 'junior');
  assert.deepEqual([c.company, c.role, c.location, c.date, c.age, c.seniority, c.skipped], ['', '', '', null, null, null, false]);
});

test('labeled segment in the location slot is not a location', () => {
  const [a] = run({ 'career/data/pipeline.md': PIPE('- [ ] https://example.com/1 | A | B | posted: 2026-11-30') }).items;
  assert.equal(a.location, '');
  assert.equal(a.posted, '2026-11-30');
});

test('only the Pending part is read; other shapes are ignored', () => {
  const r = run({
    'career/data/pipeline.md': PIPE([
      '- [ ] ~~https://example.com/exp | A | B~~',
      '- [ ] #12 | https://example.com/x | A | B',
      'free text',
    ].join('\n')),
  });
  assert.deepEqual(r.items, []);
  assert.equal(r.summaries, 0);
});

test('company first lines: tag, role, location, labels, address anywhere', () => {
  const r = run({
    'career/data/pipeline.md': PIPE([
      '- [ ] Acme GmbH [Q12] | Staff Engineer | Berlin | posted: 2026-12-07 | note: hi',
      '- [ ] Beta | Analyst | Remote | see [posting](https://example.com/jobs/9) now.',
      '- [x] Gamma | Intern | Munich | http://example.com/plain',
      '- [ ] Delta | Lead',
      '- [ ] Eps | Dev | Hamburg | extra one | extra two',
    ].join('\n')),
  });
  const [a, b, c, d, e] = r.items;
  assert.deepEqual([a.shape, a.company, a.tag, a.role, a.location, a.posted, a.note, a.url, a.link, a.seniority],
    ['company', 'Acme GmbH', 'Q12', 'Staff Engineer', 'Berlin', '2026-12-07', 'hi', '', null, 'staff']);
  assert.deepEqual([b.company, b.tag, b.location, b.url, b.link], ['Beta', '', 'Remote', 'https://example.com/jobs/9', 'https://example.com/jobs/9']);
  assert.deepEqual([c.skipped, c.url, c.link, c.location], [true, 'http://example.com/plain', null, 'Munich']);
  assert.deepEqual([d.role, d.location, d.dup], ['Lead', '', false]);
  assert.deepEqual(e.extra, ['extra one', 'extra two']);
});

test('summary lines are skipped and counted', () => {
  const long = 'x'.repeat(201);
  const r = run({
    'career/data/pipeline.md': PIPE([
      '- [x] batch (x): Acme (#12); Beta (#13)',
      `- [ ] ${long} | A | B`,
      '- [ ] Real | Role',
    ].join('\n')),
  });
  assert.equal(r.summaries, 2);
  assert.deepEqual(r.items.map((i) => i.company), ['Real']);
});

test('address inside a company first line gives first seen date and source', () => {
  const r = run({
    'career/data/pipeline.md': PIPE('- [ ] Acme | Dev | https://jobs.lever.co/acme/1'),
    'career/data/scan-history.tsv': 'https://jobs.lever.co/acme/1\t2026-12-04\tp\n',
  });
  assert.deepEqual([r.items[0].source, r.items[0].firstSeen, r.items[0].location], ['lever', '2026-12-04', '']);
});

test('a URL that is not https is kept as text and never a link', () => {
  const r = run({
    'career/data/pipeline.md': PIPE([
      '- [ ] http://example.com/plain | A | B',
      '- [ ] javascript:alert(1) | A | B',
      '- [ ] local:jds/some-job.md | A | B',
      '- [ ] https://example.com/ok | A | B',
    ].join('\n')),
  });
  assert.deepEqual(r.items.map((i) => i.link), [null, null, null, 'https://example.com/ok']);
  assert.equal(r.items[1].url, 'javascript:alert(1)');
});

test('first seen date from scan-history.tsv (earliest, header skipped); posted date wins', () => {
  const r = run({
    'career/data/pipeline.md': PIPE('- [ ] https://example.com/1 | A | B\n- [ ] https://example.com/2 | C | D | | | posted: 2026-12-08'),
    'career/data/scan-history.tsv': 'url\tfirst_seen\tportal\ntruncated\nhttps://example.com/1\t2026-12-05\tp\nhttps://example.com/1\t2026-12-02\tp\nhttps://example.com/2\t2026-12-01\tp\n',
  });
  assert.equal(r.items[0].firstSeen, '2026-12-02');
  assert.equal(r.items[0].age, 7);
  assert.equal(r.items[1].date, '2026-12-08');
  assert.equal(r.items[1].firstSeen, '2026-12-01');
});

test('repeat URL is flagged, missing file and CRLF', () => {
  const r = run({ 'career/data/pipeline.md': '## Pending\r\n- [ ] https://example.com/1 | A | B\r\n- [ ] https://example.com/1 | A | B\r\n' });
  assert.deepEqual(r.items.map((i) => [i.dup, i.company]), [[false, 'A'], [true, 'A']]);
  assert.equal(r.items[0].role, 'B');
  assert.equal(run({}).state, 'missing');
});

test('no Pending heading gives no items; pipeline.md also read from career root', () => {
  assert.deepEqual(run({ 'career/pipeline.md': '- [ ] https://example.com/1 | A | B\n' }).items, []);
  assert.equal(run({ 'career/pipeline.md': '## Pending\n- [ ] https://example.com/1 | A | B\n' }).items.length, 1);
});

test('a 6 MB file gives the too-big state; a too-big history only loses first seen', () => {
  const big = 'x'.repeat(6 * 1024 * 1024);
  const r = run({ 'career/data/pipeline.md': big });
  assert.deepEqual([r.state, r.items], ['too-big', []]);
  const h = run({ 'career/data/pipeline.md': PIPE('- [ ] https://example.com/1 | A | B'), 'career/data/scan-history.tsv': big });
  assert.equal(h.state, 'ok');
  assert.equal(h.historyTooBig, true);
  assert.equal(h.items[0].firstSeen, null);
});

test('markup in fields stays plain text and control characters go', () => {
  const [a] = run({ 'career/data/pipeline.md': PIPE('- [ ] https://example.com/1 | <script>x</script>\u0007 | <b>r</b>') }).items;
  assert.equal(a.company, '<script>x</script>');
});

test('seniority words, aliases and priority', () => {
  assert.equal(seniorityFromTitle('Head of Data'), 'head');
  assert.equal(seniorityFromTitle('Sr. Staff Engineer'), 'staff');
  assert.equal(seniorityFromTitle('Principal Engineer'), 'principal');
  assert.equal(seniorityFromTitle('Software Engineering Intern'), 'intern');
  assert.equal(seniorityFromTitle('Jr Dev'), 'junior');
  assert.equal(seniorityFromTitle('Leadership Coach'), null);
  assert.equal(seniorityFromTitle(''), null);
});

test('source and firstSeenMap helpers', () => {
  assert.equal(sourceFromUrl('https://jobs.lever.co/x'), 'lever');
  assert.equal(sourceFromUrl('https://greenhouse.io.example.com/x'), null);
  assert.equal(sourceFromUrl('local:jds/a.md'), null);
  assert.equal(firstSeenMap(null).size, 0);
});

test('hostile inputs finish fast (80 KB and 400 KB)', () => {
  const shapes = {
    spaces: (n) => `- [ ]${' '.repeat(n)}`,
    'spaces then url': (n) => `- [ ] ${' '.repeat(n)}https://example.com/x`,
    pipes: (n) => `- [ ] https://example.com/x${'|'.repeat(n)}`,
    'long cell': (n) => `- [ ] https://example.com/x | ${'a '.repeat(n / 2)} | ${'senior '.repeat(n / 7)}`,
    'labels': (n) => `- [ ] https://example.com/x | a | b${' | note:'.repeat(n / 7)}`,
    'many lines': (n) => '- [ ] https://example.com/x | a | b\n'.repeat(n / 36),
    'many headings': (n) => '##\t\n'.repeat(n / 3),
    'tabs': (n) => `${'\t'.repeat(n)}`,
    'company first': (n) => `- [ ] ${'a '.repeat(n / 4)} | ${'http://'.repeat(n / 14)}`,
    'urls run': (n) => `- [ ] Co | R | ${'https://a.b/'.repeat(n / 12)}`,
    'brackets': (n) => `- [ ] ${'['.repeat(n)}`,
    'hash parens': (n) => `- [ ] ${'(#'.repeat(n / 2)}`,
    'dates': (n) => `- [ ] https://example.com/x | a | b | posted: ${'2026-'.repeat(n / 5)}`,
  };
  // The first call in a process pays a one time start cost (about 150 ms, more under load); warm up so only the pattern work is timed.
  for (const make of Object.values(shapes)) run({ 'career/data/pipeline.md': `## Pending\n${make(2000)}\n`, 'career/data/scan-history.tsv': make(2000) });
  for (const n of [80_000, 400_000]) {
    for (const [name, make] of Object.entries(shapes)) {
      const pipe = `## Pending\n${make(n)}\n`;
      // Median of 3 runs: one slow run from machine load cannot fail the test; a slow pattern is slow every time.
      const times = [];
      let r;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        r = run({ 'career/data/pipeline.md': pipe, 'career/data/scan-history.tsv': make(n) });
        times.push(performance.now() - t0);
      }
      const ms = times.sort((a, b) => a - b)[1];
      assert.ok(r.state === 'ok', name);
      // A slow pattern gives seconds; normal input takes tens of ms, so 1000 ms leaves room for a loaded machine.
      assert.ok(ms < 1000, `${name} at ${n} took ${ms.toFixed(0)} ms (median of 3)`);
    }
  }
});

test('blocked lines ([!]) are read in both shapes and keep their note', () => {
  const r = run({
    'career/data/pipeline.md': PIPE([
      '- [!] https://example.com/job \u2014 Error: login required',
      '- [!] https://example.com/b | Beta | Analyst | Berlin | note: paste the text',
      '- [!] Gamma [Q5] | Dev | Remote | login wall',
      '- [ ] Open | Role',
      '- [x] Done | Role',
    ].join('\n')),
  });
  assert.equal(r.items.length, 5);
  const [a, b, c, d, e] = r.items;
  assert.deepEqual([a.blocked, a.skipped, a.shape, a.note, a.link], [true, false, 'url', 'Error: login required', 'https://example.com/job']);
  assert.deepEqual([b.blocked, b.company, b.note], [true, 'Beta', 'paste the text']);
  assert.deepEqual([c.blocked, c.shape, c.company, c.tag, c.note], [true, 'company', 'Gamma', 'Q5', 'login wall']);
  assert.deepEqual([d.blocked, e.blocked, e.skipped], [false, false, true]);
});
