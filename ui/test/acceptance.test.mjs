// Whole-app safety and acceptance tests. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { SCRIPTS } from '../src/run/scripts.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const REAL_MAP = readFileSync(join(UI, 'test', 'fixtures', 'project-map.md'), 'utf8');
const LIST_ROUTES = ['/', '/career', '/career/applications', '/career/applications?q=x&status=Applied&sort=score',
  '/career/applications?min=4&sort=company&dir=desc&page=2&size=1', '/career/inbox',
  '/career/inbox?tab=blocked&sort=date&dir=desc&page=2&size=1', '/career/compare?n=1&n=2',
  '/career/follow-ups', '/career/history', '/career/runs', '/career/runs/20261209-101500-0123abcd', '/career/settings', '/career/cv',
  '/career/applications/1/cv-studio', '/career/applications/1/cover-draft', '/career/scan', '/career/apply-helper', '/career/analytics?view=progress', '/career/portals',
  '/career/documents', '/career/documents/abc/pdf', '/career/assistant', '/career/assistant/chat-1',
  '/learn', '/letters', '/reminders', '/expenses', '/people', '/project'];
const DETAIL_ROUTE = '/career/applications/1'; // 404 when the tracker has no row 1
const ROUTES = [...LIST_ROUTES, DETAIL_ROUTE];
// Answers that are not web pages: the CSV download and a PDF (no real data folder is needed for either).
const CSV_ROUTE = '/career/applications.csv';
const PDF_ROUTE = '/career/applications/1/pdf/cv';
const BINARY_ROUTES = [CSV_ROUTE, `${CSV_ROUTE}?min=4&sort=score&dir=desc`, PDF_ROUTE];
const PDF_CSP = "default-src 'none'; object-src 'self'; plugin-types application/pdf; frame-ancestors 'none'";
const ASSETS = ['/static/style.css', '/static/theme.js'];

// All regular files under dir, skipping the named folders.
function walk(dir, skip = []) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (skip.includes(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full, skip));
    else if (st.isFile()) out.push(full);
  }
  return out;
}

// path, size, mtime and sha256 of every file and folder entry under the given roots.
function snapshot(...roots) {
  const snap = {};
  for (const root of roots) {
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) { snap[full] = 'dir'; stack.push(full); continue; }
        const sha = createHash('sha256').update(readFileSync(full)).digest('hex');
        snap[full] = `${st.size}|${st.mtimeMs}|${sha}`;
      }
    }
  }
  return snap;
}

const SAMPLE = {
  'career/data/applications.md': `# Applications

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | Engineer | 4.0/5 | Applied | x | [1](reports/001-a-2026-12-01.md) | sent |
| 2 | 2026-12-02 | Demo Inc | Lead | 4.2/5 | Interview | x | x | phone call booked 2026-12-12 10:30 |
| 3 | 2026-12-03 | =Formula Ltd | Dev | 3.5/5 | Evaluated | x | | |
`,
  'career/data/pipeline.md': `# Pipeline

## Pending

- [ ] https://example.com/jobs/1 | Sample Co | Engineer | Berlin
- [!] https://example.com/jobs/2 | Blocked Co | Analyst | Remote
- [x] https://example.com/jobs/3 | Skipped Co | Intern | Munich

## Processed

`,
  'career/output/cv-example-001.pdf': '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n',
  'career/reports/001-a-2026-12-01.md': '# Report\n\n**Score:** 4.0/5\n\nSee [the posting](https://example.com/job).\n',
  'learning/index.md': `# Learning index

## Topics
| Topic | Level | Notes |
|---|---|---|
| Graphs | basics | see example.com |

## Questions
| Question | Topic | Next review |
|---|---|---|
| What is a graph? | Graphs | 2026-12-09 |
`,
  'learning/topics/graphs.md': '# Graphs\n\nNodes and edges.\n',
  'learning/questions/what-is-a-graph.md': '# What is a graph?\n\nA set of nodes and edges.\n',
  'letters/register.md': `| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |
|---|---|---|---|---|---|---|---|
| 2026-12-01 | Sample Authority | Form | 1 | Reply | 2026-12-15 | open | originals/form.md |
`,
  'reminders.md': `# Reminders

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| 2026-12-10 | Call Sample Ltd | career | manual | open | |
| | Undated thing | learn | manual | open | |

## Done

| Due | What | Module | Done on | Note |
|---|---|---|---|---|
| 2026-11-30 | Finished thing | career | 2026-11-30 | ok |
`,
  'expenses/transactions.csv': 'date,amount,currency,category,merchant,note,source\n2026-12-01,0.10,EUR,Food,Shop A,,manual\n2026-12-02,12.50,USD,Travel,Rail,"ticket, return",manual\n',
  'expenses/recurring.md': '# Recurring\n\n- Example subscription, 5.00 EUR monthly\n',
  'people/people.md': `| Name | Relation | Birthday | Notes | Gift ideas | Last contact |
|---|---|---|---|---|---|
| Ann Example | friend | 12-10 | | | |
| Bob Sample | friend | 29 February 2000 | | | |
`,
};
const SAMPLE_ROOT = {
  'project/PROJECT-MAP.md': REAL_MAP,
  'project/status.md': '# Status\n\n## Current milestone\nSample milestone.\n',
  'project/founder-inbox.md': '# Founder inbox\n\n## Open\n\nNothing open.\n',
  'project/decisions.md': '# Decisions\n\n- 2026-12-09 Sample decision.\n',
  'project/team-log/2026-12-09.md': '### 14:05 PM to tech-lead\nTask: sample.\n',
};

test('(a) empty data folder and empty repo root: every route is 200 with empty-state text', async () => {
  const app = await startApp();
  try {
    for (const p of LIST_ROUTES) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.match(r.body, /<h1[ >]/, p);
      assert.match(r.body, p === '/career' ? /Only score a job/ : /class="empty"/, p);
    }
    assert.equal((await get(app.port, DETAIL_ROUTE)).status, 404, 'no tracker, no application 1');
    for (const p of ASSETS) assert.equal((await get(app.port, p)).status, 200, p);
    assert.equal((await get(app.port, CSV_ROUTE)).status, 200, 'an empty tracker still gives a CSV with its header row');
    assert.equal((await get(app.port, PDF_ROUTE)).status, 404, 'no PDF in an empty data folder');
  } finally { await app.close(); }
});

test('(b) full sample: a crawl changes nothing and adds nothing in the data folder or repo root', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, SAMPLE);
  writeFiles(t.rootDir, SAMPLE_ROOT);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const before = snapshot(t.dataDir, t.rootDir);
    assert.ok(Object.keys(before).length >= 15, 'sample files were written');
    for (const method of ['GET', 'HEAD']) {
      for (const p of [...ROUTES, ...BINARY_ROUTES, ...ASSETS, '/favicon.ico', '/nope', '/career/?x=1']) {
        const r = await get(app.port, p, { method });
        assert.ok([200, 204, 404].includes(r.status), `${method} ${p} gave ${r.status}`);
      }
    }
    // The full sample must really render (not just the empty states).
    const career = await get(app.port, '/career');
    assert.match(career.body, /Demo Inc/);
    assert.match((await get(app.port, '/career/inbox')).body, /Sample Co/);
    assert.match((await get(app.port, '/career/compare?n=1&n=2')).body, /Demo Inc/);
    assert.equal((await get(app.port, PDF_ROUTE)).status, 200);
    assert.match((await get(app.port, CSV_ROUTE)).body, /Demo Inc/);
    assert.deepEqual(snapshot(t.dataDir, t.rootDir), before);
  } finally { await app.close(); t.cleanup(); }
});

test('(c) no src or href in served HTML, CSS or JS leaves the same origin', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, SAMPLE);
  writeFiles(t.rootDir, SAMPLE_ROOT);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  const origin = `http://localhost:${app.port}`;
  const ok = (u) => {
    const v = u.trim();
    if (v.startsWith('//')) return false;
    if (v.startsWith('/') || v.startsWith('#') || v.startsWith('?')) return true;
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) {
      return v === origin || v.startsWith(origin + '/');
    }
    return true; // plain relative path
  };
  try {
    let seen = 0;
    let outside = 0;
    for (const p of [...ROUTES, ...ASSETS, '/nope']) {
      const r = await get(app.port, p);
      // A posting link is the one allowed way out: a plain anchor the person clicks, never loaded
      // by the page itself, and always with noopener noreferrer. Anything else must stay on this origin.
      // The command that installs Claude is text to copy (shown when Claude is missing): it loads nothing.
      let body = r.body.replace(/<code class="gr-code">[^<]*<\/code>/g, '');
      for (const m of r.body.matchAll(/<a\s[^>]*href="https?:\/\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi)) {
        assert.match(m[0], /rel="noopener noreferrer"/, `${p}: outside link without noopener noreferrer`);
        assert.match(m[0], /^<a\s/, p);
        outside++;
        body = body.replace(m[0], '');
      }
      const urls = [];
      for (const m of body.matchAll(/\b(?:src|href|action|poster|srcset|data|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
        urls.push(m[1] ?? m[2] ?? m[3]);
      }
      for (const m of body.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi)) urls.push(m[1] ?? m[2] ?? m[3]);
      for (const m of body.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi)) urls.push(m[1]);
      for (const m of body.matchAll(/https?:\/\/[^\s"'<>)]+/gi)) urls.push(m[0]);
      for (const u of urls) { seen++; assert.ok(ok(u), `${p} points to ${u}`); }
      // Script and stylesheet tags must be same origin and nothing else may load.
      assert.doesNotMatch(r.body, /<(?:iframe|frame|embed|object|link\s+[^>]*rel=["']?(?:preconnect|prefetch|dns-prefetch))/i, p);
    }
    assert.ok(seen > 0, 'the crawl saw at least one link');
    assert.ok(outside > 0, 'the crawl saw posting links and checked them');
  } finally { await app.close(); t.cleanup(); }
});

test('(d) no http:// or https:// URL in ui/ except localhost and 127.0.0.1', () => {
  const files = walk(UI, ['test', 'node_modules']);
  assert.ok(files.length >= 20, 'found the ui files');
  const bad = [];
  // The one exception: three pages of Tailscale that a person may click open, in one file (specs/iphone.md, task 12, E).
  const tailscale = ['https://tailscale.com/download/mac', 'https://login.tailscale.com/admin/machines', 'https://login.tailscale.com/admin/dns'];
  for (const f of files) {
    let text = readFileSync(f, 'utf8');
    if (relative(UI, f) === join('src', 'phone', 'tailscale-words.mjs')) {
      for (const url of tailscale) {
        assert.ok(text.includes(`'${url}'`), url);
        text = text.replaceAll(`'${url}'`, '');
      }
    }
    for (const m of text.matchAll(/https?:\/\/([^\s"'`<>)\]\\/:]*)/gi)) {
      const host = m[1].toLowerCase();
      // the XML namespace name inside an SVG file is an identifier, not a request
      if (f.endsWith('.svg') && m[0] === 'http://www.w3.org') continue;
      if (host !== 'localhost' && host !== '127.0.0.1') bad.push(`${relative(UI, f)}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('(e) no write calls anywhere in ui/src or ui/server.mjs except ui/src/state.mjs, ui/src/data/notes-write.mjs, ui/src/data/letters-files.mjs, ui/src/data/career-write.mjs and ui/src/data/speak.mjs', () => {
  const files = [...walk(join(UI, 'src')), join(UI, 'server.mjs')];
  const WRITE = /\b(?:writeFile\w*|appendFile\w*|mkdir\w*|rm|rmdir\w*|unlink\w*|rename(?:Sync)?|copyFile\w*|createWriteStream|truncate\w*)\b/;
  const bad = [];
  // state.mjs: the UI's own state folder. notes-write.mjs: the Notes tab (fixed names inside {DATA}/notes, reminders.md and its upload folder).
  // letters-files.mjs: the Documents tab (register.md, originals, summaries and its upload folder inside {DATA}/letters and ui-state).
  // career-write.mjs: the Job hunt helpers (a saved interview prep sheet inside {DATA}/career/interview-prep).
  // table-write.mjs: the Friends & family, Study notes and Expenses files inside {DATA} (whole files, temp file then rename).
  // speak.mjs: the Speak button's short voice messages inside {DATA}/ui-state/speak (removed once read).
  // notes-edit.mjs: Edit and Delete in the Notes tab; what is deleted moves to {DATA}/notes/_deleted.
  // codex-home.mjs: Ownbuddy's own Codex folder in ~/Library/Application Support/Ownbuddy, and moving a new sign in into it.
  // copilot-home.mjs: Ownbuddy's own Copilot folder beside it, and the throw-away folder of one Copilot run in the temp folder.
  // hold.mjs: {DATA}/.restore and its hold file, while a backup is put back.
  // alert-app.mjs: the small Ownbuddy notification app and its waiting text file inside {DATA}/ui-state/alerts.
  const ALLOWED = [join('src', 'run', 'alert-app.mjs'), join('src', 'data', 'notes-edit.mjs'), join('src', 'state.mjs'), join('src', 'data', 'notes-write.mjs'), join('src', 'data', 'letters-files.mjs'), join('src', 'data', 'career-write.mjs'), join('src', 'data', 'speak.mjs'), join('src', 'data', 'table-write.mjs'), join('src', 'data', 'receipt-files.mjs'), join('src', 'run', 'codex-home.mjs'), join('src', 'run', 'copilot-home.mjs'), join('src', 'run', 'hold.mjs')];
  for (const f of files) {
    if (ALLOWED.includes(relative(UI, f))) continue;
    // Words that are not file calls: ollama-chat.mjs sends "truncate: false" to Ollama (a field of its request), and the
    // page of the jobs that run by themselves tells the person that a folder was "moved or renamed".
    const WORDS = { [join('src', 'run', 'ollama-chat.mjs')]: 'truncate: false', [join('src', 'pages', 'settings-jobs.mjs')]: 'moved or renamed' };
    const text = readFileSync(f, 'utf8');
    const w = WRITE.exec(WORDS[relative(UI, f)] ? text.replaceAll(WORDS[relative(UI, f)], '') : text);
    if (w) bad.push(`${relative(UI, f)}: ${w[0]}`);
  }
  assert.deepEqual(bad, []);
});

// The two process-starting files: exec.mjs (scripts, one at a time) and runs.mjs (the runs manager, added by the runs core task).
// signin.mjs starts only the Claude program, to sign in (auth login, auth status).
// alert-app.mjs: builds and opens the Ownbuddy notification app (fixed system tools only).
// jobs-exec.mjs: reads and switches the jobs that run by themselves (launchctl, crontab and the two installers, fixed words only).
// mac-app-exec.mjs: runs the Mac app maker, scripts/mac-app/make.mjs, with node and one fixed word.
test('child_process appears only in ui/src/run/exec.mjs, runs.mjs, update-exec.mjs, alert-app.mjs, signin.mjs, jobs-exec.mjs and mac-app-exec.mjs', () => {
  const files = [...walk(join(UI, 'src')), join(UI, 'server.mjs')];
  const found = files.filter((f) => /child_process/.test(readFileSync(f, 'utf8'))).map((f) => relative(UI, f));
  assert.ok(found.includes(join('src', 'run', 'exec.mjs')));
  assert.deepEqual(found.filter((f) => ![join('src', 'run', 'exec.mjs'), join('src', 'run', 'runs.mjs'), join('src', 'run', 'update-exec.mjs'), join('src', 'run', 'alert-app.mjs'), join('src', 'run', 'signin.mjs'), join('src', 'run', 'jobs-exec.mjs'), join('src', 'run', 'mac-app-exec.mjs')].includes(f)), []);
});

test('the "job-search" string appears only in scripts.mjs, README.md and prompts.mjs', () => {
  const found = walk(UI, ['test', 'node_modules'])
    .filter((f) => readFileSync(f, 'utf8').includes('job-search')).map((f) => relative(UI, f)).sort();
  const allowed = ['README.md', join('src', 'run', 'prompts.mjs'), join('src', 'run', 'scripts.mjs')];
  assert.deepEqual(found.filter((f) => !allowed.includes(f)), []);
});

test('no "job-search/web", "localhost:3000" or "followup-cadence" in any file of ui/ outside ui/test/ (except scripts.mjs and README.md for the script name)', () => {
  const files = walk(UI, ['test', 'node_modules']);
  assert.ok(files.some((f) => f.endsWith('README.md')), 'README is checked');
  const bad = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const w of ['job-search/web', 'localhost:3000', 'followup-cadence']) {
      if (w === 'followup-cadence' && ['README.md', join('src', 'run', 'scripts.mjs')].includes(relative(UI, f))) continue;
      if (text.includes(w)) bad.push(`${relative(UI, f)}: ${w}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('every allow-listed script file exists in the real job-search folder (checked by name, never run)', () => {
  const names = Object.values(SCRIPTS).map((s) => s.file);
  assert.ok(names.length >= 2);
  for (const file of names) {
    assert.match(file, /^[\w.-]+\.mjs$/);
    assert.ok(existsSync(join(UI, '..', 'job-search', file)), `job-search/${file} is missing`);
  }
});

test('source shape: no "export {" in ui/src, and no ui/src file over 300 lines', () => {
  const bad = [];
  for (const f of walk(join(UI, 'src'))) {
    if (!f.endsWith('.mjs')) continue;
    const text = readFileSync(f, 'utf8');
    if (/^\s*export \{/m.test(text)) bad.push(`${relative(UI, f)}: export {`);
    const lines = text.split('\n').length;
    if (lines > 300) bad.push(`${relative(UI, f)}: ${lines} lines`);
  }
  assert.deepEqual(bad, []);
});

test('raw( with a non-literal argument appears only in html.mjs and md.mjs', () => {
  const bad = [];
  for (const f of [...walk(join(UI, 'src')), join(UI, 'server.mjs')]) {
    const rel = relative(UI, f);
    if (rel === join('src', 'html.mjs') || rel === join('src', 'md.mjs')) continue;
    for (const m of readFileSync(f, 'utf8').matchAll(/\braw\(\s*([^)]*)\)/g)) {
      if (!/^(?:'[^'$\\]*'|"[^"$\\]*"|`[^`$\\]*`)$/.test(m[1].trim())) bad.push(`${rel}: raw(${m[1]})`);
    }
  }
  assert.deepEqual(bad, []);
});

test('every HTML response carries the framing and cross-origin headers; served tables carry data-label', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, SAMPLE);
  writeFiles(t.rootDir, SAMPLE_ROOT);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const p of [...ROUTES, '/nope', '/career/applications/9']) {
      const r = await get(app.port, p);
      assert.match(r.headers['content-type'], /text\/html/, p);
      assert.equal(r.headers['x-frame-options'], 'DENY', p);
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', p);
      assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin', p);
    }
    for (const p of BINARY_ROUTES) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers['x-frame-options'], 'DENY', p);
      assert.equal(r.headers['x-content-type-options'], 'nosniff', p);
      assert.equal(r.headers['cache-control'], 'no-store', p);
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', p);
      assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin', p);
      if (p === PDF_ROUTE) {
        assert.equal(r.headers['content-type'], 'application/pdf', p);
        assert.equal(r.headers['content-security-policy'], PDF_CSP, p);
        assert.match(r.headers['content-disposition'], /^inline; filename="[\w.-]+\.pdf"$/, p);
      } else {
        assert.equal(r.headers['content-type'], 'text/csv; charset=utf-8', p);
        assert.match(r.headers['content-disposition'], /^attachment; filename="[\w.-]+\.csv"$/, p);
        assert.ok(r.headers['content-security-policy'].includes("default-src 'none'"), p);
      }
    }
    for (const p of ['/career', '/career/applications', '/career/applications?min=4&sort=score', '/career/applications/1',
      '/career/inbox', '/career/inbox?tab=all', '/career/compare?n=1&n=2', '/reminders']) {
      const r = await get(app.port, p);
      assert.match(r.body, /<table/, p);
      for (const tbl of r.body.match(/<table[\s\S]*?<\/table>/g)) {
        assert.match(tbl, /<td data-label="/, p);
        assert.doesNotMatch(tbl, /<td(?![^>]*data-label)/, p);
      }
    }
  } finally { await app.close(); t.cleanup(); }
});

test('(f) ui/package.json has no dependencies or devDependencies', () => {
  const pkg = JSON.parse(readFileSync(join(UI, 'package.json'), 'utf8'));
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.equal(pkg[k], undefined, k);
  }
});

test('a request with Host: evil.example.com is 403 on every route and asset', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, SAMPLE);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const method of ['GET', 'HEAD']) {
      for (const p of [...ROUTES, ...BINARY_ROUTES, ...ASSETS, '/favicon.ico', '/nope']) {
        const r = await get(app.port, p, { method, host: 'evil.example.com' });
        assert.equal(r.status, 403, `${method} ${p}`);
        assert.doesNotMatch(r.body, /Demo Inc|<h1>/);
      }
    }
  } finally { await app.close(); t.cleanup(); }
});

// B1: POST is allowed on exactly /career/do/<action> and /career/confirm/<id> (see http.test.mjs); everything else is unchanged.
test('only GET and HEAD are served: every other method is 405 on every route (except the two POST write routes)', async () => {
  const app = await startApp();
  try {
    for (const p of [...LIST_ROUTES, ...BINARY_ROUTES.slice(0, 2), ...ASSETS]) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
        const r = await get(app.port, p, { method });
        assert.equal(r.status, 405, `${method} ${p}`);
        assert.equal(r.headers.allow, 'GET, HEAD');
      }
      const head = await get(app.port, p, { method: 'HEAD' });
      assert.equal(head.status, 200, `HEAD ${p}`);
      assert.equal(head.body, '');
    }
  } finally { await app.close(); }
});
