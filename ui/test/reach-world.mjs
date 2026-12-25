// Small worlds of made-up data for reach.test.mjs, and the crawler that follows links inside the app (not a test file).
// Everything lives under the temp folder. No Claude, no PDF browser, no network: runs are a fake object, the design
// script is a fake, and the only programs started are this copy's own job-search read scripts on a temporary copy.
import { cpSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get, writeFiles, assertUnderTemp, TODAY } from './helpers.mjs';
import { createState } from '../src/state.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { createPasteStore } from '../src/data/paste-store.mjs';
import { writeShortlist } from '../src/data/shortlist.mjs';
import { saveChat } from '../src/data/assistant-chats.mjs';
import { BLOCKED } from '../src/run/providers/codex.mjs';

// Never let a data folder or schedule setting of this Mac reach a test.
delete process.env.OWNBUDDY_DATA_DIR; delete process.env.LIFE_OPS_DATA_DIR;
delete process.env.JOB_SEARCH_DATA_DIR;
delete process.env.JOB_SEARCH_SCHEDULED_JOBS_PATH;

const HERE = dirname(fileURLToPath(import.meta.url));
const JOBS = join(HERE, '..', '..', 'job-search');
const SHIPPED = JSON.parse(readFileSync(join(HERE, '..', 'static', 'designs', 'designs.json'), 'utf8'));
export const TOKEN = 'c'.repeat(64);

// ---- shared temporary folders ----
const made = [];
export const cleanupWorlds = () => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); };
function tempDir(tag) {
  const d = mkdtempSync(join(tmpdir(), `lo-reach-${tag}-`));
  assertUnderTemp(d);
  made.push(d);
  return d;
}

// A temp copy of the job-search programs: the app refuses to start a program outside the temp folder while testing.
export function copyJobSearch(rootDir) {
  const to = join(rootDir, 'job-search');
  cpSync(JOBS, to, { recursive: true, filter: (p) => !/\/(node_modules|tests|test)(\/|$)/.test(p.slice(JOBS.length)) });
  symlinkSync(join(JOBS, 'node_modules'), join(to, 'node_modules'));
}
let sharedRoot = null;
function root() {
  if (!sharedRoot) {
    sharedRoot = tempDir('root');
    copyJobSearch(sharedRoot);
    mkdirSync(join(sharedRoot, 'project'));
  }
  return sharedRoot;
}
export function forgetRoot() { sharedRoot = null; }

// A stand-in for the claude program. It is never the real one. `hang` keeps a sign in open.
export function fakeClaude(dir, { hang = false } = {}) {
  const path = join(dir, hang ? 'claude-hang' : 'claude-ok');
  writeFileSync(path, `#!${process.execPath}\nif (process.argv.includes('status')) { console.log('{"loggedIn":true}'); } ${hang ? "else setTimeout(() => {}, 120000);" : ''}\n`);
  chmodSync(path, 0o755);
  return path;
}

// ---- a runs manager that only remembers what it is given ----
let seq = 0;
export const runId = () => `20261209-1000${String(seq % 60).padStart(2, '0')}-${(seq++).toString(16).padStart(8, '0')}`;
export function fakeRuns(dataDir, specs = [], { startOk = false } = {}) {
  const list = [];
  const files = new Map();
  const started = [];
  const add = ({ files: f = {}, proposal = null, ...r }) => {
    const id = r.id ?? runId();
    const run = { id, lane: 'claude', label: `${r.kind} run`, params: {}, status: 'done', createdAt: `${TODAY}T10:00:00.000Z`, startedAt: `${TODAY}T10:00:00.000Z`, endedAt: `${TODAY}T10:01:00.000Z`, hasProposal: !!proposal, error: '', message: '', appliedLogId: null, position: 0, warnings: [], ...r, proposal };
    list.push(run);
    for (const [name, value] of Object.entries(f)) {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      files.set(`${id}/${name}`, text);
      writeFiles(dataDir, { [`ui-state/runs/${id}/${name}`]: text });
    }
    return run;
  };
  specs.forEach(add);
  const view = (r) => { const { proposal, ...rest } = r; return { ...rest, params: { ...r.params } }; };
  return {
    started, add,
    list: () => list.map(view),
    get: (id) => { const r = list.find((x) => x.id === id); return r ? view(r) : null; },
    events: () => [],
    readFile: (id, name) => files.get(`${id}/${name}`) ?? null,
    files: (id) => [...files.keys()].filter((k) => k.startsWith(`${id}/`)).map((k) => k.slice(id.length + 1)),
    proposal: (id) => list.find((x) => x.id === id)?.proposal ?? null,
    hint: () => null,
    start(kind, params) {
      started.push({ kind, params });
      if (!startOk) return { ok: false, error: 'Runs are not started in this test.' };
      return { ok: true, run: view(add({ kind, params, status: 'queued' })) };
    },
    cancel: () => ({ ok: true }),
    claimApply: () => '',
    finishApply: () => {},
  };
}

// ---- the design script, faked: draws nothing ----
export const fakeDesign = ({ browser = true } = {}) => async ({ args }) => {
  if (args[0] !== 'status') return { stdout: JSON.stringify({ ok: false, message: 'no drawing in tests' }) };
  const designs = Object.keys(SHIPPED.designs).map((n) => ({ name: n, displayName: n, layer: 'built-in', own: false, usable: true, problem: null, noPlaceFor: [], hash: SHIPPED.designs[n].hash }));
  return { stdout: JSON.stringify({ ok: true, usable: true, design: { name: 'standard', displayName: 'x', layer: 'built-in', noPlaceFor: [] }, problem: null, designs, look: { colour: 'normal', size: 'large' }, paper: {}, browser: { present: browser }, settingsHash: 'h', chosen: null, hasPhoto: false }) };
};

// ---- made-up files ----
export const STATUSES = ['Evaluated', 'Speculative', 'Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Hired', 'Rejected', 'Discarded', 'SKIP'];
const COMPANIES = ['Examplia', 'Zoë Müller GmbH', 'Nordlicht', 'Quillbrook', 'Acme Example', 'Orbit Works', 'Lumen', 'Harbor & Co', 'Vireo', 'Brightloom', 'Kestrel'];
const trackerRow = (n, status, extra = {}) => `| ${n} | 2026-01-${String(n % 27 + 1).padStart(2, '0')} | ${extra.company ?? COMPANIES[(n - 1) % COMPANIES.length]} | ${extra.role ?? 'Backend Engineer'} | ${extra.score ?? '4.2/5'} | ${status} | ${extra.pdf ?? '❌'} | [${n}](reports/${String(n).padStart(3, '0')}-example-2026-01-02.md) | ${extra.note ?? `https://example.com/jobs/${n}`} |`;
export const tracker = (rows) => `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.join('\n')}\n`;
export const report = (n, company, score = '4.2') => `# Evaluation: ${company} - Backend Engineer\n\n**Score:** ${score}/5\n**URL:** https://example.com/jobs/${n}\n\n## Role summary\n\nMade-up role.\n\n## Red flags\n\n- None\n\n## Keywords\n\nNode.js, Postgres, Kafka\n\n## Machine Summary\n\n\`\`\`yaml\ncompany: ${company}\nrole: Backend Engineer\nscore: ${score}\nhard_stops: []\nsoft_gaps: ["Kafka"]\n\`\`\`\n`;
export const CV = '# Example Person\n\nBerlin · person@example.com\n\n## Summary\n\nBackend engineer.\n\n## Experience\n\n### Example Labs, Engineer\n\n2022 - 2026\n\n- Built a small payments service in Node.js.\n- Cut the build time in half.\n\n## Skills\n\nNode.js, Postgres\n';
const CV_HTML = `<html><head><style>.x{}</style></head><body>
<div class="section"><div class="section-title">Summary</div><div class="summary-text">Backend engineer.</div></div>
<div class="section"><div class="section-title">Experience</div>
<div class="job"><div class="job-company">Example Labs</div>
<ul>
    <li>Built a small payments service in Node.js</li>
    <li>Cut the build time in half</li>
</ul></div></div>
</body></html>`;
const PROFILE = 'candidate:\n  full_name: Example Person\n  email: person@example.com\n  location: Berlin\ntarget_roles:\n  primary:\n    - Backend Engineer\n';
const PORTALS = 'title_filter:\n  positive:\n    - Engineer\n  negative:\n    - Intern\ntracked_companies:\n  - name: Acme Example\n    careers_url: https://job-boards.greenhouse.io/acmeexample\n    enabled: true\n  - name: Quillbrook\n    careers_url: https://example.com/careers\n    enabled: true\n';
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export function baseFiles({ rows, companies = COMPANIES } = {}) {
  const list = rows ?? STATUSES.map((s, i) => trackerRow(i + 1, s, s === 'Interview' ? { note: `interview booked 2026-12-11 14:00 (round: Second round)` } : {}));
  const files = {
    'career/cv.md': CV,
    'career/config/profile.yml': PROFILE,
    'career/data/applications.md': tracker(list),
  };
  // the first four jobs score low and miss a skill, so the skills page has a question to ask
  for (let n = 1; n <= list.length; n++) files[`career/reports/${String(n).padStart(3, '0')}-example-2026-01-02.md`] = report(n, companies[(n - 1) % companies.length], n <= 4 ? '3.1' : '4.2');
  return files;
}
export { trackerRow };

function trackerFiles() {
  const rows = STATUSES.map((s, i) => trackerRow(i + 1, s, s === 'Interview' ? { note: 'interview booked 2026-12-11 14:00 (round: Second round)' } : {}));
  // two waiting decisions, an offer, a reply with no date, a second Applied row for the pins
  rows.push(trackerRow(12, 'Evaluated', { company: 'Pinewood', score: '4.6/5', note: 'https://example.com/jobs/12' }));
  rows.push(trackerRow(13, 'Applied', { company: 'Cobalt' }));
  rows.push(trackerRow(14, 'Applied', { company: 'Delta Example' }));
  return {
    ...baseFiles({ rows, companies: [...COMPANIES, 'Pinewood', 'Cobalt', 'Delta Example'] }),
    'career/portals.yml': PORTALS,
    'career/data/follow-ups.md': '# Follow-ups\n\n| num | appNum | date | channel | contact | notes |\n|---|---|---|---|---|---|\n| 1 | 3 | 2026-01-12 | Email | Lena Example | asked for news |\n\n- next #13 2026-01-20 (set 2026-01-13)\n- cleared #14 2026-01-15\n',
    'career/data/pipeline.md': '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/101 | Fabrikam | Platform Engineer\n- [ ] https://example.com/jobs/102 | Müller Example | Data Engineer\n- [x] https://example.com/jobs/103 | Contoso | Site Engineer | skipped\n\n## Processed\n\n- [!] https://example.com/jobs/104 | Tailspin | Old Engineer\n',
    'career/data/scan-history.tsv': `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\nhttps://example.com/jobs/201\t${daysAgo(1)}\tgreenhouse\tBackend Engineer\tFreshco\tadded\tBerlin\n`,
    'career/active-interviews.md': '| Company | Role | Round | Date/Time |\n|---|---|---|---|\n| Vireo | Backend Engineer | First | 2026-12-10 10:00 |\n',
    'career/modes/_profile.md': '# My notes\n\nMade-up notes.\n',
    'career/interview-prep/examplia-backend-engineer.md': '# Interview prep: Examplia\n\n## Prep by Claude, 2026-12-01\n\nMade-up prep.\n',
    'career/output/cv-example-001-examplia-2026-01-02.pdf': '%PDF-1.4 made up',
    'career/output/cv-example-001-examplia-2026-01-02.html': CV_HTML,
    'career/data/pdf-index.tsv': '1\toutput/cv-example-001-examplia-2026-01-02.pdf\tx\tletter\t2026-01-02\tcv\n',
    'ui-state/settings.json': '{"alerts":{"on":false}}',
  };
}

// ---- the worlds ----
const RUN = (kind, over = {}) => ({ id: runId(), kind, ...over });
const AUTH_ERROR = 'Invalid API key · Please run /login';

// Each entry: (dataDir, tmp) => { opts, starts?, press? }
export const WORLDS = {
  // every status, follow-ups, interviews, inbox, fresh jobs, scheduled scans, the change log
  tracker(dataDir) {
    writeFiles(dataDir, trackerFiles());
    // a status change made earlier, so the result page offers Undo
    mkdirSync(join(dataDir, 'ui-state'), { recursive: true });
    createState(join(dataDir, 'ui-state')).appendLog({ action: 'status', ok: true, back: '/career', sentence: 'Change the status of row 3.', summary: 'Changed.', change: { num: 3, to: 'Applied' }, undo: { action: 'status-undo', fields: { n: '3', to: 'Applied' }, label: 'Undo this status change' } });
    writeFiles(dataDir, {
      'career/data/scheduled-jobs.json': JSON.stringify({ jobs: ['active', 'paused'].map((status, i) => ({ id: `00000000-0000-4000-8000-00000000000${i + 1}`, name: `Made-up ${status} scan`, status, every: 1, unit: 'days', startAt: '2026-01-01T09:00:00.000Z', createdAt: '2026-01-01T09:00:00.000Z', updatedAt: '2026-01-01T09:00:00.000Z', timezone: 'UTC', filters: { positive: ['Engineer'], negative: [], allow: [], block: [], blockHard: [], alwaysAllow: [], sinceDays: 7, ats: ['greenhouse'], limitPerAts: 150 } })), runs: [], queue: [] }),
    });
    writeShortlist(createState(join(dataDir, 'ui-state')), [{ url: 'https://example.com/jobs/101', company: 'Fabrikam', role: 'Platform Engineer' }]);
    return { runs: fakeRuns(dataDir) };
  },
  // the first start of a new person: no files at all
  empty(dataDir) {
    return { runs: fakeRuns(dataDir), extra: { claudeFind: { claudePath: join(dataDir, 'no-claude'), platform: 'darwin' }, designRun: fakeDesign({ browser: false }) } };
  },
  // one click jobs, each waiting for something else
  oneclick(dataDir) {
    writeFiles(dataDir, trackerFiles());
    const store = createOneClickStore({ stateDir: join(dataDir, 'ui-state') });
    const job = (over, patch) => {
      const j = store.create({ url: `https://jobs.example.com/${over.company}`, company: over.company, title: 'Backend Engineer', employerUrl: `https://jobs.example.com/${over.company}`, formUrl: `https://jobs.example.com/${over.company}/apply`, n: 1, report: 1, score: 4.3, reasons: [], warnings: [], ask: '', nearest: [], loginRun: null, viaLogin: false, confirmedHost: 'jobs.example.com', drafted: {}, check: null, current: 'employer', gate: 'pass', stopStep: '', reasonText: '' });
      store.update(j.id, patch);
    };
    job({ company: 'login-co' }, { status: 'waiting', ask: 'login', current: 'read', steps: { employer: { status: 'done' }, read: { status: 'waiting' } } });
    job({ company: 'same-co' }, { status: 'waiting', ask: 'same', sameTitle: 'Backend Developer', current: 'employer', steps: { employer: { status: 'waiting' } } });
    job({ company: 'low-co' }, { status: 'waiting', ask: 'low', gate: 'low', score: 3.1, current: 'score', steps: { employer: { status: 'done' }, score: { status: 'waiting' } } });
    job({ company: 'stopped-co' }, { status: 'stopped', current: 'fetch', stopStep: 'fetch', ask: 'posting', steps: { fetch: { status: 'stopped', error: 'No text.' } } });
    job({ company: 'check-co' }, { status: 'waiting', ask: 'check', current: 'check', check: { host: 'jobs.example.com', note: '' }, steps: { check: { status: 'waiting' } } });
    job({ company: 'filled-co' }, { status: 'filled', current: 'fill', steps: { fill: { status: 'done' } } });
    return { runs: fakeRuns(dataDir) };
  },
  // pasted lists: waiting for review (with a question, a missing link), and a queue that is applying (running, paused)
  paste(dataDir) {
    writeFiles(dataDir, trackerFiles());
    const store = createPasteStore({ stateDir: join(dataDir, 'ui-state') });
    const item = (i, over) => ({ i, title: `Engineer ${i}`, company: `Pasteco ${i}`, location: 'Berlin', posted: '', url: `https://jobs.example.com/p/${i}`, employerUrl: `https://jobs.example.com/p/${i}`, link: 'found', score: 'done', value: 4.4, why: 'Fits.', selected: true, ...over });
    const review = store.create({ status: 'review', total: 3, items: [
      item(0, {}),
      item(1, { value: 3.2, selected: false, breakdown: { questions: [{ key: 'kafka', question: 'Have you used Kafka?', skill: 'Kafka' }], rows: [], reasons: [] } }),
      item(2, { link: 'missing', score: 'pending', value: null }),
    ] });
    const applying = store.create({ status: 'applying', total: 3, items: [
      item(0, { apply: { status: 'queued' } }), item(1, { apply: { status: 'queued' } }), item(2, { apply: { status: 'queued' } }),
    ] });
    store.update(review.id, {});
    const paused = store.create({ status: 'applying', paused: true, total: 1, items: [item(0, { apply: { status: 'queued' } })] });
    // one job is being applied to right now, so the 3 second tick leaves the queues as they are
    const working = runId();
    const jobs = createOneClickStore({ stateDir: join(dataDir, 'ui-state') });
    const now = jobs.create({ url: 'https://jobs.example.com/p/busy', company: 'Busyco', title: 'Engineer', employerUrl: '', formUrl: '', n: null, report: null, score: null, reasons: [], warnings: [], ask: '', nearest: [], loginRun: null, viaLogin: false, confirmedHost: '', drafted: {}, check: null, current: 'fetch', gate: 'pending', stopStep: '', reasonText: '' });
    // set again once the app is up: its start marks a running job as stopped, and then the queue would run empty on a slow machine
    const ready = () => jobs.update(now.id, { status: 'running', steps: { fetch: { status: 'running', runId: working } } });
    ready();
    const raise = [`/career/paste/${review.id}?raise=1`];
    return { runs: fakeRuns(dataDir, [RUN('evaluate', { id: working, status: 'running' })]), starts: raise, ready, wantLinked: [review.id, applying.id, paused.id] };
  },
  // runs that are working, failed, signed out, or done with something to use
  runs(dataDir) {
    writeFiles(dataDir, trackerFiles());
    const chat = '11111111-2222-4333-8444-555555555555';
    const turn = runId();
    const card = 'Here is a change.\n\n```ownbuddy\n{"action":"setStatus","num":3,"status":"Responded"}\n```\n\n```ownbuddy\n{"action":"evaluate","url":"https://example.com/jobs/301"}\n```\n';
    const runs = fakeRuns(dataDir, [
      RUN('apply-read', { params: { n: '1', url: 'https://example.com/jobs/1' }, files: { 'form.json': { url: 'https://example.com/jobs/1/apply', fields: [{ label: 'Full name', type: 'text' }] } } }),
      RUN('evaluate', { status: 'running', params: { url: 'https://example.com/jobs/2' } }),
      RUN('research', { status: 'failed', error: AUTH_ERROR }),
      RUN('scan-free', { files: { 'results.json': { kind: 'scan-free', offers: [{ url: 'https://example.com/jobs/401', company: 'Scanco', title: 'Engineer', location: 'Berlin' }], warnings: [] } } }),
      RUN('ai-search', { files: { 'results.json': { kind: 'ai-search', offers: [{ url: 'https://example.com/jobs/402', company: 'Searchco', title: 'Engineer', location: 'Berlin' }], warnings: [] } } }),
      RUN('company-ideas', { files: { 'ideas.json': { ideas: [{ name: 'Ideaco', why: 'Fits.', website: 'https://example.com' }] } } }),
      RUN('pitch-research', { files: { 'research.json': { company: 'Acme Robotics', website: 'https://acme.example', about: 'Robots.', roles: [{ title: 'Platform Engineer', gap: 'No platform team.', source: 'https://acme.example/x', level: 'Senior', conviction: 4 }] } } }),
      RUN('pitch-write', { files: { 'pitch.json': { verdict: 'hold', why: 'Real need.', subject: 'Platform', email: 'Hello', message: 'Hello', role: 'Platform Engineer', proof: ['A service'] } } }),
      RUN('project-read', { files: { 'output.md': '<<project:json>> {"name":"TinyQueue","tagline":"A queue","context":"Personal","bullets":["Built a queue."],"source":"the link"}', 'project.json': { name: 'TinyQueue', tagline: 'A queue', context: 'Personal', bullets: ['Built a queue.'], source: 'the link' } } }),
      RUN('training-check', { files: { 'output.md': 'Made-up verdict.', 'training.json': { course: 'Made-up course', verdict: 'timebox', summary: 'Useful.', weeks: 4, aspects: {}, plan: [], instead: '' } } }),
      RUN('search-advice', { files: { 'advice.json': { summary: 'Few replies.', advice: [{ title: 'Smaller teams', why: 'x', next: 'y' }], rules: [{ line: 'Prefer companies under 200 people.', why: 'x' }] } } }),
      RUN('profile-update', { files: { 'output.md': 'x', 'proposal.json': { changes: [] } } }),
      RUN('portal-check', { files: { 'health.json': { at: `${TODAY}T09:00:00Z`, companies: [{ name: 'Quillbrook', status: 'broken', detail: '404' }] } } }),
      RUN('cover', { params: { report: '1', application: 1 }, files: { 'cover-draft.md': 'Dear team,\n\nI would like to work on your backend.\n', 'letter-edited.txt': 'Dear team, I have 9 years.', 'letter-check.json': { letter: 'Dear team, I have 9 years.', unsupported: ['9 years'] }, 'output.md': 'Dear team,', 'cover-payload.json': { letter: { opening: 'Dear team,' } } } }),
      RUN('interview-prep', { params: { n: '6' }, files: { 'prep.json': { summary: 'x', questions: [{ q: 'Why us?', a: 'Because.' }], stories: [], ask: [], flags: [] } } }),
      RUN('interview-prep', { params: { n: '1' }, status: 'running' }),
      RUN('interview-prep', { params: { n: '3' }, status: 'failed', error: 'It stopped.' }),
      RUN('outreach-draft', { params: { n: '6' }, files: { 'message.json': { subject: 'Hi', message: 'Hello', angle: 'x', followUp: 'y' } } }),
      RUN('outreach-draft', { params: { n: '1' }, status: 'running' }),
      RUN('outreach-draft', { params: { n: '3' }, status: 'failed', error: 'It stopped.' }),
      RUN('offer-help', { params: { n: '7' }, files: { 'offer.json': { summary: 'x', numbers: [{ what: 'Pay', offer: '70,000' }], ask: [], words: [], subject: 'x', message: 'Hello' } } }),
      RUN('offer-help', { params: { n: '6' }, status: 'running' }),
      RUN('offer-help', { params: { n: '5' }, status: 'failed', error: 'It stopped.' }),
      RUN('reminder-draft', { params: { text: 'call the dentist' }, files: { 'draft.json': { what: 'Call the dentist', due: '2026-12-19', repeat: 'none' } } }),
      RUN('reminder-draft', { params: { text: 'pay the thing' }, files: { 'ask.json': { ask: 'When is it due?', choices: ['Tomorrow', 'Next week'] } } }),
      RUN('letter-read', { status: 'failed', error: 'It stopped.' }),
      RUN('notes-ask', { status: 'running' }),
      RUN('letter-read', { ai: 'codex', status: 'failed', error: BLOCKED, params: { text: 'Made-up letter' } }), // "Use Claude this time"
      RUN('assistant', { id: turn, params: { chatId: chat }, output: card }),
      RUN('pdf', { params: { report: '1', application: 1 }, proposal: { title: 'Save the CV', sentence: 'Save the made CV.', steps: [{ kind: 'saveCvPdf', params: {} }] } }),
    ]);
    saveChat(createState(join(dataDir, 'ui-state')), chat, [{ role: 'user', text: 'Change it' }, { role: 'assistant', text: card, runId: turn }]);
    writeFiles(dataDir, { 'ui-state/apply-answers-n1.json': '{"Full name":"Example Person"}' });
    const ids = runs.list().map((r) => [r.kind, r]);
    const starts = [];
    // Result pages a person lands on after pressing a button: the confirm page redirects there.
    for (const [kind, r] of ids) {
      if (['cv-rewrite'].includes(kind)) starts.push(`/career/runs/${r.id}`);
    }
    return { runs, starts };
  },
  // a new version is ready
  update(dataDir) {
    writeFiles(dataDir, {
      ...trackerFiles(),
      'ui-state/update-check.json': JSON.stringify({ ok: true, checkedAt: new Date().toISOString(), head: 'a'.repeat(40), headDate: '2026-12-01', remote: 'b'.repeat(40), behind: 2, ahead: 0, branch: 'main', changes: { new: ['A made-up new thing'], fixed: [], more: 0, total: 1 }, reason: '', snoozeUntil: '', skipped: '' }),
    });
    return { runs: fakeRuns(dataDir) };
  },
  // updated a moment ago: Undo update is offered (a tiny throwaway git folder stands in for the app folder)
  updated(dataDir) {
    writeFiles(dataDir, trackerFiles());
    const rootDir = tempDir('git');
    const git = (...a) => execFileSync('git', ['-C', rootDir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: rootDir, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
    git('init', '-q', '-b', 'main');
    const commit = (text) => { writeFileSync(join(rootDir, 'f.txt'), text); git('add', 'f.txt'); git('commit', '-q', '-m', text); return git('rev-parse', 'HEAD'); };
    const from = commit('one');
    const to = commit('two');
    writeFiles(dataDir, { 'ui-state/update-history.json': JSON.stringify([{ at: new Date().toISOString(), from, to, installed: [], undone: false }]) });
    return { runs: fakeRuns(dataDir), rootDir };
  },
  // a copy that came as a ZIP file
  zip(dataDir) {
    const rootDir = tempDir('zip');
    writeFiles(rootDir, { 'scripts/update/zip-version.txt': `${'d'.repeat(40)}\n` });
    return { runs: fakeRuns(dataDir), rootDir };
  },
  // Claude is signed out: the person presses Sign in and the sign in stays open
  signingIn(dataDir) {
    const id = runId();
    const runs = fakeRuns(dataDir, [RUN('research', { id, status: 'failed', error: AUTH_ERROR })]);
    return { runs, claude: fakeClaude(tempDir('claude'), { hang: true }), press: [{ from: `/career/runs/${id}`, action: 'signin-start', fields: { runId: id }, land: '/sign-in' }] };
  },
  // the sign in worked: the page offers to try the failed task again
  signedIn(dataDir) {
    const id = runId();
    const runs = fakeRuns(dataDir, [RUN('research', { id, status: 'failed', error: AUTH_ERROR })]);
    return { runs, claude: fakeClaude(tempDir('claude')), press: [{ from: `/career/runs/${id}`, action: 'signin-start', fields: { runId: id }, land: '/sign-in', waitFor: /You are signed in/ }] };
  },
};

// ---- reading a page ----
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use', 'stop']);
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attrsOf = (text) => {
  const out = {};
  for (const m of text.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1].toLowerCase()] = unesc(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
};

// page -> { links: [href], ids: Set, forms: [{ method, action, fields:Set, values:Set, page }] }
// Anything inside an element with `hidden` (or in a <template>) does not count. A closed <details> does.
export function readPage(body, path) {
  const links = [];
  const ids = new Set();
  const forms = [];
  const controls = [];
  const stack = [];
  let form = null;
  let select = null;
  let buttonOpen = null;
  const tags = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  for (const m of body.matchAll(tags)) {
    if (!m[3]) continue;
    const closing = m[2] === '/';
    const tag = m[3].toLowerCase();
    if (closing) {
      const at = stack.map((s) => s.tag).lastIndexOf(tag);
      if (at >= 0) stack.length = at;
      if (tag === 'form') form = null;
      if (tag === 'select') select = null;
      continue;
    }
    const a = attrsOf(m[4]);
    const hidden = stack.some((s) => s.hidden) || 'hidden' in a || tag === 'template';
    if (!VOID.has(tag) && !m[4].trimEnd().endsWith('/')) stack.push({ tag, hidden: 'hidden' in a || tag === 'template' });
    if (hidden && !(tag === 'input' && a.type === 'hidden')) continue;
    if (a.id) ids.add(a.id);
    if ((tag === 'a' || tag === 'area') && a.href !== undefined) links.push(a.href);
    if (tag === 'form') {
      form = { method: (a.method ?? 'get').toLowerCase(), action: a.action ?? path, id: a.id ?? '', fields: new Set(), values: new Set(), drawn: [], buttons: [], submits: [], page: path };
      forms.push(form);
    }
    if (['input', 'select', 'textarea', 'button'].includes(tag)) {
      const c = { tag, a, owner: a.form ?? null, form, options: [] };
      if (tag === 'textarea') { const from = m.index + m[0].length; c.text = unesc(body.slice(from, body.indexOf('</textarea', from))).replace(/^\n/, ''); }
      controls.push(c);
      if (tag === 'select') select = c;
      if (tag === 'button') buttonOpen = c;
    }
    if (tag === 'option' && select) { select.options.push(a.value ?? ''); if ('selected' in a) select.selected = a.value ?? ''; }
  }
  const byId = new Map(forms.filter((f) => f.id).map((f) => [f.id, f]));
  for (const c of controls) {
    const f = c.owner ? byId.get(c.owner) : c.form;
    if (!f) continue;
    const { a, tag } = c;
    const type = (a.type ?? (tag === 'button' ? 'submit' : 'text')).toLowerCase();
    if (a.name) f.fields.add(a.name);
    // what the browser would send as the page drew it (buttons are added when one is pressed)
    if (a.name && !('disabled' in a) && tag !== 'button' && !['submit', 'button', 'image', 'file', 'reset'].includes(type)) {
      if (tag === 'select') { if (c.options.length) f.drawn.push([a.name, c.selected ?? c.options[0]]); } else if (tag === 'textarea') f.drawn.push([a.name, c.text]);
      else if (!['radio', 'checkbox'].includes(type) || 'checked' in a) f.drawn.push([a.name, a.value ?? (['radio', 'checkbox'].includes(type) ? 'on' : '')]);
    }
    if (a.name && tag === 'button' && type === 'submit') f.buttons.push([a.name, a.value ?? '']);
    if (a.name && (type === 'hidden' || type === 'radio' || type === 'checkbox' || tag === 'button')) f.values.add(`${a.name}=${a.value ?? ''}`);
    if (tag === 'select' && a.name) for (const v of c.options) f.values.add(`${a.name}=${v}`);
    if ((tag === 'button' && type === 'submit') || (tag === 'input' && (type === 'submit' || type === 'image'))) {
      if (!('disabled' in a)) f.submits.push(a.formaction ?? null);
    }
  }
  // A form nobody can send does not count; a button with formaction sends the same fields somewhere else.
  const sendable = [];
  for (const f of forms) {
    if (f.method === 'get') { sendable.push(f); continue; }
    if (f.submits.includes(null)) sendable.push(f);
    for (const other of new Set(f.submits.filter(Boolean))) sendable.push({ ...f, action: other });
  }
  return { links, ids, forms: sendable };
}

// Which table entries a POST form stands for.
export function keysOf(form) {
  const a = form.action.split('#')[0].split('?')[0];
  let m;
  if ((m = /^\/career\/do\/([a-z0-9-]+)$/.exec(a))) {
    const keys = [`action:${m[1]}`];
    if (m[1] === 'run-start') for (const v of form.values) if (v.startsWith('kind=')) keys.push(`run:${v.slice(5)}`);
    return keys;
  }
  if ((m = /^\/career\/draft\/([a-z-]+)$/.exec(a))) return [`draft:${m[1]}`];
  if ((m = /^\/tasks\/(ask|today|cancel|retry|skip|apply|answer|claude)(\/|$)/.exec(a))) return [`tasks:${m[1]}`];
  if ((m = /^\/career\/applications\/\d+\/claude\/(\w+)$/.exec(a))) return [`claude:${m[1]}`];
  if ((m = /^\/career\/applications\/\d+\/(\w+)\/[\w-]+\/(save|cancel|retry|stop)$/.exec(a))) return [`claude:${m[1]}/${m[2]}`];
  return [];
}

const SKIP_LINK = /^\/(static\/|favicon)|\.(css|js|png|svg|ico|pdf|csv|json|txt|webmanifest)($|\?)|\/pdf(\/|$)|\/design-file\//;
// sort, direction and page size only reorder a list, so one is enough
function canonical(url) {
  const [path, q = ''] = url.split('?');
  const p = new URLSearchParams(q);
  for (const k of ['sort', 'dir', 'size']) p.delete(k);
  if (path === '/career/assistant') p.delete('page');
  p.sort();
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

export function post(port, path, fields) {
  return new Promise((ok, fail) => {
    const data = (fields instanceof URLSearchParams ? fields : new URLSearchParams({ csrf: TOKEN, ...fields })).toString();
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `http://localhost:${port}`, Host: `localhost:${port}`, Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}

export const STARTS = ['/', '/career', '/settings'];
const MAX_PAGES = 500;
const MAX_PER_PATH = 25; // month and page links go on for ever; this many of one address is enough

// Follows every link from the start pages. Returns { pages: Map(url -> page), forms, keys: Map(key -> first form), bad }.
export async function crawl(port, starts) {
  const pages = new Map();
  const bad = [];
  const queue = starts.map(canonical);
  const seen = new Set(queue);
  const perPath = new Map();
  while (queue.length && pages.size < MAX_PAGES) {
    const batch = queue.splice(0, 8);
    await Promise.all(batch.map(async (url) => {
      const res = await get(port, encodeURI(decodeURI(url)));
      if (res.status >= 300 && res.status < 400) { const to = canonical(res.headers.location); if (!seen.has(to)) { seen.add(to); queue.push(to); } return; }
      if (res.status >= 500) bad.push(`${res.status} ${url}`);
      if (!String(res.headers['content-type']).startsWith('text/html')) return;
      const page = readPage(res.body, url);
      page.status = res.status;
      page.body = res.body; // for the crawl of the new names
      pages.set(url, page);
      for (let href of page.links) {
        href = href.split('#')[0];
        if (href.startsWith('?')) href = `${url.split('?')[0]}${href}`;
        if (!href.startsWith('/') || href.startsWith('//') || SKIP_LINK.test(href)) continue;
        const next = canonical(href);
        if (seen.has(next)) continue;
        seen.add(next);
        const at = next.split('?')[0];
        perPath.set(at, (perPath.get(at) ?? 0) + 1);
        if (perPath.get(at) <= MAX_PER_PATH) queue.push(next);
      }
    }));
  }
  const forms = [...pages.values()].flatMap((p) => p.forms);
  const keys = new Map();
  for (const f of forms) if (f.method === 'post') for (const k of keysOf(f)) if (!keys.has(k)) keys.set(k, f);
  return { pages, forms, keys, bad, capped: queue.length > 0 };
}

// Builds one world, starts the app on it with the given look, follows the links, and closes it.
// look 'classic' is today's app: nothing is passed, so this runs before and after the `look` option exists.
export async function runWorld(name, look = 'classic') {
  const base = tempDir(name);
  const dataDir = join(base, 'data');
  mkdirSync(dataDir);
  const w = WORLDS[name](dataDir);
  const rootDir = w.rootDir ?? root();
  if (w.rootDir) mkdirSync(join(rootDir, 'project'), { recursive: true });
  const claude = w.claude ?? join(base, 'no-claude');
  const app = await startApp({
    dataDir, rootDir, csrfToken: TOKEN, runs: w.runs, designRun: fakeDesign(), claudeReady: () => true,
    claudeFind: { claudePath: w.claude ?? fakeClaude(base), platform: 'darwin' }, runsOptions: { claudePath: w.claude ? claude : fakeClaude(base) },
    ...(look === 'classic' ? {} : { look }), ...(w.extra ?? {}),
  });
  try {
    if (w.ready) { await get(app.port, '/'); w.ready(); } // the first page starts the app's own timer
    const starts = [...STARTS, ...(w.starts ?? [])];
    for (const p of w.press ?? []) {
      // the button must be there before it is pressed
      const from = readPage((await get(app.port, p.from)).body, p.from);
      if (!from.forms.some((f) => f.action === `/career/do/${p.action}`)) throw new Error(`world "${name}": no ${p.action} button on ${p.from}`);
      const res = await post(app.port, `/career/do/${p.action}`, p.fields);
      if (res.status !== 303) throw new Error(`world "${name}": ${p.action} answered ${res.status} ${res.body.slice(0, 200)}`);
      for (let i = 0; p.waitFor && i < 100 && !p.waitFor.test((await get(app.port, p.land)).body); i++) await new Promise((r) => setTimeout(r, 50));
      starts.push(p.land);
    }
    const out = await crawl(app.port, starts);
    if (w.press?.[0]?.action === 'signin-start') await post(app.port, '/career/do/signin-cancel', {});
    return { ...out, name, wantLinked: w.wantLinked ?? [] };
  } finally {
    await app.close();
  }
}
