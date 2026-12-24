// Adapted from the job-search web dashboard.
// ui-write save-cv-pdf --report N [--name a4|letter] [--in <html file>]: render a tailored CV (HTML from --in or stdin) to a PDF,
// and keep that HTML beside it (same name, .html) so the CV can be reviewed and changed again
// in output/, then mark the PDF ready in the tracker. --name is the page format.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { overflowCleaner, refusalOf } from '../pdf-refusal.mjs';
import { nameSlug as slugify } from './name-slug.mjs';
import { loadYaml } from '../yaml-document.mjs';
import { getJobSearchRoot, getProfilePath } from '../../path-resolver.mjs';

const CODE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Whole words only, so a long company name does not make an endless file name.
const short = (slug, max) => (slug.length <= max ? slug : slug.slice(0, max + 1).replace(/-[^-]*$/, '').slice(0, max));
const FORMATS = new Set(['a4', 'letter']);
const MAX_HTML = 2 * 1024 * 1024;

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function run(ctx) {
  const report = flag(ctx.args, '--report');
  if (!/^\d{1,6}$/.test(report ?? '')) return { ok: false, error: '--report must be a report number' };
  const format = (flag(ctx.args, '--name') ?? 'a4').toLowerCase();
  if (!FORMATS.has(format)) return { ok: false, error: 'The page format must be a4 or letter' };
  let html;
  try { html = ctx.inFile ? readFileSync(ctx.inFile, 'utf8') : readFileSync(0, 'utf8'); } catch { return { ok: false, error: 'The CV file could not be read' }; }
  if (!html.trim() || html.length > MAX_HTML) return { ok: false, error: 'The CV file is empty or too big' };
  if (!/<\/html\s*>/i.test(html)) return { ok: false, error: 'The CV was cut off before its closing html tag' };

  const root = getJobSearchRoot();
  const target = Number(report);
  let reportName = null;
  try { reportName = readdirSync(join(root, 'reports')).find((f) => /^\d+-.+\.md$/.test(f) && parseInt(f, 10) === target) ?? null; } catch { /* no reports folder */ }
  if (!reportName) return { ok: false, error: `No report ${report} was found. Evaluate this posting first.` };
  const num = String(parseInt(reportName, 10)).padStart(3, '0');
  const companySlug = reportName.match(/^\d+-(.+)-\d{4}-\d{2}-\d{2}\.md$/)?.[1] ?? 'company';
  let candidate = 'candidate';
  try {
    const profile = loadYaml(readFileSync(getProfilePath(root), 'utf8'));
    if (profile?.candidate?.full_name) candidate = slugify(profile.candidate.full_name) || 'candidate';
  } catch { /* no profile yet */ }
  const day = today();
  // A PDF or kept HTML that is already there (the same report on the same day) is never replaced: this one gets -2, -3 and so on.
  const stem = `cv-${short(candidate, 40)}-${num}-${short(companySlug, 32)}-${day}`;
  let pdfRel = join('output', `${stem}.pdf`);
  const taken = (rel) => existsSync(join(root, rel)) || existsSync(join(root, rel.replace(/\.pdf$/, '.html'))); // the kept HTML takes the name too
  for (let n = 2; taken(pdfRel) && n < 1000; n += 1) pdfRel = join('output', `${stem}-${n}.pdf`);
  if (ctx.dryRun) return { ok: true, dryRun: true, changed: false, pdf: pdfRel };

  const scratchDir = mkdtempSync(join(root, '.ui-pdf-')); // its own folder, so two saves never share a file
  const scratch = join(scratchDir, `cv-${num}.html`);
  const pdfPath = join(root, pdfRel);
  try {
    writeFileSync(scratch, html, 'utf8');
    mkdirSync(join(root, 'output'), { recursive: true });
    const dropDraft = overflowCleaner(join(root, 'output'), pdfRel.slice('output/'.length).replace(/\.pdf$/, ''));
    const render = spawnSync(process.execPath, [join(CODE_DIR, 'generate-pdf.mjs'), scratch, pdfPath, `--format=${format}`, `--report=${num}`, '--allow-reorder'],
      { cwd: root, encoding: 'utf8', timeout: 120000, env: process.env });
    if (render.status !== 0 || !existsSync(pdfPath)) {
      dropDraft(); // a too-long draft is of no use to the person
      return { ok: false, ...refusalOf(render.stderr) };
    }
    const warnings = (render.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
    // The HTML is kept next to the PDF, so the CV can be opened and changed again later (the app's CV Studio reads it).
    const htmlRel = pdfRel.replace(/\.pdf$/, '.html');
    // wx: never write through a file or link that is already there.
    try { writeFileSync(join(root, htmlRel), html, { encoding: 'utf8', flag: 'wx' }); } catch { warnings.push('The PDF was made, but its editable HTML copy could not be kept.'); }
    const mark = spawnSync(process.execPath, [join(CODE_DIR, 'mark-pdf-ready.mjs'), num, '--json'], { cwd: root, encoding: 'utf8', timeout: 30000, env: process.env });
    if (mark.status !== 0) warnings.push('The PDF was made, but the tracker row was not marked ready. Use "Mark PDF ready" on the application page.');
    return { ok: true, changed: true, report: num, pdf: pdfRel, html: htmlRel, warnings };
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}
