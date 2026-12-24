// ui-write save-cover-pdf --report N [--in <payload json>]: render a cover letter payload (JSON from --in or stdin) to a PDF in output/.
// Only the known payload keys are kept (plain strings, size capped); any output_path or template in the payload is dropped.
// The file is named by the standard in lib/output-names.mjs and never replaces one that is already there (-2, -3 ...).
import { nameSlug } from './name-slug.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { overflowCleaner, refusalOf } from '../pdf-refusal.mjs';
import { buildOutputName, kebab, slugFromReport } from '../output-names.mjs';

const CODE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAX_PAYLOAD = 200 * 1024;
const MAX_TEXT = 8000;
const MAX_LIST = 20;

const flag = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : undefined);

function pickStrings(src, keys) {
  const out = {};
  if (!isObj(src)) return out;
  for (const k of keys) { const v = text(src[k]); if (v !== undefined) out[k] = v; }
  return out;
}
const strList = (v) => (Array.isArray(v) ? v.map(text).filter((s) => s !== undefined).slice(0, MAX_LIST) : undefined);

// Keeps only the keys generate-cover-letter.mjs reads. Returns a new object.
export function cleanPayload(raw) {
  const out = { candidate: pickStrings(raw?.candidate, ['name', 'email', 'phone', 'location', 'linkedin', 'github']), letter: {} };
  const credentials = strList(raw?.candidate?.credentials);
  if (credentials) out.candidate.credentials = credentials;
  const l = isObj(raw?.letter) ? raw.letter : {};
  out.letter = pickStrings(l, ['role_title', 'company', 'city', 'date', 'greeting', 'opening', 'profile_intro', 'problems_section', 'closing', 'language_closing', 'body']);
  if (Array.isArray(l.achievements)) out.letter.achievements = l.achievements.filter(isObj).slice(0, MAX_LIST).map((a) => pickStrings(a, ['lead', 'impact']));
  if (Array.isArray(l.footnotes)) {
    out.letter.footnotes = l.footnotes.slice(0, MAX_LIST).map((f) => (typeof f === 'string' ? text(f) : pickStrings(f, ['marker', 'text', 'url']))).filter((f) => f !== undefined);
  }
  if (isObj(l.recipient)) {
    out.letter.recipient = pickStrings(l.recipient, ['name', 'title', 'company', 'address']);
    const lines = strList(l.recipient.address_lines);
    if (lines) out.letter.recipient.address_lines = lines;
  }
  if (typeof l.signature === 'string') out.letter.signature = text(l.signature);
  else if (isObj(l.signature)) out.letter.signature = pickStrings(l.signature, ['valediction', 'name']);
  const inputs = strList(raw?.user_inputs);
  if (inputs) out.user_inputs = inputs;
  const facts = strList(raw?.confirmed_facts);
  if (facts) out.confirmed_facts = facts;
  if (isObj(raw?.number_sources)) out.number_sources = pickStrings(raw.number_sources, ['posting', 'answers']);
  const country = text(raw?.country);
  if (country && /^[A-Za-z]{2}$/.test(country)) out.country = country;
  return out;
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function run(ctx) {
  const report = flag(ctx.args, '--report');
  if (!/^\d{1,6}$/.test(report ?? '')) return { ok: false, error: '--report must be a report number' };
  let raw;
  try { raw = ctx.inFile ? readFileSync(ctx.inFile, 'utf8') : readFileSync(0, 'utf8'); } catch { return { ok: false, error: 'The cover letter file could not be read' }; }
  if (!raw.trim() || raw.length > MAX_PAYLOAD) return { ok: false, error: 'The cover letter file is empty or too big' };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { ok: false, error: 'The cover letter file is not valid JSON' }; }
  if (!isObj(parsed)) return { ok: false, error: 'The cover letter file is not valid' };
  const payload = cleanPayload(parsed);
  if (!payload.candidate.name?.trim() || !payload.letter.role_title?.trim() || !(payload.letter.body?.trim() || (payload.letter.opening?.trim() && payload.letter.profile_intro?.trim()))) {
    return { ok: false, error: 'The cover letter needs the candidate name, role title, opening and profile intro' };
  }

  const root = getJobSearchRoot();
  const company = slugFromReport(report, join(root, 'reports'));
  if (!company) return { ok: false, error: `No report ${report} was found. Evaluate this posting first.` };
  let name;
  try { name = buildOutputName({ report, company, kind: 'cover', candidate: nameSlug(payload.candidate.name), date: today() }); } catch {
    name = `${String(report).padStart(3, '0')}-${company}-cover-${nameSlug(payload.candidate.name) || 'candidate'}-${today()}.pdf`;
  }
  let rel = join('output', name);
  const stem = name.replace(/\.pdf$/, '');
  for (let n = 2; existsSync(join(root, rel)) && n < 1000; n += 1) rel = join('output', `${stem}-${n}.pdf`);
  const check = ctx.args.includes('--check');
  if (ctx.dryRun && !check) return { ok: true, dryRun: true, changed: false, pdf: rel };

  const scratchDir = mkdtempSync(join(root, '.ui-cover-'));
  const scratch = join(scratchDir, 'payload.json');
  try {
    writeFileSync(scratch, JSON.stringify(payload), 'utf8');
    const generator = [join(CODE_DIR, 'generate-cover-letter.mjs'), '--payload', scratch];
    const options = { cwd: root, encoding: 'utf8', timeout: 120000, env: process.env };
    if (ctx.dryRun) {
      const found = spawnSync(process.execPath, [...generator, '--check'], options);
      if (found.status !== 0) return { ok: false, error: 'The cover letter could not be checked' };
      return { ok: true, dryRun: true, changed: false, pdf: rel, ...JSON.parse(found.stdout.trim().split('\n').pop()) };
    }
    mkdirSync(join(root, 'output'), { recursive: true });
    const dropDraft = overflowCleaner(join(root, 'output'), rel.slice('output/'.length).replace(/\.pdf$/, ''));
    const render = spawnSync(process.execPath, [...generator, '--report', String(Number(report)), '--out', rel, ...(ctx.args.includes('--confirmed') ? ['--confirmed'] : [])], options);
    if (render.status !== 0 || !existsSync(join(root, rel))) {
      dropDraft();
      const told = refusalOf(render.stderr, { what: 'cover letter', fallback: 'The cover letter PDF could not be made' });
      if (render.status === 0 && !told.fix) return { ok: false, error: 'The cover letter is longer than its page budget, so no PDF was made.', fix: { kind: 'pages', detail: 'The cover letter is longer than its page budget.' } };
      return { ok: false, ...told };
    }
    const warnings = (render.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
    return { ok: true, changed: true, report: String(report).padStart(3, '0'), pdf: rel, warnings };
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}
