// Setup reads for the Settings and CV pages: the setup check (doctor), profile, personalization sections, remembered facts and
// follow-up settings, each through one read script. A failure is an answer, { ok: false, message }, never an exception.
// The setup check is kept in memory (see doctor); the others are kept until a file they read changes (run/read-cache.mjs). Also the small pure helpers (CV readiness,
// CV import result, doctor summary) copied from the old dashboard.
import { markOf, readScript } from '../run/read-cache.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';

export const DOCTOR_TTL_MS = 60 * 1000;
export const DOCTOR_OLD_MS = 10 * 60 * 1000; // up to this age, and while no career file changed, the last answer is shown at once and a new one is fetched behind it
const cache = new Map(); // `${rootDir}|${dataDir}` -> { at, mark, result }
const asking = new Map(); // the same key -> { mark, answer }: the check that runs now, so two pages share it

function firstLine(text) {
  return (String(text || '').split(/\r?\n/).find((l) => l.trim()) || '').trim().slice(0, 200);
}

async function readJson(key, args, what, { rootDir, dataDir, run = readScript }) {
  const r = await run({ jobSearchDir: jobSearchDirOf(rootDir), dataDir, key, args });
  // doctor.mjs exits non-zero when something is missing but still prints its JSON.
  const text = r.stdout || '';
  let data = null;
  try { data = JSON.parse(text.slice(Math.max(0, text.indexOf('{')))); } catch { /* not JSON */ }
  if (data && typeof data === 'object' && !Array.isArray(data) && (r.ok || key === 'doctor')) return { ok: true, data };
  return { ok: false, message: `${what} is not available right now: ${firstLine(r.stderr) || r.error || 'the answer was not readable'}` };
}

// paths: { rootDir, dataDir }. opts: { run, now, ttlMs } for tests.
export function createSetupReads(paths, { run = readScript, now = Date.now, ttlMs = DOCTOR_TTL_MS } = {}) {
  const base = { ...paths, run };
  const key = `${paths.rootDir}|${paths.dataDir}`;
  const files = () => markOf({ jobSearchDir: jobSearchDirOf(paths.rootDir), dataDir: paths.dataDir, key: 'doctor' }, new Date(now()));
  return {
    doctor: async () => {
      const mark = files();
      const hit = cache.get(key);
      const age = hit?.mark === mark ? now() - hit.at : Infinity; // a file changed: the old answer is never shown
      if (age < ttlMs) return hit.result;
      if (asking.get(key)?.mark !== mark) {
        const entry = { mark };
        entry.answer = readJson('doctor', ['--json'], 'The setup check', base).then((result) => {
          if (asking.get(key) === entry && result.ok) cache.set(key, { at: now(), mark, result }); // not after clear() or a change
          return result;
        }).finally(() => { if (asking.get(key) === entry) asking.delete(key); });
        asking.set(key, entry);
      }
      const fresh = asking.get(key).answer;
      if (ttlMs > 0 && age < DOCTOR_OLD_MS) { fresh.catch(() => {}); return hit.result; }
      return fresh;
    },
    cachedDoctor: () => { const hit = cache.get(key); return hit && now() - hit.at < ttlMs && hit.mark === files() ? hit.result : null; },
    clear: () => { cache.delete(key); asking.delete(key); },
    profile: ({ pay = false } = {}) => readJson('uiRead', ['profile', ...(pay ? ['--name', 'pay'] : []), '--json'], 'The profile', base),
    personalization: () => readJson('uiRead', ['personalization', '--json'], 'The personalization sections', base),
    memory: () => readJson('uiRead', ['memory', '--json'], 'The remembered facts', base),
    rules: () => readJson('uiRead', ['rules', '--json'], 'Your rules', base),
    cadence: () => readJson('uiRead', ['cadence-settings', '--json'], 'The follow-up settings', base),
  };
}

const FILE_LABELS = { 'cv.md': 'Your CV', 'config/profile.yml': 'Your profile', 'modes/_profile.md': 'Your personalization', 'portals.yml': 'Your job boards list' };
const text = (v, max = 300) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

// The setup check JSON as plain items. Never throws; anything unexpected is dropped.
export function summarizeDoctor(data) {
  const d = data && typeof data === 'object' ? data : {};
  const missing = (Array.isArray(d.missing) ? d.missing : []).map((m) => text(typeof m === 'string' ? m : m?.path, 120)).filter(Boolean)
    .map((p) => ({ path: p, label: FILE_LABELS[p] ?? p }));
  const unpersonalized = (Array.isArray(d.unpersonalized) ? d.unpersonalized : []).filter((u) => u && typeof u === 'object')
    .map((u) => ({ path: text(u.path, 120), label: FILE_LABELS[text(u.path, 120)] ?? text(u.path, 120), reason: text(u.reason), impact: text(u.impact) })).filter((u) => u.path);
  const warnings = (Array.isArray(d.warnings) ? d.warnings : []).map((w) => text(typeof w === 'string' ? w : w?.message)).filter((w) => w && !/^Playwright MCP check skipped/.test(w) // about other command line tools, nothing to do here
    && !/unfilled (?:section|placeholder)|identical to the shipped template/.test(w)) // the page lists these files in plain words already
    .map((w) => (/^cv\.md: no Experience section/.test(w) ? 'Your CV: some checks cannot find your work experience, because no part has the heading Experience. Give that part this heading.'
      : /^cv\.md: Experience section has no/.test(w) ? 'Your CV: some checks cannot find your jobs under Experience. Start each job with the company as a smaller heading (### Company), then the job title in bold on its own line.' : w));
  const needed = d.onboardingNeeded === true || missing.length > 0;
  return { needed, missing, unpersonalized, warnings, ok: !needed && unpersonalized.length === 0 && warnings.length === 0 };
}

// True when the setup check says that the profile file is there but cannot be read.
export const brokenProfile = (warnings) => (warnings ?? []).some((w) => /^config\/profile\.yml\b.*(?:invalid YAML|could not be read)/.test(w));

// Whether follow-ups are on: only an explicit false turns them off.
export const followupsEnabledFromProfile = (profile) => profile?.follow_ups?.enabled !== false;

// A quick, free check that a CV is good enough to score. Advisory only; it never blocks saving.
export function cvReadiness(md) {
  const t = String(md || '').trim();
  const words = t ? t.split(/\s+/).length : 0;
  const hasExperience = /(^|\n)#{1,3}\s*(experience|work|employment)/i.test(t) || /\b(20\d\d)\s*[-–—]\s*(20\d\d|present|now)/i.test(t);
  const hasSkills = /(^|\n)#{1,3}\s*(skills|technologies|competenc)/i.test(t);
  const scoreable = words >= 80 && (hasExperience || hasSkills || words >= 200);
  let hint = null;
  if (!scoreable) hint = words < 40 ? 'This is very short. Add your experience for better matches (you can still save).' : 'This looks thin. Add a role or two for better matches (you can still save).';
  return { scoreable, words, hasExperience, hasSkills, hint };
}

// The text Claude wrote for a CV import: markdown between <<cv:start>> and <<cv:end>>, an optional seed line, or an error line.
export function parseCvIngest(buf) {
  const s = String(buf || '');
  const err = s.match(/<<cv:error>>\s*(\{[^}]*\})/);
  if (err) {
    let reason = 'unreadable';
    try { reason = JSON.parse(err[1]).reason || reason; } catch { /* keep */ }
    return { markdown: '', seed: null, error: reason };
  }
  const start = s.indexOf('<<cv:start>>');
  if (start === -1) return { markdown: '', seed: null, error: null };
  const after = s.slice(start + '<<cv:start>>'.length);
  const end = after.indexOf('<<cv:end>>');
  if (end === -1) return { markdown: '', seed: null, error: 'cut-off' };
  const markdown = after.slice(0, end).replace(/^\s*\n/, '').trimEnd();
  let seed = null;
  const m = s.match(/<<cv:seed>>\s*(\{[\s\S]*?\})/);
  if (m) {
    try {
      const j = JSON.parse(m[1]);
      seed = { title: typeof j.title === 'string' ? j.title : undefined, roles: Array.isArray(j.roles) ? j.roles.filter((r) => typeof r === 'string').slice(0, 6) : undefined, location: typeof j.location === 'string' ? j.location : undefined };
    } catch { /* ignore */ }
  }
  return { markdown, seed, error: null };
}

// What to tell the founder when a CV import fails (copy of the old ingest error text, without the settings link).
export function ingestErrorMessage(reason) {
  if (reason === 'cut-off') return 'Claude stopped before it finished the CV, so nothing was proposed. Try again.';
  if (reason === 'no-output') return 'Claude gave no answer. Try again, or paste the text in a simpler form.';
  return 'Claude could not read that text as a CV. Paste the plain text of your CV and try again.';
}
