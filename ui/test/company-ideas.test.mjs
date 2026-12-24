// Job hunt G5: Find more companies like my best matches. The company-ideas run kind (best matches, prompt, parse), the
// Companies tab of Find jobs (start form, ideas with one Add form each, already in the list) and the task link. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bestMatches, readIdeas, runKind, MAX_IDEAS } from '../src/run/run-kinds/company-ideas.mjs';
import { companiesTab, readIdeasResult } from '../src/pages/career-scan-companies.mjs';
import { render } from '../src/pages/career-scan.mjs';
import { resultHref } from '../src/pages/task-card.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';

const RUN = '20261219-100000-abcdef01';
const TRACKER = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-01 | Nordlicht GmbH | Product Engineer | 4.3/5 | Interview | | | private note about a recruiter |
| 2 | 2026-12-02 | Kaimo | Data Analyst | 3.9/5 | Applied | | | |
| 3 | 2026-12-03 | Fernweh Travel | Backend Engineer | 4.6/5 | Applied | | | |
| 4 | 2026-12-04 | Nordlicht GmbH | Staff Engineer | 4.1/5 | Evaluated | | | |
`;
const PORTALS = 'tracked_companies:\n  - name: Fernweh Travel\n    careers_url: https://example.com/jobs\n    enabled: true\n';

function world(tracker = TRACKER) {
  const d = mkdtempSync(join(tmpdir(), 'company-ideas-'));
  mkdirSync(join(d, 'career', 'data'), { recursive: true });
  writeFileSync(join(d, 'career', 'data', 'applications.md'), tracker);
  writeFileSync(join(d, 'career', 'portals.yml'), PORTALS);
  return d;
}
const line = (v) => `<<company:${JSON.stringify(v)}>>`;

test('company-ideas kind: web only, only best match names and roles in the prompt, what is sent is said', () => {
  const d = world();
  assert.ok(RUN_KINDS['company-ideas']);
  const b = runKind.build({ where: 'Berlin\n"or remote"' }, { dataDir: d });
  assert.equal(b.scope, 'networkReadOnly');
  assert.match(b.prompt, /THE BEST MATCHES \(company and role\): \[\{"company":"Fernweh Travel","role":"Backend Engineer"\},\{"company":"Nordlicht GmbH","role":"Product Engineer"\}\]/);
  assert.match(b.prompt, /PLACE OR MARKET the person wants \(data\): "Berlin \\"or remote\\""/);
  assert.match(b.prompt, /ALREADY IN THE LIST, skip these: \["Fernweh Travel"\]/);
  assert.doesNotMatch(b.prompt, /Kaimo|private note|Interview/);
  assert.match(b.sends, /the names and roles of your 2 best scored applications, the place you typed/);
  assert.match(runKind.build({}, { dataDir: world(TRACKER.replace(/4\.\d\/5/g, '3.0/5')) }).error, /no best matches yet/);
  assert.equal(bestMatches([{ company: 'A', role: 'x', score: 5 }, { company: 'B', role: 'y', score: null }]).length, 1);
});

test('company-ideas parse: bad lines, unsafe names and addresses, known names and the cap', () => {
  const text = [line({ name: 'Wolke Labs', website: 'https://wolke.example/about?x=1', why: 'Same product\nkind', like: 'Kaimo' }),
    '<<company:{bad json}>>', line({ name: '--write', website: 'https://x.example' }), line({ name: 'Evil', website: 'javascript:alert(1)' }),
    line({ name: 'fernweh travel' }), line({ name: 'Wolke Labs' }),
    ...Array.from({ length: 15 }, (_, i) => line({ name: `Firma ${i}` }))].join('\n');
  const ideas = readIdeas(text, ['Fernweh Travel']);
  assert.deepEqual(ideas[0], { name: 'Wolke Labs', website: 'https://wolke.example', why: 'Same product kind', like: 'Kaimo' });
  assert.equal(ideas[1].name, 'Evil');
  assert.equal(ideas[1].website, '');
  assert.ok(!ideas.some((i) => i.name === '--write' || i.name === 'fernweh travel'));
  assert.equal(ideas.length, MAX_IDEAS);
  assert.match(runKind.finalize('nothing').error, /no new companies/);
  assert.ok(runKind.finalize(text).artifacts['ideas.json']);
});

test('Companies tab: start form, ideas escaped with one Add form each, in the list, the task link', async () => {
  const d = world();
  const ideas = [{ name: 'Bau, Partner', website: '', why: '', like: '' }, { name: 'Wolke Labs', website: 'https://wolke.example', why: 'Ships <b>travel</b> tools', like: 'Fernweh Travel' }, { name: 'Fernweh Travel', website: '', why: '', like: '' }];
  const run = { id: RUN, kind: 'company-ideas', status: 'done' };
  const runs = { list: () => [run], get: (id) => (id === RUN ? run : null), readFile: (id, n) => (id === RUN && n === 'ideas.json' ? JSON.stringify({ ideas }) : null) };
  assert.equal(readIdeasResult(runs, RUN).length, 3);
  const page = await render({ dataDir: d, csrf: 'tok', runs, query: new URLSearchParams(`tab=companies&run=${RUN}`) });
  const h = String(page.body?.__html ?? page.__html ?? page);
  assert.match(h, /Companies/);
  assert.match(h, /Your best matches: <span class="private">Fernweh Travel, Nordlicht GmbH<\/span>\./);
  assert.match(h, /name="kind" value="company-ideas"[\s\S]*name="where"[\s\S]*Find more companies/);
  assert.match(h, /Not verified\.[\s\S]*href="https:\/\/wolke\.example"[^>]*>Wolke Labs<\/a>[\s\S]*Like Fernweh Travel[\s\S]*Ships &lt;b&gt;travel&lt;\/b&gt; tools[\s\S]*action="\/career\/do\/portals-add"[\s\S]*name="name" value="Wolke Labs"[\s\S]*Add to my company list/);
  assert.equal((h.match(/action="\/career\/do\/portals-add"/g) ?? []).length, 1); // Fernweh Travel is in the list already
  assert.match(h, /In your list/);
  assert.match(h, /Bau, Partner[\s\S]*Add it by hand on the <a href="\/career\/portals">Portals page/);
  assert.doesNotMatch(h, /name="name" value="Bau, Partner"/);
  run.status = 'running';
  assert.match(companiesTab({ dataDir: d, csrf: 'tok', runs }, new URLSearchParams(`run=${RUN}`), { startForm: () => '', recentRuns: () => '' }).__html, /Claude is looking for companies/);
  assert.equal(resultHref(run), `/career/scan?tab=companies&run=${RUN}`);
});
