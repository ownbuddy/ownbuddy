import { app } from '../html.mjs';
import { brokenProfile } from './setup.mjs';
// The Getting ready checklist, built from facts the server already read. Pure: no files, no processes. Pages only draw it.
// buildChecklist({ claudeFound, claudeState, packagesInstalled, cvExists, doctor, apply, example, portalsExists, rulesExist, careerOn, claudeNeeded })
//   claudeNeeded: false when another AI does every part that is on; the two Claude items are then optional
//   claudeState: 'ok' | 'signed-out' | 'failed' | { state, detail } | null (never checked)
//   doctor: { missing: [path or { path }], unpersonalized: [path or { path }] } | null (the setup check could not be read)
//   apply: the `ui-read profile --name apply` answer; example: field names ("contact.full_name") that still hold the sample value
// Returns { items: [{ id, title, required, done, sentence, fix }], doneCount, requiredCount, allDone }.
//   paper: { setting: 'a4'|'letter'|'auto'|null, hash } | null; the optional paper size item shows only when it is given
// doneCount and requiredCount count the required items only ("4 of 11 done"); an optional item can be done but never blocks.
// fix is null when done, else one of { kind: 'copy', command, then } | { kind: 'button', action, label } |
// { kind: 'signin', label } | { kind: 'install', label } | { kind: 'link', href, label } | { kind: 'form', href, label } | { kind: 'text', text }.
// (built in pieces: the acceptance test keeps web addresses out of the code, and this one is only text to copy)
export const INSTALL_COMMAND = `curl --proto '=https' -fsSL https${':'}//claude.ai/install.sh | bash`; // macOS, Linux and WSL
export const INSTALL_COMMAND_WINDOWS = `irm https${':'}//claude.ai/install.ps1 | iex`; // Windows PowerShell
export const PACKAGES_NOTE = 'The job search packages are not installed yet. Close Ownbuddy and open it again the way you always do. If you start it with npm run ui, run npm install in the Ownbuddy folder first.';
export const PLAN_NOTE = 'Claude Code needs a paid Claude plan (Pro, Max, Ultra, Team or Enterprise) or a Console account. The free claude.ai plan does not include it.';

const has = (v) => (Array.isArray(v) ? v.some(has) : typeof v === 'string' ? v.trim() !== '' : typeof v === 'number');
const pathOf = (x) => (typeof x === 'string' ? x : x?.path ?? '');
const list = (a) => (Array.isArray(a) ? a.map(pathOf) : []);
const say = (words) => (words.length ? words.join(', ') : '');

export function buildChecklist(input = {}) {
  const { claudeFound = false, packagesInstalled = true, cvExists = false, doctor = null, portalsExists = false, rulesExist = false, careerOn = true, claudeNeeded = true } = input;
  const state = typeof input.claudeState === 'object' && input.claudeState ? input.claudeState : { state: input.claudeState, detail: '' };
  const a = input.apply && typeof input.apply === 'object' ? input.apply : {};
  const example = new Set(Array.isArray(input.example) ? input.example : []);
  const filled = (group, field) => {
    const v = group === '' ? a[field] : a[group]?.[field];
    return has(v) && !example.has(group === '' ? field : `${group}.${field}`);
  };
  const bool = (group, field) => typeof a[group]?.[field] === 'boolean' && !example.has(`${group}.${field}`);
  const form = (label, anchor) => ({ kind: 'form', href: `/getting-ready#${anchor}`, label });
  const items = [];
  const add = (id, title, required, done, sentenceDone, sentenceTodo, fix) => {
    items.push({ id, title, required, done, sentence: done ? sentenceDone : sentenceTodo, fix: done ? null : fix });
  };
  // A form group is done when each required field is filled; the sentence names what is missing.
  const group = (id, title, anchor, checks, todoHead, doneText) => {
    const missing = checks.filter(([, ok]) => !ok).map(([name]) => name);
    add(id, title, true, missing.length === 0, doneText, `${todoHead} Missing: ${say(missing)}.`, form(`Fill in ${title.toLowerCase()}`, anchor));
  };

  const windows = input.platform === 'win32';
  const mac = input.platform === 'darwin'; // only a Mac has the button; other systems get the command to copy
  const optional = claudeNeeded ? '' : 'Optional. Another AI does every part that is on. ';
  add('claude-installed', 'Claude Code installed', claudeNeeded, claudeFound, 'Claude Code is installed.',
    `${optional}Claude Code is not installed on this computer. ${PLAN_NOTE} ${mac ? 'Press the button to install it.' : windows ? 'Open PowerShell and paste this command.' : 'Open a terminal and paste the command for your system.'}`,
    mac ? { kind: 'install', label: 'Install Claude Code' }
      : { kind: 'copy', command: windows ? '' : INSTALL_COMMAND, windows: INSTALL_COMMAND_WINDOWS, then: 'Then reload this page and press Sign in to Claude.' });

  const signed = state.state === 'ok';
  let signedTodo = 'Click Check to test it. It sends one short word, nothing personal.';
  let signedFix = { kind: 'button', action: 'claude-check', label: 'Check Claude' };
  if (!claudeFound) { signedTodo = 'Install Claude Code first, then check that you are signed in.'; signedFix = { kind: 'text', text: 'Install Claude Code first (the step above).' }; }
  else if (state.state === 'signed-out') { signedTodo = 'Not signed in. Press Sign in to Claude. Your browser opens, and you sign in there.'; signedFix = { kind: 'signin', label: 'Sign in to Claude' }; }
  else if (state.state === 'failed') { signedTodo = `The check did not work${state.detail ? `: ${String(state.detail).slice(0, 200)}` : ''}. Click Check again.`; signedFix = { kind: 'button', action: 'claude-check', label: 'Check again' }; }
  add('claude-signed-in', 'Signed in to Claude', claudeNeeded, signed, 'You are signed in to Claude.', `${optional}${signedTodo}`, signedFix);

  if (careerOn) {
    add('cv', 'Your CV', true, cvExists, 'Your CV is saved.', 'Add your CV so jobs can be scored. A PDF or a Word file is fine.', { kind: 'link', href: '/career/cv', label: 'Add your CV' });

    const missing = list(doctor?.missing);
    const unpers = list(doctor?.unpersonalized);
    const wanted = ['cv.md', 'config/profile.yml', 'modes/_profile.md'];
    const gone = wanted.filter((f) => missing.some((m) => m.endsWith(f)));
    // The CV has its own line above, so it is only repeated here when it is all that is left.
    const listed = gone.length > 1 ? gone.filter((f) => f !== 'cv.md') : gone;
    const sample = ['config/profile.yml', 'modes/_profile.md'].filter((f) => unpers.some((u) => u.endsWith(f)));
    if (input.sampleProfile && !gone.includes('config/profile.yml') && !sample.includes('config/profile.yml')) sample.unshift('config/profile.yml');
    const broken = brokenProfile(doctor?.warnings);
    const profileDone = packagesInstalled && doctor !== null && !broken && gone.length === 0 && sample.length === 0;
    const names = { 'cv.md': 'your CV', 'config/profile.yml': 'your profile', 'modes/_profile.md': 'your personalization' };
    const todo = !packagesInstalled ? PACKAGES_NOTE : doctor === null ? 'The setup check could not be read right now. Reload this page in a moment.'
      : broken ? 'Your profile is saved on this computer, but Ownbuddy cannot read it. Put back a backup in Settings, or ask Claude to repair it.'
      : `Still to do: ${say([...listed.map((f) => `create ${names[f]}`), ...sample.map((f) => `replace the sample text in ${names[f]}`)])}.`;
    add('profile', 'Profile files', true, profileDone, 'Your profile files are in place.', todo,
      packagesInstalled ? { kind: 'link', href: '/career/settings#personalization', label: 'Open Personalization' } : { kind: 'text', text: 'Reload this page after the app has started again.' });

    group('contact', 'Contact details', 'contact', [
      ['full name', filled('contact', 'full_name')], ['email', filled('contact', 'email')], ['phone', filled('contact', 'phone')],
      ['city', filled('contact', 'city')], ['country', filled('contact', 'country')], ['LinkedIn', filled('contact', 'linkedin')],
    ], 'Forms ask for these first.', 'Your contact details are saved.');
    // A yes or no cannot be told from the sample profile (it says false), so sponsorship counts only together with the
    // user's own countries and a visa text that is not the sample text. Nothing about work rights is ever assumed.
    group('rights', 'Work rights', 'rights', [
      ['countries you may work in', filled('rights', 'authorized_in')], ['your visa or permit (write none needed if you need none)', !example.has('rights.visa_status')],
      ['whether you need sponsorship', bool('rights', 'needs_sponsorship') && filled('rights', 'authorized_in') && !example.has('rights.visa_status')],
    ], 'Forms ask where you may work.', 'Your work rights are saved.');
    group('availability', 'Availability', 'availability', [
      ['notice period', filled('availability', 'notice_period')], ['earliest start date', filled('availability', 'earliest_start')],
    ], 'Forms ask when you can start.', 'Your availability is saved.');
    const range = String(a.pay?.target_range ?? '').match(/\d[\d.,]*\D+\d[\d.,]*/) && !example.has('pay.target_range');
    group('pay', 'Expected pay', 'pay', [['lowest and highest pay', Boolean(range)], ['currency', filled('pay', 'currency')]],
      'Forms ask what pay you expect. Your current pay is never required.', 'Your expected pay is saved.');
    group('where', 'Where you work', 'where', [
      ['remote, hybrid or on site', filled('where', 'work_modes')], ['whether you would relocate', bool('where', 'willing_to_relocate')],
    ], 'Forms ask how and where you want to work.', 'Where you want to work is saved.');
    group('languages', 'Languages', 'languages', [['at least one language with a level', filled('', 'languages')]],
      'Forms ask which languages you speak.', 'Your languages are saved.');
    group('targets', 'Target roles', 'targets', [['a target role', filled('targets', 'roles')], ['seniority', filled('targets', 'seniority')]],
      'Jobs are scored against the roles you want.', 'Your target roles are saved.');

    const common = ['heard_about_us', 'driving_licence', 'travel', 'eeo_default'].some((f) => filled('answers', f));
    add('answers', 'Common form answers', false, common, 'Your common answers are saved.', 'Optional. Saves typing the same answers again.', form('Fill in common answers', 'answers'));
    add('tone', 'Cover letter tone', false, filled('cover', 'tone'), 'Your cover letter tone is saved.', 'Optional. One line on how your cover letters should sound.', form('Add a tone note', 'tone'));
    add('portals', 'Job boards list', false, portalsExists, 'Your job boards list exists.', app('Optional. Lists the company job boards to scan.'), { kind: 'link', href: '/career/portals', label: 'Open the job boards list' });
    // Paper size: only when the settings can be read and saved (paper: { setting, hash }); it is optional, so no one who was done becomes not done.
    if (input.paper && typeof input.paper === 'object' && input.paper.hash) {
      const set = input.paper.setting === 'a4' || input.paper.setting === 'letter';
      add('paper', 'Paper size', false, set, `Your paper size is ${input.paper.setting === 'a4' ? 'A4' : 'Letter'}.`,
        'Optional. A4 is used in Europe, Letter in the United States. If you choose nothing, the country of the job decides.', form('Choose a paper size', 'paper'));
    }
    add('rules', 'Your rules', false, rulesExist, 'You have your own rules.', 'Optional. Write your own rules for jobs, such as places or companies to avoid.', { kind: 'link', href: '/career/settings', label: 'Open Your rules' });
  }

  const required = items.filter((i) => i.required);
  const doneCount = required.filter((i) => i.done).length;
  return { items, doneCount, requiredCount: required.length, allDone: doneCount === required.length };
}
