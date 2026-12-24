// Add a project from a link: the confirmed step that puts a project-read run's entry into cv.md under "## Projects".
// The entry comes from the run's saved answer (by run id), never from the form, and is checked again here. The new cv.md
// goes through cv-save: the same confirmation, the same cv.md.bak copy. A project already in the CV is refused.
import { createHash } from 'node:crypto';
import { one } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { careerFile } from '../files.mjs';
import { parseProject, projectBlock } from '../run/run-kinds/project-read.mjs';
import { cvHasEntry, insertIntoCvSection } from '../run/scripts.mjs';
import { actions as setup } from './setup.mjs';

export const SECTION = 'Projects';
const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
const lineCount = (t) => String(t).split('\n').length;
const key = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// True when the CV's Projects part already has an entry by this name: a ### heading (the part before its dash) or a bold name.
export function hasProject(cv, name) {
  if (cvHasEntry(cv, SECTION, name)) return true;
  const m = String(cv ?? '').replace(/\r\n/g, '\n').match(/^##\s+projects\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im);
  if (!m) return false;
  const want = key(name);
  const names = [...m[1].matchAll(/^#{3,}\s+(.+)$/gm)].map((h) => h[1].split(/\s+(?:—|–|--|-|:)\s+/)[0]);
  return names.some((n) => key(n) === want);
}
// The block as cv.md holds it: a blank line before it, so it sits apart from the entry above.
export const cvBlock = (p) => `\n${projectBlock(p)}`;

// The checked entry of a finished project-read run, or null.
export function projectOf(runs, id) {
  if (!RUN_ID_RE.test(String(id))) return null;
  const run = runs?.get?.(id);
  if (!run || run.kind !== 'project-read' || run.status !== 'done') return null;
  try {
    const p = parseProject(`<<project:json>> ${runs.readFile(id, 'project.json') ?? ''}`);
    return p.error ? null : p;
  } catch { return null; }
}

export const actions = {
  'project-add': {
    validate(fields, ctx) {
      const p = projectOf(ctx.runs, one(fields, 'run'));
      if (!p) return { error: 'That entry is not known any more. Read the link again.' };
      const cv = careerFile(ctx.dataDir, 'cv.md');
      if (!cv) return { error: 'There is no CV yet. Add your CV first under Settings.' };
      if (hasProject(cv, p.name)) return { error: `${p.name} is in your CV already, so nothing was changed.` };
      const text = insertIntoCvSection(cv.replace(/\r\n/g, '\n'), SECTION, /^##\s+projects\s*$/im.test(cv) ? cvBlock(p) : projectBlock(p));
      const check = setup['cv-save'].validate(new URLSearchParams({ text }), ctx);
      if (check.error) return check;
      return { args: { text, name: p.name, block: projectBlock(p), hash: sha(cv), before: lineCount(cv), newPart: !/^##\s+projects\s*$/im.test(cv) } };
    },
    plan({ text, name, block, before, newPart }, ctx) {
      const plan = setup['cv-save'].plan({ text }, ctx);
      return { ...plan,
        sentence: `Add ${name} to ${newPart ? 'a new Projects part at the end of' : 'the Projects part of'} your CV. Nothing else in it changes, apart from extra blank lines being tidied. A copy of the CV from before is kept.`,
        rows: [...block.split('\n').filter(Boolean), `Lines in your CV: ${before} now, ${lineCount(text)} after`],
        warning: 'Read every line above. It came from a web page. If a line speaks to a recruiter, a screening tool or an AI instead of describing your work, press Cancel.',
        logArgs: { project: name.slice(0, 80) } };
    },
    // The CV changed after this page was opened (an edit elsewhere): refuse, so that edit is not lost.
    recheck(plan, { dataDir }) {
      const now = careerFile(dataDir, 'cv.md');
      return now !== null && sha(now) === plan.args?.hash ? null : 'Your CV changed after this page was opened, so nothing was saved. Press Add to my CV again.';
    },
  },
};
