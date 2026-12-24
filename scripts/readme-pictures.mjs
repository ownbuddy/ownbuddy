#!/usr/bin/env node
// Takes the README pictures again (docs/images/*.png): the app in the new look, light theme, on a made-up data folder
// under the temp folder. No Claude, no network, nothing of yours is read. Needs Playwright from job-search.
//   node scripts/readme-pictures.mjs            all pictures
//   node scripts/readme-pictures.mjs home speak only these
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

delete process.env.OWNBUDDY_DATA_DIR; delete process.env.LIFE_OPS_DATA_DIR; // never a real data folder, whatever this shell says

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs', 'images');
const PORT = Number(process.env.PICTURE_PORT) || 3151;
const ui = (p) => import(join(ROOT, 'ui', p));
const { writeFiles } = await ui('test/helpers.mjs');
const { fakeRuns, fakeClaude, copyJobSearch, TOKEN, CV } = await ui('test/reach-world.mjs');
const { createApp } = await ui('src/app.mjs');
const { createDecisions } = await ui('src/tasks/tasks.mjs');
const { createPasteStore } = await ui('src/data/paste-store.mjs');
const { gather, buildCard, saveCard } = await ui('src/today/today.mjs');
const { createScriptReads } = await ui('src/data/script-reads.mjs');
const { readCheckIns, dueForCard } = await ui('src/data/cadence.mjs');
const { readTracker } = await ui('src/data/tracker.mjs');
const { ALL_ON } = await ui('src/modules.mjs');
const { localToday, addDays } = await ui('src/dates.mjs');
const SHIPPED = (await import(join(ROOT, 'ui', 'static', 'designs', 'designs.json'), { with: { type: 'json' } })).default;
const { chromium } = createRequire(join(ROOT, 'job-search', 'package.json'))('playwright');

const today = localToday(); // the job-search scripts count from the real day, so the made-up dates do too
const day = (n) => addDays(today, n);
const dayMonth = (n) => new Date(`${day(n)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const table = (head, rows) => `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`;

// ---- the made-up person and companies ----
const JOBS = [
  [1, -20, 'Tidewell', 'Platform Engineer', '4.6', 'Offer'],
  [2, -18, 'Juniper Loop', 'Backend Engineer', '4.4', 'Interview'],
  [3, -17, 'Hollowmere', 'Platform Engineer', '4.1', 'Responded'],
  [4, -16, 'Mossgate', 'Data Engineer', '4.3', 'Applied'],
  [5, -15, 'Copperlane', 'AI Engineer', '3.4', 'Evaluated'],
  [6, -14, 'Fernhollow', 'Machine Learning Engineer', '2.6', 'SKIP'],
  [7, -13, 'Quillbrook', 'Senior AI Engineer', '4.0', 'Applied'],
  [8, -12, 'Brindlewick', 'ML Engineer', '3.2', 'Rejected'],
  [9, -2, 'Larkspur Labs', 'Backend Engineer', '4.5', 'Evaluated'],
];
const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, '-');
const reportName = ([n, d, company]) => `${String(n).padStart(3, '0')}-${slug(company)}-${day(d)}.md`;
const reportText = ([n, , company, role, score]) => `# Evaluation: ${company} - ${role}\n\n**Score:** ${score}/5\n**URL:** https://example.com/jobs/${n}\n\n## Role summary\n\nA made-up role on a small product team.\n\n## Machine Summary\n\n\`\`\`yaml\ncompany: ${company}\nrole: ${role}\nscore: ${score}\nhard_stops: []\nsoft_gaps: ["Kafka"]\n\`\`\`\n`;

function dataFiles() {
  return {
    'career/cv.md': CV.replace('Example Person', 'Alex Example'),
    'career/config/profile.yml': 'candidate:\n  full_name: Alex Example\n  email: alex@example.com\n  location: Berlin\ntarget_roles:\n  primary:\n    - Backend Engineer\n',
    'career/data/applications.md': `# Applications Tracker\n\n${table(['#', 'Date', 'Company', 'Role', 'Score', 'Status', 'PDF', 'Report', 'Notes'],
      JOBS.map((j) => [j[0], day(j[1]), j[2], j[3], `${j[4]}/5`, j[5], '❌', `[${j[0]}](reports/${reportName(j)})`, `https://example.com/jobs/${j[0]}`]))}`,
    ...Object.fromEntries(JOBS.map((j) => [`career/reports/${reportName(j)}`, reportText(j)])),
    'career/data/pipeline.md': '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/101 | Fabrikam | Platform Engineer | Berlin\n',
    'reminders.md': `# Reminders\n\n## Open\n\n${table(['Due', 'What', 'Module', 'Source', 'Status', 'Note'], [
      [today, 'Send the signed library form', 'letters', 'manual', 'open', ''],
      [day(3), 'Prepare for the Juniper Loop interview', 'career', 'manual', 'open', ''],
      [day(4), 'Call Aunt Kim', 'people', 'manual', 'open', ''],
      [day(5), 'Renew the bike insurance', 'other', 'manual', 'open', ''],
    ])}`,
    'letters/register.md': table(['Received', 'Sender', 'Subject', 'Ref no.', 'Action', 'Deadline', 'Status', 'File'], [
      [day(-6), 'City Library', 'Books to return', '', 'Return the two books', day(3), 'open', ''],
      [day(-2), 'Town Office', 'Parking permit renewal', 'PP 2048', 'Pay the fee of 30 euros', day(14), 'open', ''],
      [day(-20), 'Green Energy Club', 'Your yearly statement', 'GE 77', '', '', 'no action', ''],
    ]),
    'people/people.md': table(['Name', 'Relation', 'Birthday', 'Notes', 'Gift ideas', 'Last contact'], [
      ['Aunt Kim', 'Family', dayMonth(11), 'likes gardening', 'seed box', day(-44)],
      ['Robin', 'Friend', dayMonth(26), 'climbs', 'chalk bag', day(-5)],
      ['Sam', 'Friend', dayMonth(120), '', '', day(-9)],
    ]),
    'notes/index.md': `# Notes\n\n${table(['Topic', 'What it is', 'Folder', 'Last note', 'Group', 'Status'], [
      ['Balcony garden', 'What to grow on the balcony next spring.', 'balcony-garden', day(-2), 'Personal', 'Idea'],
    ])}`,
    'notes/balcony-garden/notes.md': `# Balcony garden\n\n## Where it stands\nWhat to grow on the balcony next spring.\n\n## People\n\n## Open points\n- Measure the sunny corner\n\n## Decisions\n\n## Notes\n### ${day(-2)}: First ideas\nHerbs and two tomato plants.\n`,
    'learning/index.md': `# Learning index\n\n${table(['Topic', 'File', 'Notes', 'Questions', 'Last studied'], [
      ['How computers talk', 'how-computers-talk', '0', '2', ''], ['Kitchen basics', 'kitchen-basics', '0', '1', ''],
    ])}`,
    'learning/topics/how-computers-talk.md': '# Topic: How computers talk\n\n## Notes\n',
    'learning/topics/kitchen-basics.md': '# Topic: Kitchen basics\n\n## Notes\n',
    'learning/questions/how-computers-talk.md': `### Q: What is a port?\n- Next review: ${today}\n\nA numbered door on a computer.\n\n### Q: What does DNS do?\n- Next review: ${today}\n\nIt turns a name into an address.\n`,
    'learning/questions/kitchen-basics.md': `### Q: Why does bread rise?\n- Next review: ${today}\n\nYeast makes gas.\n`,
    'expenses/transactions.csv': `date,amount,currency,category,merchant,note,source\n${today},820.00,EUR,Rent,Landlord,,manual\n${today},126.30,EUR,Groceries,Corner Market,,manual\n${today},48.00,EUR,Transport,City Transit,,manual\n${today},32.50,EUR,Eating out,Noodle Bar,,manual\n`,
    'expenses/owed.csv': `date,person,amount,currency,direction,note,kind,how\n${day(-4)},sam,20.00,EUR,they_owe,Cinema,lend,\n${day(-8)},robin,9.00,EUR,i_owe,Taxi,borrow,\n`,
    'ui-state/settings.json': '{"alerts":{"on":false},"look":"route","lookNoticeSeen":true,"gettingReady":{"readyShownAt":"2026-01-01T00:00:00Z"}}',
  };
}

// ---- runs that "happened": written down, never started ----
const FILL = '20261201-100000-0000f111';
const at = (n) => `${day(n)}T10:00:00.000Z`;
const asked = (kind, n, params) => ({ id: `20261201-10000${-n}-0000a5cd`, kind, params, createdAt: at(n), startedAt: at(n), endedAt: at(n) });
const RUNS = [
  { id: FILL, kind: 'form-fill', params: { form: 'letter-add', text: 'A letter from the city library came today. I must return the books soon.' },
    files: { 'fill.json': { received: today, sender: 'City Library', subject: 'Return of borrowed books', deadline: day(16), action: 'Return the books' } } },
  asked('interview-prep', -5, { n: '2', note: 'First round with the team lead' }),
  asked('outreach-draft', -3, { n: '2', note: 'Thank them for the call' }),
  asked('interview-prep', -1, { n: '2', note: 'Second round, system design' }),
];

function pastedList(dataDir) {
  const store = createPasteStore({ stateDir: join(dataDir, 'ui-state') });
  const item = (i, company, title, value, why, over = {}) => ({ i, company, title, location: i % 2 ? 'Berlin' : 'Remote', posted: '', url: `https://jobs.example.com/p/${i}`, employerUrl: `https://jobs.example.com/p/${i}`, link: 'found', score: 'done', value, why, selected: value >= 4, ...over });
  const ask = (skill) => ({ breakdown: { questions: [{ key: skill.toLowerCase(), question: `Have you used ${skill}?`, skill }], rows: [], reasons: [] } });
  const have = (where, status) => ({ have: { where, status }, score: 'pending', value: null, selected: false });
  return store.create({ status: 'review', total: 10, items: [
    item(0, 'Juniper Loop', 'Backend Engineer', 4.5, 'Your payment service work matches what they ask for.'),
    item(1, 'Hollowmere', 'Platform Engineer', 4.3, 'Strong match on cloud and tracing.'),
    item(2, 'Larkspur Labs', 'API Engineer', 4.2, 'You have built this kind of API before.'),
    item(3, 'Mossgate', 'Product Engineer', 4.0, 'Good overlap with your recent work.'),
    item(4, 'Copperlane', 'Python Engineer', 3.6, 'They ask for Django.', ask('Django')),
    item(5, 'Fernhollow', 'Data Engineer', 3.4, 'They ask for Kafka.', ask('Kafka')),
    item(6, 'Brindlewick', 'Infrastructure Engineer', 3.1, 'They ask for Terraform.', ask('Terraform')),
    item(7, 'Quillbrook', 'Senior AI Engineer', null, '', have('In your tracker', 'Applied')),
    item(8, 'Fabrikam', 'Platform Engineer', null, '', have('In your Inbox', '')),
    item(9, 'Pinewood', 'Backend Engineer', null, '', { link: 'missing', score: 'pending', selected: false }),
  ] });
}

// The design page asks a script about the designs; it draws nothing here, the pictures of the designs are in the app.
const designRun = async ({ args }) => {
  if (args[0] !== 'status') return { stdout: JSON.stringify({ ok: false, message: 'no drawing here' }) };
  const title = (n) => n.charAt(0).toUpperCase() + n.slice(1);
  const designs = Object.keys(SHIPPED.designs).map((n) => ({ name: n, displayName: title(n), layer: 'built-in', own: false, usable: true, problem: null, noPlaceFor: [], hash: SHIPPED.designs[n].hash }));
  return { stdout: JSON.stringify({ ok: true, usable: true, design: { name: 'standard', displayName: 'Standard', layer: 'built-in', noPlaceFor: [] }, problem: null, designs, browser: { present: true }, look: { colour: 'normal', size: 'normal', spacing: 'normal', paper: null } }) };
};

// ---- the app, on 127.0.0.1 only ----
async function startOn(port, base, name, files) {
  const dataDir = join(base, name, 'data');
  mkdirSync(dataDir, { recursive: true });
  writeFiles(dataDir, files);
  const rootDir = join(base, 'root');
  const app = createApp({ dataDir, rootDir, csrfToken: TOKEN, today, modules: ALL_ON, fetchRates: async () => '', runs: fakeRuns(dataDir, files['career/cv.md'] ? structuredClone(RUNS) : []), designRun, claudeReady: () => true,
    claudeFind: { claudePath: fakeClaude(base), platform: 'darwin' }, runsOptions: { claudePath: fakeClaude(base) } });
  const server = createServer(app);
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));
  return { dataDir, url: `http://localhost:${port}`, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }) };
}

// name -> [address, height of the present picture in pixels]; a `card` picture is one box of a page, at its own height.
const PICTURES = {
  'getting-ready': { url: '/getting-ready', height: 931, empty: true },
  home: { url: '/', height: 937 },
  pipeline: { url: '/career/applications', height: 1202 },
  'paste-jobs': { url: (ids) => `/career/paste/${ids.list}`, height: 1677 },
  'claude-help': { url: '/career/applications/2', card: /^Claude can help with this (job|application)$/ },
  'earlier-questions': { url: '/career/applications/2', card: 'Earlier questions' },
  'cv-designs': { url: '/career/design', height: 1592 },
  speak: { url: `/letters/new?fill=${FILL}`, height: 1706 },
  notes: { url: '/notes/balcony-garden', height: 910 },
  documents: { url: '/letters', height: 981 },
  reminders: { url: '/reminders', height: 1418 },
  'study-notes': { url: '/learn', height: 1200 },
  people: { url: '/people', height: 1187 },
  expenses: { url: '/expenses', height: 980 },
};
const WIDTH = 1600; // pixels, as every picture
const CSS_WIDTH = 1280; // the side menu and the desktop layout

const wanted = process.argv.slice(2);
const unknown = wanted.filter((n) => !Object.hasOwn(PICTURES, n));
if (unknown.length) throw new Error(`no such picture: ${unknown.join(', ')}`);

const base = mkdtempSync(join(tmpdir(), 'lo-pictures-'));
let app = null;
let browser = null;
const failed = [];
try {
  mkdirSync(join(base, 'root'), { recursive: true }); // no project/ folder: a new copy has none
  copyJobSearch(join(base, 'root'));
  browser = await chromium.launch();
  for (const empty of [true, false]) {
    const names = (wanted.length ? wanted : Object.keys(PICTURES)).filter((n) => Boolean(PICTURES[n].empty) === empty);
    if (!names.length) continue;
    app = await startOn(PORT, base, empty ? 'new' : 'full', empty ? { 'ui-state/settings.json': '{"alerts":{"on":false}}' } : dataFiles());
    const ids = {};
    if (!empty) {
      ids.list = pastedList(app.dataDir).id;
      const decisions = createDecisions(join(app.dataDir, 'ui-state'));
      for (const run of RUNS) decisions.set(run.id, 'saved'); // answered long ago: nothing waits for you
      const due = dueForCard(await readCheckIns(createScriptReads({ rootDir: join(base, 'root'), dataDir: app.dataDir }).followupCadence, readTracker(app.dataDir)));
      saveCard(app.dataDir, buildCard(gather(app.dataDir, today, ALL_ON, [], due)));
    }
    for (const name of names) {
      const p = PICTURES[name];
      const height = p.card ? 900 : Math.round((p.height * CSS_WIDTH) / WIDTH);
      const context = await browser.newContext({ viewport: { width: CSS_WIDTH, height }, deviceScaleFactor: WIDTH / CSS_WIDTH, colorScheme: 'light', reducedMotion: 'reduce' });
      const page = await context.newPage();
      const res = await page.goto(app.url + (typeof p.url === 'function' ? p.url(ids) : p.url), { waitUntil: 'load' });
      try {
        if (res.status() !== 200) throw new Error(`the page answered ${res.status()}`);
        const path = join(OUT, `${name}.png`);
        if (p.card) {
          const card = page.locator('section', { has: page.getByRole('heading', { name: p.card, exact: typeof p.card === 'string' }) }).last();
          const box = await card.boundingBox({ timeout: 5000 });
          // the same pixel width as the other pictures, whatever the width of the box on the page
          const close = await browser.newContext({ viewport: { width: CSS_WIDTH, height }, deviceScaleFactor: WIDTH / box.width, colorScheme: 'light' });
          const again = await close.newPage();
          await again.goto(page.url(), { waitUntil: 'load' });
          await again.locator('section', { has: again.getByRole('heading', { name: p.card, exact: typeof p.card === 'string' }) }).last().screenshot({ path });
          await close.close();
        } else await page.screenshot({ path });
        console.log(`ok   ${name}`);
      } catch (err) {
        failed.push(name);
        console.log(`KEPT ${name}: ${String(err.message).split('\n')[0]}`);
      }
      await context.close();
    }
    await app.close();
    app = null;
  }
} finally {
  await browser?.close();
  await app?.close();
  rmSync(base, { recursive: true, force: true });
}
process.exit(failed.length ? 1 : 0);
