// The app run and the CV design (cv-design.mjs): ask what design is chosen before Claude starts, and build the
// HTML from the content Claude returned. Claude never sees a design name or a file path. Runs only the allow-listed script.
import { runScriptAnswer } from './exec.mjs';

const answerOf = (r) => {
  if (!r.ok) return null;
  try { const v = JSON.parse(r.stdout); return v && typeof v === 'object' ? v : null; } catch { return null; }
};

// { ok: true, design: { name, displayName } } or { ok: false, message } (the page's own words for a broken choice).
export function designStatus(env) {
  const a = answerOf(runScriptAnswer({ jobSearchDir: env?.jobSearchDir, dataDir: env?.dataDir, key: 'cvDesign', args: ['status'] }));
  if (!a || a.ok !== true) return { ok: false, message: 'The CV design could not be checked, so the run did not start.' };
  if (a.usable && a.design) return { ok: true, design: a.design };
  const why = a.problem?.detail?.[0] || 'The chosen CV design cannot be used.';
  return { ok: false, message: `${why} Fix it on the Design page, then run again.`.slice(0, 480) };
}

// { ok: true, html, design, paper, warnings, noPlaceFor } or { ok: false, message }.
export function designBuild(meta, payload) {
  const a = answerOf(runScriptAnswer({ jobSearchDir: meta?.jobSearchDir, dataDir: meta?.dataDir, key: 'cvDesign', args: ['build'], input: JSON.stringify(payload) }));
  if (!a) return { ok: false, message: 'The CV could not be built from the content, so no PDF was proposed.' };
  if (a.ok !== true || typeof a.html !== 'string' || !a.html.trim()) {
    return { ok: false, message: `The CV could not be built, so no PDF was proposed (${String(a.message || 'unknown reason').split('\n')[0].slice(0, 300)}).` };
  }
  return { ok: true, html: a.html, design: a.design, paper: a.paper, warnings: Array.isArray(a.warnings) ? a.warnings : [], noPlaceFor: Array.isArray(a.noPlaceFor) ? a.noPlaceFor : [] };
}
