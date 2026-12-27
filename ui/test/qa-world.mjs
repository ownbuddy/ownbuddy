// QA helper for the one click apply end to end tests (not a test file). Builds a temp world:
//   * a temp repo root whose job-search/ links every real job-search file (real ui-write, report, tracker and PDF scripts),
//     except the three that would use the network or a visible browser: fetch-jd.mjs, confirm-at-employer.mjs, apply-helper.mjs.
//     Those three are small fakes that read cfg.json in the root and record calls.jsonl.
//   * a temp data folder with a made-up career layout (Example Person, example.com only).
//   * a fake `claude` program that answers by the kind of prompt it gets (evaluate, pdf, cover, form answers).
// Nothing here touches the founder's data, a real site or a real Claude.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, existsSync, realpathSync, chmodSync, appendFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';

const REAL_JOB_SEARCH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
// Making a real PDF needs Playwright's browser. Where it is not installed (the GitHub check computer), those tests are skipped,
// as in job-search/tests/ui-contract-ai.test.mjs. They always run before a push from a computer that has it.
const BROWSER_DIRS = process.env.PLAYWRIGHT_BROWSERS_PATH ? [process.env.PLAYWRIGHT_BROWSERS_PATH] : [join(homedir(), 'Library', 'Caches', 'ms-playwright'), join(homedir(), '.cache', 'ms-playwright')];
export const NEEDS_PDF = { skip: BROWSER_DIRS.some((d) => existsSync(d)) ? false : 'no Chromium installed for Playwright' };
export const TOKEN = 'e'.repeat(64);
export const JOB_URL = 'https://example.com/jobs/1';
export const EMPLOYER_URL = 'https://jobs.example.com/acme/1';

export const reportText = ({ company = 'Acme Example', role = 'Backend Engineer', headerScore = '4.3', yamlScore = '4.3', flags = ['Needs fluent German', 'Salary below minimum'] } = {}) => `# Evaluation: ${company} - ${role}

${headerScore === null ? '' : `**Score:** ${headerScore}/5`}

## Red flags

${flags.map((f) => `- ${f}`).join('\n')}

## Machine Summary

\`\`\`yaml
company: ${company}
role: ${role}
${yamlScore === null ? '' : `score: ${yamlScore}`}
\`\`\`
`;

// What the fake Claude returns for the CV: content only. The real cv-design.mjs build puts it into the chosen design.
export const CV_PAYLOAD = { lang: 'en', country: 'DE', candidate: { name: 'Example Person', email: 'person@example.com', location: 'Berlin' }, summary: 'Made-up tailored CV.' };
export const cvReply = (payload = CV_PAYLOAD) => `<<cv-json>>\n${JSON.stringify(payload)}\n<</cv-json>>\nVERDICT: 5/5 - ok`;
const COVER_PAYLOAD = {
  candidate: { name: 'Example Person', email: 'person@example.com', location: 'Berlin' },
  letter: { role_title: 'Backend Engineer', company: 'Acme Example', opening: 'Dear team, I would like to work on your backend.', profile_intro: 'I build small, reliable services.', closing: 'Thank you.' },
  user_inputs: [],
};
export const coverReply = (payload = COVER_PAYLOAD) => `Dear team,\n\nI would like to work on your backend.\n\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\nVERDICT: 5/5 - complete letter`;

// The fake Claude: reads cfg.json next to itself on every call, so a test can change it between runs.
const FAKE_CLAUDE = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const cfgFile = path.join(__dirname, 'claude-cfg.json');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const i = process.argv.indexOf('-p');
const prompt = i >= 0 ? process.argv[i + 1] : '';
const kind = /helping the user fill a job application form/.test(prompt) ? 'prefill'
  : /tailoring the user's ATS-optimized CV/.test(prompt) ? 'pdf'
  : /drafting a cover letter/.test(prompt) ? 'cover' : 'evaluate';
fs.appendFileSync(path.join(__dirname, 'claude-calls.jsonl'), JSON.stringify({ kind, argv: process.argv.slice(2).filter((a, n) => n + 2 !== i + 1), prompt }) + '\\n');
const left = (cfg.failTimes && cfg.failTimes[kind]) || 0;
let text = (cfg.replies && cfg.replies[kind]) || '';
let exit = 0;
if (left > 0) { cfg.failTimes[kind] = left - 1; fs.writeFileSync(cfgFile, JSON.stringify(cfg)); text = ''; exit = 1; }
const lines = [{ type: 'system', subtype: 'init', session_id: 'fake' }];
if (exit === 0) lines.push({ type: 'result', subtype: 'success', result: text, total_cost_usd: 0.01 });
setTimeout(() => { for (const l of lines) console.log(JSON.stringify(l)); if (exit) console.error('fake claude failure'); process.exit(exit); }, (cfg.delayMs && cfg.delayMs[kind]) || 0);
`;

const FETCH = `
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
appendFileSync(join(root, 'calls.jsonl'), JSON.stringify({ script: 'fetch-jd.mjs', argv: process.argv.slice(2) }) + '\\n');
const cfg = JSON.parse(readFileSync(join(root, 'cfg.json'), 'utf8'));
if (cfg.fetch === 'closed') { console.log('closed'); process.exit(3); }
if (cfg.fetch === 'miss') { console.error('no text'); process.exit(1); }
console.log(cfg.postingText || 'Backend Engineer at Acme Example. Build services. Berlin.');
`;
const EMPLOYER = `
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
let input = {};
try { input = JSON.parse(readFileSync(argv[argv.indexOf('--input') + 1], 'utf8')); } catch {}
appendFileSync(join(root, 'calls.jsonl'), JSON.stringify({ script: 'confirm-at-employer.mjs', argv, input }) + '\\n');
const cfg = JSON.parse(readFileSync(join(root, 'cfg.json'), 'utf8'));
console.log(JSON.stringify(cfg.employer));
`;
// The form helper fake. read: writes --out (form.json). drive: writes --out (result.json) at once, then stays open until it is told to stop.
// It never clicks anything; it only records what it was asked to upload.
const HELPER = `
import { appendFileSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
appendFileSync(join(root, 'calls.jsonl'), JSON.stringify({ script: 'apply-helper.mjs', argv, cv: flag('--cv'), cover: flag('--cover'), loginWait: argv.includes('--login-wait') }) + '\\n');
const cfg = JSON.parse(readFileSync(join(root, 'cfg.json'), 'utf8'));
const FIELDS = [
  { id: 'a', label: 'Full name', type: 'text', required: true }, { id: 'b', label: 'Email', type: 'email', required: true },
  { id: 'c', label: 'Why Acme', type: 'textarea', required: false }, { id: 'd', label: 'CV', type: 'file', required: false },
  { id: 'e', label: 'Cover letter', type: 'file', required: false }, { id: 'f', label: 'Salary expectation', type: 'text', required: false },
];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const stay = () => new Promise(() => { process.on('SIGTERM', () => process.exit(0)); setTimeout(() => process.exit(0), 8000); });
const result = { ok: true, command: 'drive', steps: [{ step: 1, fields: 6, filled: ['Full name', 'Email', 'CV', 'Cover letter'], missing: ['Salary expectation'] }], notes: [], clicks: [], blockedSubmits: 0 };
if (argv[0] === 'read') {
  const mode = cfg.read || 'form';
  if (mode === 'form') writeFileSync(flag('--out'), JSON.stringify({ ok: true, command: 'read', fields: FIELDS, skipped: [], notes: [] }));
  else writeFileSync(flag('--out'), JSON.stringify({ ok: true, command: 'read', fields: [], block: { code: mode, message: 'Made-up block: ' + mode } }));
  process.exit(cfg.readExit || 0);
}
if (argv.includes('--login-wait')) {
  await sleep(cfg.loginAfterMs || 300);
  writeFileSync(flag('--form-out'), JSON.stringify({ ok: true, command: 'read', fields: FIELDS, skipped: [], notes: [] }));
  const since = Date.now();
  for (let i = 0; i < 200; i += 1) { try { if (statSync(flag('--approved-file')).mtimeMs >= since) break; } catch {} await sleep(100); }
}
writeFileSync(flag('--out'), JSON.stringify(result));
if (cfg.driveExit !== undefined) process.exit(cfg.driveExit);
await stay();
`;

// Returns the world. opts.tracker: extra rows (text) put in applications.md before the run.
export function makeWorld({ tracker = '' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ownbuddy-qa-')));
  const dataDir = join(root, 'data');
  const rootDir = join(root, 'repo');
  const js = join(rootDir, 'job-search');
  mkdirSync(js, { recursive: true });
  const fakes = { 'fetch-jd.mjs': FETCH, 'confirm-at-employer.mjs': EMPLOYER, 'apply-helper.mjs': HELPER };
  for (const name of readdirSync(REAL_JOB_SEARCH)) if (!(name in fakes)) { try { symlinkSync(join(REAL_JOB_SEARCH, name), join(js, name)); } catch { /* skip odd entries */ } }
  for (const [name, body] of Object.entries(fakes)) writeFileSync(join(js, name), body);
  const career = join(dataDir, 'career');
  for (const d of ['data', 'reports', 'config', 'output', 'modes', 'batch/tracker-additions']) mkdirSync(join(career, d), { recursive: true });
  mkdirSync(join(dataDir, 'ui-state'), { recursive: true });
  writeFileSync(join(career, 'cv.md'), '# Example Person\n\nMade-up CV.\n');
  writeFileSync(join(career, 'config', 'profile.yml'), 'candidate:\n  full_name: Example Person\n  email: person@example.com\ntarget_roles:\n  primary:\n    - Baker\n');
  writeFileSync(join(career, 'data', 'applications.md'), ['# Applications Tracker', '', '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', '|---|------|---------|------|-------|--------|-----|--------|-------|', tracker, ''].join('\n'));
  const cfgFile = join(rootDir, 'cfg.json');
  const claudeCfg = join(root, 'claude-cfg.json');
  const claudePath = join(root, 'fake-claude');
  writeFileSync(claudePath, FAKE_CLAUDE);
  chmodSync(claudePath, 0o755);
  const world = {
    root, dataDir, rootDir, claudePath, career,
    cfg: {
      employer: { verdict: 'employer_url', match: 'origin', employerUrl: EMPLOYER_URL, live: 'open', complete: true },
      read: 'form', fetch: 'ok',
    },
    claude: { replies: {}, failTimes: {}, delayMs: {} },
    save() { writeFileSync(cfgFile, JSON.stringify(world.cfg)); writeFileSync(claudeCfg, JSON.stringify(world.claude)); },
    setReplies(over = {}) {
      world.claude.replies = { evaluate: `Notes.\n<<report-md>>\n${reportText()}<</report-md>>\nVERDICT: 4.3/5 - made up`, pdf: cvReply(), cover: coverReply(), prefill: JSON.stringify({ 'Full name': 'Example Person', Email: 'person@example.com', 'Why Acme': 'I like small services.' }), ...over };
      world.save();
    },
    calls: () => (existsSync(join(rootDir, 'calls.jsonl')) ? readFileSync(join(rootDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    claudeCalls: () => (existsSync(join(root, 'claude-calls.jsonl')) ? readFileSync(join(root, 'claude-calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    tracker: () => readFileSync(join(career, 'data', 'applications.md'), 'utf8'),
    reports: () => readdirSync(join(career, 'reports')),
    outputs: () => readdirSync(join(career, 'output')),
    stateFiles: () => readdirSync(join(dataDir, 'ui-state')),
    appendTracker: (line) => appendFileSync(join(career, 'data', 'applications.md'), `${line}\n`),
  };
  world.setReplies();
  return world;
}

export function post(port, path, body = '', { token = true, origin = true } = {}) {
  return new Promise((ok, fail) => {
    const b = `${token ? `csrf=${TOKEN}&` : ''}${body}`;
    const headers = { Host: `localhost:${port}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(b) };
    if (origin) headers.Origin = `http://localhost:${port}`;
    if (token) headers.Cookie = `lo_csrf=${TOKEN}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}
export const until = async (cond, ms = 30000) => { const t = Date.now(); for (;;) { const v = await cond(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => { setTimeout(r, 50); }); } };
export const enc = encodeURIComponent;
