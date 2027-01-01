// The display words of the new look, in one place. Stored values never change: a word is used only when a page is drawn.
// Option values, the change log, CSV downloads and addresses keep the stored value.
import { STATUS_ORDER } from '../data/tracker.mjs';
import { app, html } from '../html.mjs';
import { marking } from './theirs.mjs';

export const STATUS_WORDS = Object.freeze({
  Evaluated: 'To decide', Speculative: 'Pitched', Applied: 'Applied', Responded: 'Replied', Assessment: 'Test', Interview: 'Interview',
  Offer: 'Offer', Hired: 'Hired', Rejected: 'Not this time', Discarded: 'Dropped or closed', SKIP: 'Not for me',
});

// Classic page name to the new name.
export const PLACE_WORDS = Object.freeze({
  Today: 'Next up', Pipeline: 'My jobs', 'Follow-ups': 'Check-ins', Inbox: 'Fresh for you', Portals: 'Job sites', 'Scheduled scans': 'Automatic searches',
  Config: 'Preferences', Settings: 'Preferences', Runs: 'Tasks', Workers: 'Tasks', Assistant: 'Ask', History: 'What changed', 'Apply for me': 'Fill forms for me',
  Analytics: 'Insights', CV: 'My CV', Design: 'Look', Documents: 'Files',
});

// Words that are not stored statuses.
export const STATE_WORDS = Object.freeze({ new: 'New', ready: 'Ready to send', checkin: 'Check in', score: 'match' });

const BY_LOWER = new Map(Object.entries(STATUS_WORDS).map(([k, v]) => [k.toLowerCase(), v]));
// An unknown status shows as written.
export const statusWord = (stored) => BY_LOWER.get(String(stored ?? '').trim().toLowerCase()) ?? String(stored ?? '');
export const placeWord = (name) => (Object.hasOwn(PLACE_WORDS, name) ? PLACE_WORDS[name] : name);

// For select boxes: [stored value, shown word]. <option value> keeps the stored value.
export const statusOptions = (list = STATUS_ORDER) => list.map((s) => [s, statusWord(s)]);

// The confirm and result lines of the status actions, built from the plan's args (never by swapping words in a sentence,
// so a company or role name is left alone). null means the plan's own words are right as they are.
export function shownPlan(action, args, rows = []) {
  const w = statusWord;
  // The new look's button says Hide, so the job is named by its title, never by a line number.
  if (/^inbox-(skip|restore)$/.test(action)) {
    const role = String(args?.role ?? '').trim();
    const company = String(args?.company ?? '').trim();
    const job = !role ? 'this job' : company ? `${role} at ${company}` : role;
    return { sentence: action === 'inbox-skip' ? `Hide ${job}.` : `Show ${job} again.`, rows: [role ? job : 'This job'] };
  }
  const label = (r) => `Row ${r.num}, ${r.company}, ${r.role}`;
  if (action === 'status' && args?.rows?.length && args.status) {
    const list = args.rows;
    const many = list.length > 1;
    const [r] = list;
    const sentence = list.every((x) => x.status === args.status)
      ? `Nothing to change: ${many ? `all ${list.length} rows are` : `application ${r.num}, ${r.company}, is`} already ${w(args.status)}.`
      : many ? `Set the status of ${list.length} rows to ${w(args.status)}.`
        : `Set application ${r.num}, ${r.company}, from ${w(r.status)} to ${w(args.status)}.`;
    return { sentence, rows: list.map((x) => `${label(x)}: ${w(x.status)} to ${w(args.status)}`) };
  }
  if (action === 'status-undo' && args?.rows?.length) {
    const [r] = args.rows;
    return { sentence: null, rows: [`${label(r)}: now ${w(r.status)}`] };
  }
  if (action === 'interview-date' && args?.row) {
    const change = `The status changes from ${w(args.row.status)} to ${w('Interview')}.`;
    return { sentence: null, rows: rows.map((line) => (line.startsWith('The status changes from ') ? change : line)) };
  }
  return null;
}

// A stored status shown as a value: known ones are the app's words (the new look rewords them), others stay as written.
export const appStatus = (stored) => (STATUS_ORDER.includes(stored) ? app(stored) : stored);

// A message that starts with the app's own name for the thing that failed; the rest (a script's words) stays.
export const appStart = (message, start) => (String(message).startsWith(start)
  ? html`${app(start)}${String(message).slice(start.length)}` : message);

// Whole lines the app writes into a plan, a result or a task title, with their new wording. Anchored at both ends with
// only the app's own words replaced, so a name or a note inside a line stays as written. Display only.
const LINES = [
  [/^((?:Claude wants to: )?Set application \d+ to )([A-Za-z]+)$/, (all, start, status) => `${start}${statusWord(status)}`],
  [/^((?:Done\. )?)Add (\d+ roles?) to your Inbox\.$/, '$1Add $2 to Fresh for you.'],
  [/^((?:Done\. )?Delete application \d+, [\s\S]*), from the tracker\.$/, '$1, from My jobs.'],
  [/^This removes the row from the tracker\.([\s\S]*?)A copy of the tracker from before the delete\b/, 'This removes the job from My jobs.$1A copy of My jobs from before the delete'],
  [/^(Row \d+, [\s\S]*, status )([A-Za-z]+)$/, (all, start, status) => `${start}${statusWord(status)}`],
  [/^((?:Done\. )?)(Create|Change|Delete|Pause|Resume|Run) the scheduled scan\b/, '$1$2 the automatic search'],
  [/^(Roles it already added to) your Inbox stay there\.$/, '$1 Fresh for you stay there.'],
  [/^Scan: /, 'Search: '],
  [/^The scan is removed\./, 'The search is removed.'],
  [/^((?:Done\. )?)Turn on the scan schedule on this computer\.$/, '$1Turn on the search schedule on this computer.'],
  [/^((?:Done\. )?)Remove the scan schedule from this computer\.$/, '$1Remove the search schedule from this computer.'],
  [/^What: a small background job that checks every 15 minutes whether a scan is due\.$/, 'What: a small background job that checks every 15 minutes whether a search is due.'],
  [/^What: the background job that starts due scans is removed\. Your saved scans are kept\b/, 'What: the background job that starts due searches is removed. Your saved searches are kept'],
  [/Paused scans never run\. Scans contact public job boards and add new roles to your Inbox\.$/, 'Paused searches never run. Searches contact public job boards and add new roles to Fresh for you.'],
  [/^Apply for me: /, 'Fill forms for me: '],
  [/^Apply checklist: /, 'Apply by hand: '], [/^Form helper(?=: |$)/, 'Draft form answers'], [/^Cold pitch(?= · |$)/, 'Pitch a company'],
  [/^Open the form helper(?=$| for )/, 'Open the form answers page'],
  [/^The tracker row is marked PDF ready$/, 'The job is marked PDF ready'],
  [/^(Nothing is saved to) your tracker and nothing is\b/, '$1 My jobs and nothing is'],
  [/^Save the report and the tracker row$/, 'Save the report and the job in My jobs'],
  [/^scan-free run$/, 'free search task'],
  [/^((?:Done\. )?)Record that you followed up on application /, '$1Record that you checked in on application '],
  [/: a follow-up is added$/, ': a check-in is added'],
  [/^((?:Done\. )?)Move the next follow-up of application /, '$1Move the next check-in of application '],
  [/: next follow-up (\d{4}-\d\d-\d\d)$/, ': next check-in $1'],
  [/^((?:Done\. )?)Clear the pinned next follow-up date of application /, '$1Clear the set check-in date of application '],
  [/^The usual rhythm decides the next date again\. Logged follow-ups stay\./, 'The usual rhythm decides the next date again. Past check-ins stay.'],
  [/^((?:Done\. )?)Set the first follow-up date for application /, '$1Set the first check-in date for application '],
  [/: the next follow-up gets a fixed date$/, ': the next check-in gets a fixed date'],
  [/^The date comes from when you applied and your follow-up rhythm\./, 'The date comes from when you applied and your check-in rhythm.'],
  [/^Follow-up (\d+) is removed \(application /, 'Check-in $1 is removed (application '],
  [/^((?:Done\. )?)Change your follow-up settings in your profile\./, '$1Change your check-in settings in your profile.'],
  [/^(Today's card is written\. (?:\d+ )?)([Ff])ollow-up(s?)\b/, (all, start, f, s) => `${start}${f === 'F' ? 'Check' : 'check'}-in${s}`],
  [/^Follow-ups: /, 'Check-ins: '], [/^Days until the first follow-up\b/, 'Days until the first check-in'], [/^Days between follow-ups\b/, 'Days between check-ins'],
  [/^(Most [^:]*?) follow-ups\b/, '$1 check-ins'],
  // the briefing line: counts and the app's own words only
  [/(^|, )(\d+) follow-up(s?) due(?=[,.])/, '$1$2 check-in$3 due'],
  [/^Evaluate a posting(?=: |$)/, "Get a job's match"], [/^Score a job(?=: |$)/, "Get a job's match"],
  [/^Turn on the scan schedule$/, 'Turn on the search schedule'], [/^Turn off the scan schedule$/, 'Turn off the search schedule'],
  [/^Remove the scan schedule$/, 'Remove the search schedule'],
  // run titles
  [/^Assistant(?=: |$)/, 'Ask'], [/^Free scan(?=, last )/, 'Free search'],
  [/^Scheduled scans, check due scans now(?=\.?$)/, 'Automatic searches, run the due ones now'], [/^Scheduled scan, run now(?=\.?$)/, 'Automatic search, run now'],
  [/^Fetch the posting text, then evaluate it(?=\.?$|: )/, 'Fetch the posting text, then get the match'],
  // a match: asked for, shown and saved
  [/^Ask Claude to evaluate this job posting\.$/, "Ask Claude to get this job's match."],
  [/^Save the evaluation of /, 'Save the match for '],
  [/^Save this evaluation as the next report and add ([\s\S]*), to the Pipeline with the score /, 'Save this match as the next report and add $1, to My jobs with the score '],
  [/^(Make the tailored CV PDF for report [\s\S]*) and mark it ready in the Pipeline\.$/, '$1 and mark it ready in My jobs.'],
  [/^The posting looks closed or expired, so nothing was evaluated\.$/, 'The posting looks closed or expired, so no match was made.'],
  [/^(No report \d+ was found\.) Evaluate this posting first\.$/, "$1 Get this posting's match first."],
  [/^(This application has no report yet\.) Evaluate the posting first\b/, '$1 Get its match first'],
  [/Queue (\d+) evaluation (runs?), one for each shortlisted job /, 'Queue $1 match $2, one for each shortlisted job '],
  // My jobs, not the tracker
  [/^There is no tracker file\.$/, 'There is no jobs file.'],
  [/^That tracker row was not found\.$/, 'That job was not found in My jobs.'],
  [/^(The report was saved, but) its tracker row could not be found\.$/, '$1 its job in My jobs could not be found.'],
  [/^Nothing was saved, so there is no tracker row to go on with\.$/, 'Nothing was saved, so there is no job in My jobs to go on with.'],
  [/^(The report (?:has no Machine Summary|is missing [a-z ]+|has a tab or a new line in \w+), so) the tracker row cannot be built( from it)?\.$/, '$1 the job in My jobs cannot be built$2.'],
  [/^(There is too little in) your tracker (for advice yet\.)$/, '$1 My jobs $2'],
  [/^(Advice needs at least \d+ applications in) your tracker\./, '$1 My jobs.'],
  [/^(\d+) you already have in your tracker or Inbox\. They are skipped\.$/, '$1 you already have in My jobs or Fresh for you. They are skipped.'],
  [/^None of them is in your tracker or Inbox yet\.$/, 'None of them is in My jobs or Fresh for you yet.'],
  [/^(Each job runs) Apply for me(, one at a time: its) evaluation is saved as a report and a tracker row,/, '$1 Fill forms for me$2 match is saved as a report and a job in My jobs,'],
  // Fresh for you, not the Inbox
  [/^There is no inbox file\.$/, 'There is no file of fresh jobs.'],
  [/^There is no inbox line (\d+)\.$/, 'There is no line $1 in Fresh for you.'],
  [/^Restore inbox ([\s\S]*) to the open list\.$/, 'Restore $1 to the open list.'],
  [/^Skip inbox /, 'Skip '],
  [/^No shortlisted job is waiting in the inbox\.$/, 'No shortlisted job is waiting in Fresh for you.'],
  [/^That job is not waiting in the inbox\.$/, 'That job is not waiting in Fresh for you.'],
  [/^(Nothing to add: (?:those roles are|that role is) already in) your Inbox or your tracker\.$/, '$1 Fresh for you or My jobs.'],
  [/^(Roles may be added to) your Inbox\. It runs only a scan that is due \(one scan\b([\s\S]*?) on that scan\./, '$1 Fresh for you. It runs only a search that is due (one search$2 on that search.'],
  [/^(It adds the new roles it finds to) your Inbox(, and saves the time of this run on the) scheduled scan\.$/, '$1 Fresh for you$2 automatic search.'],
  // searches, not scans
  [/^That scan is not known\.$/, 'That search is not known.'],
  [/^The results of that scan could not be read\.$/, 'The results of that search could not be read.'],
  [/^That role is not a fresh match in the scan history\.$/, 'That role is not a fresh match in the search history.'],
  [/^Give the scan a name\.$/, 'Give the search a name.'],
  [/^That scheduled scan is not known\.?$/, 'That automatic search is not known.'],
  [/^Scan (?=[0-9a-f]{8}-)/, 'Search '],
  [/^(When the schedule is installed, this) scan (will contact public job boards and add new roles to) your Inbox by itself\.$/, '$1 search $2 Fresh for you by itself.'],
  [/^The scanner returned no readable result\.$/, 'The search returned no readable result.'],
  [/^No scan is due right now\.$/, 'No search is due right now.'],
  [/^The scan schedule is on\. It checks every 15 minutes whether a scan is due\.$/, 'The search schedule is on. It checks every 15 minutes whether a search is due.'],
  [/^The scan schedule is removed\. Scans run only when you start them\.$/, 'The search schedule is removed. Searches run only when you start them.'],
  [/^The scan schedule (could not be turned on|could not be removed)\./, 'The search schedule $1.'],
  // check-ins
  [/^The follow-up number (is not a number\.|must be a number)$/, 'The check-in number $1'],
  [/^There is no logged follow-up (\d+)\.$/, 'There is no logged check-in $1.'],
  [/^Remove the follow-up logged on (?=\d{4}-)/, 'Remove the check-in logged on '],
  [/^This follow-up changed since you asked; please look again\.$/, 'This check-in changed since you asked; please look again.'],
  [/^Days to follow up after a reply\b/, 'Days to check in after a reply'],
  // other tools and pages
  [/ You can change the words, places and companies any time under More, Portals\.$/, ' You can change the words, places and companies any time under Find jobs, Job sites.'],
  [/or use the form helper\.$/, 'or use Draft form answers.'],
  [/ The started runs are on the Runs page\b/, ' The started runs are on the Tasks page'],
];
// The app's own words that stand before a whole line.
const LEAD = /^((?:Done\. )?(?:[\s\S]*?\bStart a run: |Claude wants to: |Look at the failed run: )?)([\s\S]*)$/;
export const appLine = (line) => {
  if (typeof line !== 'string' || !marking.getStore()) return line;
  const [, lead, rest] = LEAD.exec(line);
  return lead + LINES.reduce((s, [from, to]) => s.replace(from, to), rest);
};
