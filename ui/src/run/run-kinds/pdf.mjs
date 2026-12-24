// Run kind "pdf": tailor the CV for one application. Claude reads the CV, profile and report; the content comes back inline as JSON
// and our code builds the HTML in the chosen design (cv-design.mjs build). A broken design choice stops the run before Claude starts.
// The proposal is "make the PDF" (write kind saveCvPdf). Nothing is saved until the founder confirms.
import { NUM } from '../kinds/common.mjs';
import { parseCvJsonEnvelope, pdfRunOutcome } from '../envelopes.mjs';
import { designStatus, designBuild } from '../cv-design.mjs';
import { screenName } from '../../data/design.mjs';
import { TIMEOUT_MS, claudeRun, findReport, fixOfRun, textOf, cleanExit } from './shared.mjs';
import { withPack, SIDE, ONLY_CV } from '../pack-wording.mjs';

export const runKind = {
  name: 'pdf',
  pack: true,
  lane: 'claude',
  timeoutMs: TIMEOUT_MS,
  // params: { report } (the report number of the application), and for a correction fixRun, fixKind, fixPages, fixMax, fixWhy
  build(params, env) {
    if (!NUM.test(String(params?.report))) return { error: 'The report must be a number' };
    const reportFile = findReport(env, params.report);
    if (!reportFile) return { error: `No report ${params.report} was found. Evaluate this posting first.` };
    const design = designStatus(env);
    if (!design.ok) return { error: design.message };
    const run = claudeRun({ scope: 'localReadOnly', kind: 'pdf', input: String(Number(params.report)), env, label: `Tailor the CV for report ${params.report}`, extra: { reportFile, fix: fixOfRun(params, env, 'cv.json') } });
    return withPack(env, run, ['cv.md', 'article-digest.md', 'config/profile.yml', reportFile], ['pdf.md'], { files: ['modes/_profile.md', 'modes/_custom.md', 'voice-dna.md'], modes: ['_writing.md', SIDE], last: ONLY_CV });
  },
  finalize(output, meta = {}) {
    const envelope = parseCvJsonEnvelope(textOf(output));
    const outcome = pdfRunOutcome({ envelope, noOutputMessage: meta.noOutputMessage ?? null, sawError: Boolean(meta.sawError), cleanExit: cleanExit(meta) });
    if (!outcome.ok) return { artifacts: {}, proposal: null, message: outcome.message };
    const built = designBuild(meta, envelope.payload);
    if (!built.ok) return { artifacts: { 'cv.json': `${JSON.stringify(envelope.payload, null, 2)}\n` }, proposal: null, message: built.message };
    const shown = screenName(built.design?.name, built.design?.displayName) ?? 'chosen'; // the name the pages show
    const artifacts = { 'cv.json': `${JSON.stringify(envelope.payload, null, 2)}\n`, 'cv.html': built.html };
    const warnings = [...built.warnings]; // already says what the design has no place for
    const report = String(meta.params?.report ?? '');
    if (!NUM.test(report)) return { artifacts, warnings, proposal: null, message: 'The report number is missing, so no PDF was proposed.' };
    const format = built.paper?.format === 'a4' ? 'a4' : 'letter';
    return {
      artifacts,
      warnings,
      proposal: {
        title: `Make the CV PDF for report ${report}`,
        sentence: `Make the tailored CV PDF for report ${report} in the ${shown} design (page format ${format}) and mark it ready in the Pipeline.`,
        steps: [{ kind: 'saveCvPdf', params: { report, format, file: { runId: meta.runId, file: 'cv.html' } } }],
      },
    };
  },
};
