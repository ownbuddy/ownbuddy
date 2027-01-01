// The allow-list of scripts the UI may run, and the only place that names the
// job-search folder. A key maps to a file name; nothing from a request is ever
// used as a path.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// key -> { file, kind, requiredArgs?, firstArg? }. Read scripts never change anything.
// requiredArgs: at least one of these exact arguments must be present (a script with a write mode runs only with its read flag).
// firstArg: the first argument must be one of these words (a dispatcher script and its command list).
// kind 'run' keys are long jobs started only by the runs manager (runs.mjs), never by runScript or runWrite.
export const SCRIPTS = Object.freeze({
  keywordMatch: Object.freeze({ file: 'keyword-match.mjs', kind: 'read' }),
  companyHistory: Object.freeze({ file: 'company-history.mjs', kind: 'read' }),
  // Write scripts: only run through runWrite in exec.mjs (one at a time, 60 second timeout).
  setStatus: Object.freeze({ file: 'set-status.mjs', kind: 'write' }),
  markPdfReady: Object.freeze({ file: 'mark-pdf-ready.mjs', kind: 'write' }),
  tracker: Object.freeze({ file: 'tracker.mjs', kind: 'write' }), // only "delete --num N [--dry-run]"
  inboxSkip: Object.freeze({ file: 'inbox-skip.mjs', kind: 'write' }),
  // Reads
  followupCadence: Object.freeze({ file: 'followup-cadence.mjs', kind: 'read' }),
  applicationAnswers: Object.freeze({ file: 'application-answers.mjs', kind: 'read', requiredArgs: Object.freeze(['--read', '--read-draft']) }),
  uiRead: Object.freeze({ file: 'ui-read.mjs', kind: 'read', firstArg: Object.freeze(['portals', 'profile', 'personalization', 'memory', 'scheduled', 'cadence-settings', 'rules']) }),
  doctor: Object.freeze({ file: 'doctor.mjs', kind: 'read', requiredArgs: Object.freeze(['--json']) }),
  // cv-design.mjs: the CV design. status and build write nothing; preview writes only its own picture cache.
  cvDesign: Object.freeze({ file: 'cv-design.mjs', kind: 'read', firstArg: Object.freeze(['status', 'build', 'preview']) }),
  stats: Object.freeze({ file: 'stats.mjs', kind: 'read' }),
  analyzePatterns: Object.freeze({ file: 'analyze-patterns.mjs', kind: 'read' }),
  upskill: Object.freeze({ file: 'upskill.mjs', kind: 'read' }),
  rejectionLatency: Object.freeze({ file: 'rejection-latency.mjs', kind: 'read' }),
  // Writes
  followupLog: Object.freeze({ file: 'followup-log.mjs', kind: 'write', firstArg: Object.freeze(['log', 'snooze', 'remove', 'clear']) }),
  // followup-seed.mjs: one application number (never --backfill or --force from here); a dry run shows the pin it would add.
  followupSeed: Object.freeze({ file: 'followup-seed.mjs', kind: 'write' }),
  uiWrite: Object.freeze({
    file: 'ui-write.mjs',
    kind: 'write',
    firstArg: Object.freeze(['save-evaluation', 'save-cv-pdf', 'save-cover-pdf', 'cv-save', 'profile-set', 'personalization-set', 'memory-add', 'cadence-set',
      'inbox-add', 'scheduled-create', 'scheduled-update', 'scheduled-delete', 'portals-filters', 'portals-set-url', 'portals-add', 'portals-start', 'rules-set', 'design-set']),
  }),
  // posting-guard.mjs reads a posting on stdin and prints what it found, plus the cleaned text. It only advises. Run by posting-check.mjs.
  postingGuard: Object.freeze({ file: 'posting-guard.mjs', kind: 'read' }),
  // Long jobs (runs manager only)
  // fetch-jd.mjs reads a posting's text from the ATS's public API or page, behind its own egress guard. No Claude, no personal data.
  fetchJd: Object.freeze({ file: 'fetch-jd.mjs', kind: 'run' }),
  // confirm-at-employer.mjs reads one posting.json (--input) and prints a verdict. Read only, no Claude.
  confirmAtEmployer: Object.freeze({ file: 'confirm-at-employer.mjs', kind: 'run' }),
  scanAtsFull: Object.freeze({ file: 'scan-ats-full.mjs', kind: 'run' }),
  // scan.mjs from the app only ever searches: without --dry-run it would add what it finds.
  scanCompanies: Object.freeze({ file: 'scan.mjs', kind: 'run', requiredArgs: Object.freeze(['--dry-run']) }),
  verifyPortals: Object.freeze({ file: 'verify-portals.mjs', kind: 'run' }),
  scheduledRunner: Object.freeze({ file: 'scheduled-scans-runner.mjs', kind: 'run' }),
  applyHelper: Object.freeze({ file: 'apply-helper.mjs', kind: 'run', firstArg: Object.freeze(['read', 'fill', 'drive']) }),
});

// The two installers of the jobs that run by themselves. Shell scripts, started only by jobs-exec.mjs, with fixed words.
export const JOB_INSTALLERS = Object.freeze({ local: 'local-jobs/install-launchd.sh', scan: 'scripts/install-scan-schedule.sh' });

export function jobSearchDirOf(rootDir) {
  return join(rootDir, 'job-search');
}

// Entry for a key, or null for anything not on the list.
export function scriptEntry(key) {
  return typeof key === 'string' && Object.hasOwn(SCRIPTS, key) ? SCRIPTS[key] : null;
}

export function scriptPath(jobSearchDir, key) {
  const entry = scriptEntry(key);
  return entry ? join(jobSearchDir, entry.file) : null;
}

// The one job-search library the app imports instead of running: the reply classifier (pure, reads no file, no network).
// Reply watch in the app (data/reply-read.mjs) uses it, so a pasted employer email is read the same way as reply-watch.mjs reads it.
import * as replyMatcher from '../../../job-search/reply-matcher.mjs';
import * as atsVerifier from '../../../job-search/verify-ats.mjs';
import * as addEntry from '../../../job-search/add-entry.mjs';
export const classifyReply = (cand) => replyMatcher.classifyReply(cand);
export const matchCandidates = (cands, apps, followups = []) => replyMatcher.matchCandidates(cands, apps, followups);

// The ATS readability check (deterministic, read-only, no network): scores a CV's HTML 0 to 100 and lists what a job portal may
// fail to read.
export const auditAts = (html, opts) => atsVerifier.auditAts(html, opts);
// The parts of modes/_profile.md, read the way the job search reads them (pure), and the shipped template they are compared with.
import * as personalization from '../../../job-search/lib/personalization.mjs';
export const sectionState = (userMd, templateMd) => personalization.sectionState(userMd, templateMd);
export const scanHeadings = (md) => personalization.scanHeadings(md);
export const profileExample = () => readFileSync(new URL('../../../job-search/config/profile.example.yml', import.meta.url), 'utf8');
export const profileTemplate = () => readFileSync(new URL('../../../job-search/modes/_profile.template.md', import.meta.url), 'utf8');
// Adding a CV entry: the career module's own duplicate check and placement (pure, no file is read or written here).
export const cvHasEntry = (md, section, key) => addEntry.cvHasEntry(md, section, key);
export const insertIntoCvSection = (md, section, entry) => addEntry.insertIntoCvSection(md, section, entry);
