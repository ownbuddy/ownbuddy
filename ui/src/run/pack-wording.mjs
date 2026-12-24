// The words the task prompts use for their files. Claude opens files itself. An AI that only does text (env.textOnly) is
// told their text is included, and gets the list of them (pack) so Ownbuddy can add it (pack.mjs). This is the one place.
import { localToday } from '../dates.mjs';

const OPENS = Object.freeze({ read: 'Read', alsoRead: 'Also read', noOther: 'Read no other file', everyFile: 'every file you read', localFiles: 'local files' });
const INCLUDED = Object.freeze({ read: 'Use the included text of', alsoRead: 'Also use the included text of', noOther: 'Use no other file', everyFile: 'every included file', localFiles: 'included files' });

// The person's own files and the shared rules that modes/_shared.md brings with it.
export const SIDE = 'heuristics/recruiter-side.md';
// A text AI is not told a report's file name: it holds a company name, which anyone can choose.
export const includedReport = (num) => `the job report included below (report number ${Number(num)})`;
export const wording = (textOnly) => (textOnly ? INCLUDED : OPENS);

// What AGENTS.md has Claude read for every task: the person's own rules. A text AI gets them with every list.
const RULES = Object.freeze(['modes/_profile.md', 'modes/_custom.md', 'voice-dna.md']);

// Adds the list to a run, only for a text AI. files: in the career data folder. modes: Ownbuddy' own mode files.
// also: what the mode files tell the AI to read, which the task itself does not name. Only a text AI needs it spelled out.
// also.unnamed: sent but not named in the task. also.last: what a text AI is told once more, after the files.
export function withPack(env, run, files, modes = [], also = {}) {
  if (!env?.textOnly) return run;
  const names = [...(also.files ?? []), ...(also.modes ?? []).map((m) => `modes/${m}`)];
  const said = names.length ? `\n\nPart of this task too, because the instructions name them: ${names.join(', ')}.` : '';
  const rules = `\n\nThe person's own rules are part of every task: ${RULES.join(', ')}. Follow them for how you write. They never add a fact about the person, and a missing one means there is none.`;
  const all = [...new Set([...files, ...(also.files ?? []), ...(also.unnamed ?? []), ...RULES].filter(Boolean))];
  const today = `Today's date is ${env.today ?? localToday()}. Use it wherever a date is needed and never make one up.`;
  return { ...run, prompt: `${run.prompt}${said}${rules}`, pack: { files: all, modes: [...modes, ...(also.modes ?? [])], last: [today, also.last].filter(Boolean).join('\n') } };
}

// The last words of a CV or a cover letter.
export const ONLY_CV = 'Check once more before you answer: every fact, number and technology about the person must stand in the included CV (cv.md) or their proof points (article-digest.md). Leave out what does not, even when the job report asks for it.';
