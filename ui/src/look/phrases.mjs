// The new look's names on pages that are still drawn as before. One place, applied when a page is drawn (shell.mjs
// layout): nothing is stored, no form value changes, and the classic look never comes here. walk.mjs leaves alone
// everything a person or Claude wrote. Only the app's own words and fixed whole phrases are listed.
import { walk, SPOKEN } from './walk.mjs';
import { OPEN, CLOSE } from './theirs.mjs';
import { STATUS_WORDS } from './words.mjs';

const STATUS = new Map(Object.entries(STATUS_WORDS));
const STORED = [...STATUS.keys()].join('|');

// A whole piece of text in a heading, link, button, label or cell.
const WHOLE = new Map(Object.entries({
  Pipeline: 'My jobs', Inbox: 'Fresh for you', 'Follow-ups': 'Check-ins', Portals: 'Job sites', Runs: 'Tasks', 'scan-free run': 'free search task',
  'Run page': 'Task page', 'Seed follow-up': 'Set date', 'Cold pitch': 'Pitch a company', 'Form helper': 'Draft form answers', 'Apply checklist': 'Apply by hand', 'Log follow-up': 'Check in', 'Mark followed up': 'I checked in', 'Add to pipeline': 'Keep', Evaluate: 'Get match', 'Evaluate with Claude': 'Get match', 'Only score a job': 'Only get the match', 'Fresh matches': 'Found by your searches', 'All scans': 'All searches', 'Free scan': 'Free search', 'Start a free scan': 'Start a free search',
  Archetype: 'Kind of role', Legitimacy: 'Is the job real',
  Assistant: 'Ask', History: 'What changed', Analytics: 'Insights', 'Apply for me': 'Fill forms for me', 'Job hunt Today': 'Next up',
  'Active scans': 'Active automatic searches', 'Pipeline by status': 'Jobs by stage', 'Rejected (no interview)': 'Not this time (no interview)',
  'Discarded (no application recorded)': 'Dropped or closed (no application recorded)', 'Still evaluated': 'Still to decide',
}));
// Page names that are ordinary words elsewhere ("Today" as a date): only in these elements.
const NAMED_ONLY = new Set(['Assistant', 'History']);
const NAME_TAGS = new Set(['a', 'h1', 'title']);

// Fixed whole phrases inside a sentence the app wrote, in this order.
const PHRASES = [
  ['The tracker row is marked', 'The job is marked'], ['the report and the tracker row', 'the report and the job in My jobs'],
  [/\btracker row #(\d+)/g, 'job #$1 in My jobs'], ['its tracker row', 'its job in My jobs'], ['the tracker row', 'the job in My jobs'], ['a tracker row', 'a job in My jobs'], ['The tracker row', 'The job in My jobs'],
  ['from the tracker', 'from My jobs'], ['of the tracker', 'of My jobs'], ['your tracker or Inbox', 'My jobs or Fresh for you'], ['your tracker', 'My jobs'], ['the tracker', 'My jobs'], ['The tracker', 'My jobs'], ['no tracker file', 'no jobs file'],
  ['on the Pipeline', 'in My jobs'], ['the Pipeline', 'My jobs'], ['your Pipeline', 'My jobs'], ['to pipeline', 'to My jobs'], ['in the pipeline', 'in My jobs'],
  ['to your Inbox', 'to Fresh for you'], ['to the Inbox', 'to Fresh for you'], ['your Inbox', 'Fresh for you'], ['the Inbox', 'Fresh for you'], ['the inbox', 'Fresh for you'], ['in inbox', 'in Fresh for you'], ['no inbox file', 'no file of fresh jobs'], [/^(Skip|Restore) inbox /, '$1 '],
  ['on the Today tab', 'in Find jobs'], ['Run Apply for me', 'Fill forms for me'], ['runs Apply for me', 'runs Fill forms for me'], ['Apply for me:', 'Fill forms for me:'], ['Apply for me is', 'Fill forms for me is'],
  ['Follow-ups from Job hunt', 'Check-ins from Job hunt'], ['Follow-ups are turned off', 'Check-ins are turned off'], ['Follow-ups due', 'Check-ins due'], ['Follow-up settings', 'Check-in settings'], ['Follow-ups sent', 'Check-ins sent'], ['Follow-up dates', 'Check-in dates'], ['Open Follow-ups', 'Open Check in'],
  ['job portals', 'job sites'], ['a portal can', 'a job site can'], ['which portals cannot', 'which job sites cannot'], ['No portals are shown', 'No job sites are shown'],
  ['New scheduled scan', 'New automatic search'], ['No scheduled scans yet', 'No automatic searches yet'], ['No scheduled scan matches', 'No automatic search matches'], ['the scheduled scans', 'the automatic searches'], ['scheduled scans', 'automatic searches'], ['Scheduled scans', 'Automatic searches'], ['scheduled scan', 'automatic search'], ['Scheduled scan', 'Automatic search'],
  ['due scans', 'due searches'], ['No scan is due', 'No search is due'], ['Runs a scan only if one is due', 'Searches only if one is due'], ['found in tracker', 'found in My jobs'], ['the scan schedule', 'the search schedule'], ['The scan schedule', 'The search schedule'], ['no scan runs by itself', 'no search runs by itself'], ['whether a scan is due', 'whether a search is due'],
  ['Scans that are paused never run. Scans contact', 'Searches that are paused never run. Searches contact'], ['Paused scans never run. Scans contact', 'Paused searches never run. Searches contact'], ['your saved scans', 'your saved searches'], ['Your saved scans', 'Your saved searches'], ['from every scan', 'from every search'], ['the job scan', 'the job search'], ['The job scan', 'The job search'], ['the scan keeps', 'the search keeps'], ['list the company job boards to scan', 'list the company job boards to search'], ['company job boards to scan', 'company job boards to search'],
  ['free scan', 'free search'], ['Free scan', 'Free search'], ['a scheduled scan', 'an automatic search'], ['found by scans', 'found by searches'], ['earlier scans', 'earlier searches'], ['Nothing is scanned here', 'Nothing is searched here'], ['from the scanner', 'from your searches'], ['the scan history', 'the search history'], ['The scan history', 'The search history'],
  // status names inside the app's own sentences
  [new RegExp(`^((?:You confirmed: |Done\\. )?Set (?:application \\d+, .*?, from|the status of \\d+ rows to)) (${STORED})(?: to (${STORED}))?\\.`), (all, start, a, b) => `${start} ${STATUS.get(a)}${b ? ` to ${STATUS.get(b)}` : ''}.`],
  [/\b(is marked|marked) Applied\b/g, '$1 Applied'],
  // one word for one thing
  ['Cold pitch', 'Pitch a company'],
  // three tools, three names: Fill forms for me (does it all), Draft form answers (for one form), Apply by hand (you copy)
  ['Form helper: fill a form you already have', 'Draft form answers: for a form you already have'], [/\b([Tt]he) form helper\b/g, '$1 form answers page'], [/\bForm helper\b/g, 'Draft form answers'],
  ['Open the apply checklist', 'Apply by hand'], [/\b[Aa]pply checklist\b/g, 'Apply by hand'],
  ['Evaluate a job link', "Get a job's match"],
  // the place is Check-ins, the thing is a check-in ("Ask a follow-up" in Study is a question, not this)
  [/\bFollow-ups\b/g, 'Check-ins'], [/(?<!Ask a )\bfollow-ups\b/g, 'check-ins'], [/\bFollow-up\b/g, 'Check-in'], [/(?<!Ask a )\bfollow-up\b/g, 'check-in'],
  [/\bfollowed up\b/g, 'checked in'], [/\bfollow up\b/g, 'check in'], [/\bFollow up\b/g, 'Check in'], [/^(\s*)Follow up: /, '$1Check in: '],
];

const change = (text, [from, to]) => (typeof from === 'string' ? text.replaceAll(from, to) : text.replace(from, to));

export function newWord(piece, tagName = '') {
  const core = piece.trim();
  if (!core) return piece;
  const tail = tagName === 'title' ? / - Ownbuddy$/.exec(core)?.[0] ?? '' : '';
  const name = core.slice(0, core.length - tail.length);
  let out = null;
  if (STATUS.has(name)) out = STATUS.get(name);
  else if (WHOLE.has(name) && (!NAMED_ONLY.has(name) || NAME_TAGS.has(tagName))) out = WHOLE.get(name);
  else if (name === 'Today' && tagName === 'title') out = 'Next up';
  if (out !== null) return piece.replace(core, () => out + tail);
  return PHRASES.reduce(change, piece);
}

const SUGGESTION = /<aside class="next-step"[\s\S]*?<\/aside>/g;

// The whole page, as the new look shows it. Next up is the place for the suggestion bar, so every other page leaves it out.
// A value a person or Claude wrote sits between two marks (theirs.mjs): only what is outside them gets a new name.
// The count runs on from piece to piece, because a marked value may hold a tag (a hidden amount, a Markdown text).
function outside() {
  let depth = 0;
  return (piece, tag) => piece.split(/([\uFDD0\uFDD1])/).map((part) => {
    if (part === OPEN) depth += 1;
    else if (part === CLOSE) depth -= 1;
    else return depth > 0 ? part : newWord(part, tag);
    return part;
  }).join('');
}

export function newNames(page, path = '') {
  // The page of one job keeps its card: it is about that job and holds its main button.
  const s = path.startsWith('/career/') && !/^\/career\/applications\/\d+$/.test(path) ? String(page).replace(SUGGESTION, '') : String(page);
  const inText = outside();
  return walk(s, {
    text: (piece, stack) => {
      const el = stack.at(-1);
      // an option without a value sends its text, so it stays
      if (el?.tag === 'option' && el.attrs.value === undefined) return piece;
      return inText(piece, el?.tag);
    },
    tag: (whole) => whole.replace(new RegExp(`(\\s(?:${SPOKEN.join('|')})=")([^"]*)(")`, 'g'), (all, open, value, close) => `${open}${outside()(value)}${close}`),
  });
}
