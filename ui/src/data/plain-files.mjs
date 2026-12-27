// Claude names its files in a report ("not in cv.md"). A person reads "not in your CV". Only the page changes, never the file.
const FILE_WORDS = [['cv.md', 'your CV'], ['config/profile.yml', 'your profile'], ['profile.yml', 'your profile'], ['modes/_profile.md', 'your personalization'], ['article-digest.md', 'your project notes'],
  ['data/blacklist.md', 'your list of companies to skip'], ['data/applications.md', 'your Pipeline'], ['data/pipeline.md', 'your Inbox'], ['data/scan-history.tsv', 'the list of jobs seen before'],
  ['interview-prep/story-bank.md', 'your interview stories'], ['portals.yml', 'your job boards list']];
const MARK = '\u0001';
// "no the scoring rules" reads "no scoring rules"; "a your CV" reads "your CV".
function fixArticles(text) {
  return text.replace(/\b([Aa]n?|[Tt]he|[Nn]o) +\u0001(the |your |an (?=Ownbuddy))?/g, (all, article, own = '') => {
    if (/^no$/i.test(article)) return `${article} `;
    if (!own) return `${article} `;
    return article[0] === article[0].toUpperCase() ? own[0].toUpperCase() + own.slice(1) : own;
  }).replaceAll(MARK, '');
}

// No page has a company research button, so a sentence (or the part after ";") that tells the person to run it is left out.
function dropResearchHint(text) {
  return text.split('\n').map((line) => (/\/[a-z]+-[a-z]+ deep/.test(line)
    ? line.split(/(?<=[.!?;|])(?=\s)/).filter((part) => !/\/[a-z]+-[a-z]+ deep/.test(part)).join('').replace(/;$/, '.').trimStart()
    : line)).join('\n');
}

// Claude's note about how its own run works ("I could not save anything in this read-only run") is nothing for the person.
const RUN_NOTE = /(^|[\n.!?] *)I (?:could not|couldn['’]t|cannot|can['’]t|did not|didn['’]t|was not able to|was unable to)\b[^\n]*?\b(?:headless|read-only|repo['’]?s? scripts?)\b[^\n.!?]*[.!?]?[ \t]*/g;

export function plainFiles(text) {
  // MARK stands before every replaced name, so "a", "an", "the" and "no" in front of it can be put right at the end.
  let t = dropResearchHint(String(text ?? '').replace(/(?:Error: )?portals\.yml not found[^\n]*/g, 'You have no job boards list yet. Open Getting ready to make one.').replace(RUN_NOTE, '$1')).replace(/\bkept as [\w./-]+\.bak\b/g, 'kept as a copy');
  t = t.replace(/(?<!\w)`?\/[a-z]+-[a-z]+ cover(?: [\w-]+)?`?/g, `${MARK}"Draft cover letter" on the job page`)
    .replace(/(?<!\w)`?\/[a-z]+-[a-z]+ pdf(?: [\w-]+)?`?/g, `${MARK}"Tailor CV" on the job page`).replace(/(?<!\w)`?\/[a-z]+-[a-z]+ (?:scan|apply|tracker|contacto|training|project|batch|pipeline|patterns|followup)`?/g, `${MARK}Ownbuddy`);
  t = t.replace(/(?<![\w-])[\w./-]+\.(?:yml|md|json|csv|tsv)\.bak\b/g, `${MARK}the kept copy`);
  for (const [file, words] of FILE_WORDS) t = t.replaceAll(`\`${file}\``, MARK + words).replaceAll(file, MARK + words);
  t = t.replace(/`?\bmodes\/[\w-]+\.md`?/g, `${MARK}the scoring rules`);
  t = t.replace(/<!--[^>]{0,400}-->/g, '').replace(/`?\b_(?:shared|writing|profile)\.md`?/g, `${MARK}the scoring rules`).replace(/`[a-z]+(?:-[a-z]+)*\.mjs`|\b[a-z]+(?:-[a-z]+)+\.mjs\b/g, `${MARK}an Ownbuddy check`)
    .replace(/your profile(?: →|:)? `?target_roles(?:\.[a-z_]+)*`?/g, `${MARK}the target roles in your profile`).replace(/`?\btarget_roles\.[a-z_]+\b`?/g, `${MARK}your target roles`).replace(/`?(?:\blocal:)?\bjds\/[\w.-]+\.(?:md|txt)`?/g, `${MARK}the saved posting`).replace(/ \((?=[^()\n]{0,60}\))[^()\n]*\b(?:headless|no shell)\b[^()\n]*\)/g, '').replace(/\bheadless run\b/g, 'background run').replace(/\bheadless\b/g, 'in the background');
  t = t.replace(/ ?\(batch mode\)/gi, '').replace(/(your profile)(?: →|:|,)? `?(?:location|candidate)\.(country|city|languages)\b`?/g, '$1 ($2)').replace(/`?\b(?:location|candidate)\.(country|city|languages)\b`?/g, `${MARK}the $1 in your profile`);
  t = t.replace(/`?\bculture_screen(?:\.[a-z_]+)*\b`? is not (?:configured|set)\b/g, 'you have not set what matters to you in a company').replace(/`?\bculture_screen(?:\.[a-z_]+)*\b`?/g, `${MARK}your wishes about the company`);
  t = fixArticles(t).replace(/(^|[.!?|] |\| )an Ownbuddy check/gm, '$1An Ownbuddy check');
  t = t.replace(/(^|[.!?|] |\| )you have not set what/gm, '$1You have not set what');
  // "Your cv.md" would otherwise read "Your your CV".
  return t.replace(/\b([Yy]our) your\b/g, '$1').replace(/\b(?:a|the) your CV\b/g, 'your CV').replace(/(^|[.!?|] |\| )your (?=CV|profile|personalization|project notes|list of companies|Pipeline|Inbox|interview stories|target roles)/gm, '$1Your ');
}
