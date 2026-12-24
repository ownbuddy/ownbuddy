// Run kind "employer-check": find a job link at the employer's own site (confirm-at-employer.mjs --json). A node run, no Claude.
// The link, company and title are written to posting.json in the run folder and the script reads that file, so none of them
// is ever an argument. The result is saved as employer.json; this kind proposes nothing.
// params: { url, company?, title? }; url may be '' when company and title are given. build(params, env) -> { error } or a node run. finalize(output, meta) -> { artifacts } (pure).
import { postingUrl, cleanText } from '../kinds/common.mjs';
import { textOf } from './shared.mjs';
import { runOut } from './apply-shared.mjs';

const VERDICTS = ['employer_url', 'found', 'board_without_role', 'no_board', 'unidentified'];
const MATCHES = ['', 'origin', 'exact', 'near', 'contained'];
const LIVE = ['open', 'closed', 'unknown'];
const str = (v, max) => cleanText(typeof v === 'string' ? v : '', max);
const link = (v) => { const u = postingUrl(typeof v === 'string' ? v : ''); return u && u.length <= 2000 ? u : ''; };

// Pure: the script's JSON text to a clean verdict object, or null when it is not readable.
export function parseEmployerResult(text) {
  let j;
  try { j = JSON.parse(String(text ?? '')); } catch { return null; }
  if (!j || typeof j !== 'object' || !VERDICTS.includes(j.verdict)) return null;
  const near = Array.isArray(j.near) ? j.near.slice(0, 3).map((n) => ({ title: str(n?.title, 200), url: link(n?.url) })).filter((n) => n.title) : [];
  return {
    verdict: j.verdict,
    match: MATCHES.includes(j.match) ? j.match : '',
    employerUrl: link(j.employerUrl),
    board: str(j.board, 300),
    live: LIVE.includes(j.live) ? j.live : 'unknown',
    complete: j.complete === true,
    near,
    evidence: str(j.evidence, 400),
  };
}

export const runKind = {
  name: 'employer-check',
  lane: 'scan',
  timeoutMs: 180000,
  build(params, env = {}) {
    const url = postingUrl(params?.url);
    const company = str(params?.company, 200);
    const title = str(params?.title, 200);
    // A pasted job without its link is looked for by company and title alone.
    if (!url && !(params?.url === '' && company && title)) return { error: 'The posting link must be a web address' };
    const posting = { url, company, title };
    // On the confirm page there is no run folder yet, so nothing is written then.
    if (env.runId && env.state?.writeIn) env.state.writeIn(env.runId, 'posting.json', `${JSON.stringify(posting)}\n`);
    return {
      program: 'node',
      key: 'confirmAtEmployer',
      args: ['--input', runOut(env, 'posting.json'), '--json'],
      label: 'Look for this job on the employer\'s own site',
      contacts: [...(url ? [new URL(url).hostname] : []), 'the public job boards of the employer'],
    };
  },
  finalize(output) {
    const r = parseEmployerResult(textOf(output));
    if (!r) return { error: 'The employer check returned no readable result.' };
    return { artifacts: { 'employer.json': JSON.stringify(r) }, proposal: null };
  },
};
