// Builds a temp repo root holding a fake job-search folder with one small fake script per
// allow-listed name. A fake script appends { script, argv, env, cwd } to calls.jsonl in the
// root and prints a canned answer chosen by mode.json: ok, fail, slow, stubborn, huge-output,
// huge-stderr, bad-json, delay (answers after 500 ms), exit2 (answers, then exits 2), exit3 (answers, then exits 3), exit1 (answers, then exits 1). mode.json may
// also hold failArg: the script fails when that text is one of its arguments (for bulk tests).
// A fixture that is { "__text": "..." } is printed as plain text, as the real inbox and tracker scripts do. The canned answers are the files in test/fixtures/scripts.
import { forgetReads } from '../src/run/read-cache.mjs';
import { withCv } from './helpers.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'scripts');

export const FAKE_FILES = {
  keywordMatch: ['keyword-match.mjs', 'keyword-match.json'],
  companyHistory: ['company-history.mjs', 'company-history.json'],
  setStatus: ['set-status.mjs', 'set-status.json'],
  markPdfReady: ['mark-pdf-ready.mjs', 'mark-pdf-ready.json'],
  tracker: ['tracker.mjs', 'tracker-delete.json'],
  inboxSkip: ['inbox-skip.mjs', 'inbox-skip.json'],
  followupCadence: ['followup-cadence.mjs', 'followup-cadence.json'],
  applicationAnswers: ['application-answers.mjs', 'application-answers.json'],
  followupLog: ['followup-log.mjs', 'followup-log.json'],
  followupSeed: ['followup-seed.mjs', 'followup-seed.json'],
  uiRead: ['ui-read.mjs', 'ui-read.json'],
  uiWrite: ['ui-write.mjs', 'ui-write.json'],
  doctor: ['doctor.mjs', 'doctor.json'],
  stats: ['stats.mjs', 'stats.json'],
  analyzePatterns: ['analyze-patterns.mjs', 'analyze-patterns.json'],
  upskill: ['upskill.mjs', 'upskill.json'],
  rejectionLatency: ['rejection-latency.mjs', 'rejection-latency.json'],
  fetchJd: ['fetch-jd.mjs', 'run-text.json'],
  scanAtsFull: ['scan-ats-full.mjs', 'run-text.json'],
  scanCompanies: ['scan.mjs', 'run-text.json'],
  verifyPortals: ['verify-portals.mjs', 'run-text.json'],
  scheduledRunner: ['scheduled-scans-runner.mjs', 'run-text.json'],
  applyHelper: ['apply-helper.mjs', 'run-text.json'],
};

const SCRIPT = `
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const me = basename(fileURLToPath(import.meta.url));
appendFileSync(join(root, 'calls.jsonl'), JSON.stringify({ script: me, argv: process.argv.slice(2), env: process.env, cwd: process.cwd() }) + '\\n');
const cfg = JSON.parse(readFileSync(join(root, 'mode.json'), 'utf8'));
if (cfg.recordStdin) appendFileSync(join(root, 'stdin.txt'), readFileSync(0, 'utf8') + '\\n--end--\\n');
let mode = cfg.mode;
if (cfg.failArg && process.argv.slice(2).includes(cfg.failArg)) mode = 'fail';
const answer = readFileSync(join(here, 'answer-' + me + '.json'), 'utf8');
function text(a) { try { const j = JSON.parse(a); if (j && typeof j.__text === 'string') return j.__text; } catch {} return a; }
if (mode === 'fail') { console.error('Fake failure: report not found'); process.exit(1); }
if (mode === 'slow') { setTimeout(() => {}, 60000); }
else if (mode === 'stubborn') { process.on('SIGTERM', () => {}); setTimeout(() => {}, 60000); }
else if (mode === 'huge-output') { process.stdout.write('x'.repeat(3 * 1024 * 1024)); }
else if (mode === 'huge-stderr') { process.stderr.write('e'.repeat(400 * 1024)); setTimeout(() => {}, 60000); }
else if (mode === 'delay') { setTimeout(() => console.log(text(answer)), 500); }
else if (mode === 'exit1') { console.log(text(answer)); process.exit(1); }
else if (mode === 'exit2') { console.log(text(answer)); process.exit(2); }
else if (mode === 'exit3') { console.log(text(answer)); process.exit(3); }
else if (mode === 'bad-json') { console.log('this is not json'); }
else { console.log(text(answer)); }
`;

// Returns { root, jobSearchDir, dataDir, setMode(mode), calls() }.
export function makeFakeRoot() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ownbuddy-fake-')));
  const jobSearchDir = join(root, 'job-search');
  const dataDir = join(root, 'data');
  mkdirSync(jobSearchDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  for (const [file, fixture] of Object.values(FAKE_FILES)) {
    writeFileSync(join(jobSearchDir, file), SCRIPT);
    writeFileSync(join(jobSearchDir, `answer-${file}.json`), readFileSync(join(FIXTURES, fixture), 'utf8'));
  }
  const setMode = (mode, extra = {}) => { forgetReads(); writeFileSync(join(root, 'mode.json'), JSON.stringify({ mode, ...extra })); };
  setMode('ok');
  const calls = () => (existsSync(join(root, 'calls.jsonl'))
    ? readFileSync(join(root, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : []);
  withCv(dataDir); // a job score asks for a CV and a profile first
  return { root, jobSearchDir, dataDir, setMode, calls };
}
