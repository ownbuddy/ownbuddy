// Run kind "cover": draft a cover letter. Two modes.
// Four answers (default): the draft is shown on the run page; nothing is proposed or saved.
// Auto (params.auto === '1', used by the one click job): no answers; Claude picks the angle and also returns the payload JSON.
// A good auto reply proposes the write kind saveCoverPdf; a "COVER: skip" line proposes nothing and keeps the reason.
import { NUM } from '../kinds/common.mjs';
import { parseCoverBrief } from '../prompts.mjs';
import { TIMEOUT_MS, claudeRun, findReport, fixOfRun, textOf } from './shared.mjs';
import { withPack, SIDE, ONLY_CV } from '../pack-wording.mjs';

const MAX_PAYLOAD = 20000; // characters of JSON
const MAX_STR = 3000;
const CANDIDATE_KEYS = ['name', 'email', 'phone', 'location', 'linkedin', 'github', 'credentials'];
const LETTER_KEYS = ['role_title', 'company', 'city', 'date', 'greeting', 'opening', 'profile_intro', 'achievements', 'problems_section', 'closing', 'language_closing'];
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' && v.length <= MAX_STR ? v : null);
const strList = (v, max = 30) => (Array.isArray(v) && v.length <= max && v.every((x) => str(x) !== null) ? v : null);
const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) {
    if (!Object.hasOwn(obj, k)) continue;
    const v = obj[k];
    if (k === 'credentials' || k === 'user_inputs') { const l = strList(v); if (l) out[k] = l; }
    else if (k === 'achievements') {
      if (Array.isArray(v) && v.length <= 12) {
        const rows = v.filter((a) => plain(a) && str(a.lead) !== null && str(a.impact) !== null).map((a) => ({ lead: a.lead, impact: a.impact }));
        if (rows.length) out[k] = rows;
      }
    } else if (k === 'language_closing' && v === null) out[k] = null;
    else if (str(v) !== null) out[k] = v;
  }
  return out;
};

// The last fenced json block of the reply, cleaned to the known keys. Returns null when none is usable.
export function parseCoverPayload(text) {
  const blocks = [...String(text).matchAll(/```json\s*\n([\s\S]*?)```/g)];
  if (!blocks.length) return null;
  let raw;
  try { raw = JSON.parse(blocks[blocks.length - 1][1]); } catch { return null; }
  if (!plain(raw) || !plain(raw.letter) || !plain(raw.candidate)) return null;
  const payload = { candidate: pick(raw.candidate, CANDIDATE_KEYS), letter: pick(raw.letter, LETTER_KEYS) };
  if (raw.user_inputs !== undefined) payload.user_inputs = pick({ user_inputs: raw.user_inputs }, ['user_inputs']).user_inputs ?? [];
  // The country of the job picks the paper, so the letter and the CV are on the same one.
  if (typeof raw.country === 'string' && /^[A-Za-z]{2}$/.test(raw.country.trim())) payload.country = raw.country.trim().toUpperCase();
  const json = JSON.stringify(payload, null, 2);
  return json.length > MAX_PAYLOAD || !payload.letter.opening ? null : { payload, json };
}

export const runKind = {
  name: 'cover',
  pack: true,
  lane: 'claude',
  timeoutMs: TIMEOUT_MS,
  // params: { report, why, problem, approach, tone } or { report, auto: '1' }. Answers reach the prompt as quoted data.
  build(params, env) {
    if (!NUM.test(String(params?.report))) return { error: 'The report must be a number' };
    const auto = String(params?.auto) === '1';
    const brief = auto ? { ok: true, brief: null } : parseCoverBrief(params);
    if (!brief.ok) return { error: brief.error };
    const reportFile = findReport(env, params.report);
    if (!reportFile) return { error: `No report ${params.report} was found. Evaluate this posting first.` };
    const run = claudeRun({ scope: 'localReadOnly', kind: 'cover', input: String(Number(params.report)), env, label: `Draft a cover letter for report ${params.report}`, extra: { reportFile, coverBrief: brief.brief, coverAuto: auto, fix: auto ? fixOfRun(params, env, 'cover-payload.json') : null } });
    const own = ['cv.md', 'article-digest.md', 'config/profile.yml', 'modes/_profile.md', ...(auto ? ['modes/_custom.md'] : []), reportFile];
    const also = { files: [...(auto ? [] : ['modes/_custom.md']), 'voice-dna.md', 'interview-prep/story-bank.md'], modes: ['_shared.md', SIDE], last: ONLY_CV };
    return withPack(env, run, own, ['cover.md', '_writing.md'], also);
  },
  finalize(output, meta = {}) {
    const text = textOf(output).trim();
    const draft = text ? { 'cover-draft.md': text } : {};
    if (String(meta.params?.auto) !== '1') return { artifacts: draft, proposal: null };
    const skip = text.match(/^COVER:\s*skip\b[ \t]*(.*)$/im);
    if (skip) return { artifacts: draft, proposal: null, message: `No cover letter: ${skip[1].trim() || 'Claude chose to skip it.'}` };
    const parsed = parseCoverPayload(text);
    if (!parsed) return { artifacts: draft, proposal: null, message: 'Claude did not return a usable cover letter payload, so no cover letter PDF was proposed.' };
    const report = String(meta.params?.report ?? '');
    if (!NUM.test(report)) return { artifacts: draft, proposal: null, message: 'The report number is missing, so no cover letter PDF was proposed.' };
    return {
      artifacts: { ...draft, 'cover-payload.json': parsed.json },
      proposal: {
        title: `Make the cover letter PDF for report ${report}`,
        sentence: `Make the cover letter PDF for report ${report}.`,
        steps: [{ kind: 'saveCoverPdf', params: { report, file: { runId: meta.runId, file: 'cover-payload.json' } } }],
      },
    };
  },
};
