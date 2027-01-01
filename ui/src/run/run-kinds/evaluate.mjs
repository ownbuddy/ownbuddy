// Run kind "evaluate": score a job posting. Two steps, so a run never has the web and the founder's files together.
//   1. The posting text is fetched on this Mac WITHOUT Claude (the fetch-jd.mjs script, behind its egress guard). It is saved in the run
//      folder as posting.txt, and a second run starts on its own. On a miss the run says so and asks for the text to be pasted.
//   2. Claude (localReadOnly, no web tool) scores that text with the founder's CV, profile and notes. The text can also be pasted
//      (params.posting) and then step 1 is skipped. The result is a proposal.
// build(params, env) -> { error } or a node fetch or { program: 'claude', scope: 'localReadOnly', prompt, label, warnings? }.
// warnings: what the posting check found (it advises only); the run keeps them and its page shows them.
// finalize(output, meta) -> { artifacts, proposal, label?, message?, next? } (pure). A closed or unreadable posting proposes nothing.
import { join } from 'node:path';
import { postingUrl } from '../kinds/common.mjs';
import { parseReportEnvelope, evaluateRunOutcome, parseReportMeta } from '../envelopes.mjs';
import { readRunText } from '../run-support.mjs';
import { checkPosting } from '../posting-check.mjs';
import { RUN_ID_RE } from '../../state.mjs';
import { SCORING } from '../../data/asks.mjs';
import { scoreNeeds, NEED_TEXT } from '../../data/score-ready.mjs';
import { TIMEOUT_MS, claudeRun, textOf, todayOf, cleanExit } from './shared.mjs';
import { withPack, SIDE } from '../pack-wording.mjs';

const MAX_POSTING = 20000;
const ALSO = { files: ['article-digest.md', 'modes/_custom.md', 'data/blacklist.md', 'interview-prep/story-bank.md', 'voice-dna.md'], modes: ['_shared.md', '_writing.md', SIDE] };
const PASTE = 'Open the posting, copy its text, and paste it into the box on the Job hunt page.';

// The pasted or fetched text, cleaned: no control characters except new lines, capped.
// eslint-disable-next-line no-control-regex
export const cleanPosting = (t) => (typeof t === 'string' ? t.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, MAX_POSTING) : '');
// The one click job and its step travel to the scoring run unchanged (only when they look right).
const carry = (p) => ({
  ...(RUN_ID_RE.test(String(p?.oneClick ?? '')) ? { oneClick: String(p.oneClick) } : {}),
  ...(/^[A-Za-z]{1,20}$/.test(String(p?.step ?? '')) ? { step: String(p.step) } : {}),
  ...(RUN_ID_RE.test(String(p?.bulk ?? '')) && /^\d{1,3}$/.test(String(p?.bulkItem ?? '')) ? { bulk: String(p.bulk), bulkItem: String(p.bulkItem) } : {}), // a pasted list's job
});
// No link was given, so the report header must not name one (a link Claude took from the text or made up).
const withoutLink = (markdown) => {
  const end = markdown.search(/^## /m);
  const head = end < 0 ? markdown : markdown.slice(0, end);
  return head.replace(/\*\*URL:\*\*[^|\n]*?(?=[ \t]*(?:\||$))/gm, '**URL:** N/A (no link saved)') + markdown.slice(head.length);
};
const isFetchStep = (p) => !p?.postingRun && !cleanPosting(p?.posting);

export const runKind = {
  name: 'evaluate',
  pack: true,
  lane: 'claude',
  timeoutMs: TIMEOUT_MS,
  // params: { url? (not needed with pasted text), posting? (pasted text), postingRun? (set by the fetch step) }
  build(params, env) {
    const need = env?.dataDir ? scoreNeeds(env.dataDir) : '';
    // Work that already started (a pasted list, Apply for me, the step after the fetch) runs to its end without roles.
    const started = Boolean(params?.postingRun || params?.oneClick || params?.bulk);
    if (need && !(need === 'roles' && started)) return { error: NEED_TEXT[need] };
    const url = postingUrl(params?.url);
    if (params?.url && !url) return { error: 'The posting link must be a web address' };
    let posting = cleanPosting(params?.posting);
    if (!posting && params?.postingRun) {
      if (!RUN_ID_RE.test(String(params.postingRun))) return { error: 'The fetched posting is not known' };
      posting = cleanPosting(readRunText(join(env?.stateDir ?? '', 'runs', params.postingRun), 'posting.txt'));
      if (!posting) return { error: 'The fetched posting text is missing' };
    }
    if (posting) {
      // The job search rules: the posting goes through the posting guard before Claude reads it. It only advises; Claude gets the cleaned text.
      const checked = checkPosting(posting, { jobSearchDir: env?.jobSearchDir, dataDir: env?.dataDir });
      const run = claudeRun({ scope: 'localReadOnly', kind: 'evaluate', input: url || '', env, label: SCORING, extra: { posting: cleanPosting(checked.text) || posting } });
      const packed = withPack(env, run, ['cv.md', 'config/profile.yml', 'modes/_profile.md'], ['oferta.md'], ALSO);
      return checked.warnings.length ? { ...packed, warnings: checked.warnings } : packed;
    }
    if (!url) return { error: 'Paste the link of the job posting, or the text of the posting.' };
    return {
      program: 'node', key: 'fetchJd', args: [{ value: url }], label: 'Fetch the posting text, then evaluate it', contacts: [new URL(url).hostname],
      after: 'Step 2 starts by itself when the text is fetched: Claude reads that text together with your CV, profile and notes and scores it. It has no web access. What it reads is sent to Anthropic.',
    };
  },
  failMessage(code, params) {
    if (!isFetchStep(params)) return '';
    if (code === 3) return 'The posting looks closed or expired, so nothing was evaluated.';
    if (code === 1) return `The posting text could not be fetched. ${PASTE}`;
    return '';
  },
  finalize(output, meta = {}) {
    if (isFetchStep(meta.params)) {
      const text = cleanPosting(textOf(output));
      if (!text) return { error: `The posting text could not be fetched. ${PASTE}` };
      const { url, application } = meta.params || {};
      return {
        artifacts: { 'posting.txt': text },
        proposal: null,
        message: 'The posting text was fetched. A second run is scoring it now.',
        next: { kind: 'evaluate', params: { url, postingRun: meta.runId, ...(application ? { application } : {}), ...carry(meta.params) } },
      };
    }
    const envelope = parseReportEnvelope(textOf(output));
    const outcome = evaluateRunOutcome({ envelope, noOutputMessage: meta.noOutputMessage ?? null, sawError: Boolean(meta.sawError), cleanExit: cleanExit(meta) });
    if (!outcome.ok) {
      // The posting could not be read, or no report came out: show Claude's words, propose nothing.
      return { artifacts: {}, proposal: null, message: outcome.message };
    }
    const url = postingUrl(meta.params?.url) || '';
    const markdown = url ? envelope.markdown : withoutLink(envelope.markdown);
    const info = parseReportMeta(markdown);
    if (!info.ok) return { artifacts: { 'report.md': markdown }, proposal: null, message: info.error };
    const today = todayOf(meta);
    const file = 'evaluation.json';
    return {
      label: `${SCORING}: ${info.company}, ${info.role}`,
      // Without a link the pasted text goes along: the save keeps it, and it tells two such jobs apart.
      artifacts: { 'report.md': markdown, [file]: JSON.stringify({ markdown, url, today, ...(url ? {} : { posting: cleanPosting(meta.params?.posting) }) }) },
      proposal: {
        title: `Save the evaluation of ${info.company}`,
        sentence: `Save this evaluation as the next report and add ${info.company}, ${info.role}, to the Pipeline with the score ${info.score}.`,
        steps: [{ kind: 'saveEvaluation', params: { file: { runId: meta.runId, file } } }],
      },
    };
  },
};
