// Settings, "Runs by itself" (/settings/jobs): one row for each job that works while Ownbuddy is closed, with its switch.
// The states come from data/own-jobs.mjs; the save is the direct action job-set. Works without JavaScript.
import { html, badge } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { addDays } from '../dates.mjs';
import { JOB_IDS } from '../data/own-jobs.mjs';

const [REMINDER, SCANS, WORKABLE] = JOB_IDS;
const JOBS = {
  [REMINDER]: { name: 'Interview reminder', what: () => 'Shows a Mac alert about an interview that is tomorrow.', when: 'Every day at 9:00 and 18:00. Uses the internet: no.' },
  [SCANS]: { name: 'Saved job searches', what: () => 'Looks for new jobs for the searches you saved.', when: 'Looks every 15 minutes whether a search is due. Uses the internet: yes, public job sites.' },
  [WORKABLE]: { name: 'New Berlin jobs from Workable', what: (route) => `Adds new Berlin jobs from Workable, a job site, to ${route ? 'Fresh for you' : 'your Inbox'}.`, when: 'Every 2 hours. Uses the internet: yes, Workable.' },
};

// The line after a press. done is a code from actions/own-jobs.mjs; anything else shows nothing.
const refused = (mac, way) => `Your ${mac ? 'Mac' : 'computer'} did not let Ownbuddy turn this ${way}. It is still ${way === 'on' ? 'off' : 'on'}.${mac ? ' Open System Settings, General, Login Items, allow it, then try again.' : ''}`;
const DONE = {
  on: ['success', (name) => `${name} is on. The other jobs did not change.`],
  off: ['success', (name) => `${name} is off. Your files are kept. The other jobs did not change.`],
  busy: ['info', () => 'This job is already being changed. Wait a moment.'],
  'refused-on': ['danger', (name, mac) => refused(mac, 'on')],
  'refused-off': ['danger', (name, mac) => refused(mac, 'off')],
  'failed-on': ['danger', (name) => `${name} could not be turned on. Try again, or restart your computer first.`],
  'failed-off': ['danger', (name) => `${name} could not be turned off. Try again, or restart your computer first.`],
  blocked: ['danger', (name) => `${name} cannot be changed from here.`],
};

// Plain words for the codes of reasonOf in data/own-jobs.mjs.
const WHY = {
  timeout: 'the search took too long and was stopped', stopped: 'the search was stopped before it ended', 'no-words': 'the search has no job title words to look for',
  network: 'the job sites could not be reached', 'disk-full': 'the disk is full', 'not-allowed': 'Ownbuddy was not allowed to read or write a file',
  'no-settings': 'the search settings file of Job hunt is missing', 'bad-settings': 'the search settings file of Job hunt could not be read',
};

// "is on" and the like are said only while the job still is so (an old tab, reload or back would else contradict the switch).
const isOn = (s) => s.on === true && s.owner === 'mine';
const STILL = { on: isOn, off: (s) => s.on === false, 'refused-on': (s) => !isOn(s), 'failed-on': (s) => !isOn(s), 'refused-off': (s) => s.on !== false, 'failed-off': (s) => s.on !== false };

// Dates in the time of this computer: "Saturday 19 December, 09:00", "Today, 26 December, 14:05".
export function clock({ now = Date.now, zone } = {}) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = (ms) => Object.fromEntries(format.formatToParts(ms).map((p) => [p.type, p.value]));
  const today = iso.format(now());
  const date = (ms) => {
    const p = parts(ms);
    return `${iso.format(ms) === today ? 'Today,' : p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute}`;
  };
  // For a time to come: "today at 18:00", "tomorrow at 09:00", "on Monday 28 December at 09:00".
  const coming = (ms) => {
    const p = parts(ms);
    const day = iso.format(ms);
    const word = day === today ? 'today' : day === addDays(today, 1) ? 'tomorrow' : `on ${p.weekday} ${p.day} ${p.month}`;
    return `${word} at ${p.hour}:${p.minute}`;
  };
  return { date, coming };
}

const note = (text, id) => html`<p class="note"${id ? html` id="${id}"` : ''}>${text}</p>`;
const warn = (body) => html`<div class="warning" role="status"><div>${body}</div></div>`;
const notice = (kind, text) => html`<div class="notice notice-${kind}" role="status"><div><p>${text}</p></div></div>`;

const press = (csrf, id, on, button) => html`<form method="post" action="/career/do/job-set" class="switch-form">${csrfInput(csrf)}<input type="hidden" name="job" value="${id}"><input type="hidden" name="on" value="${on ? '1' : '0'}">${button}</form>`;

function lastRunLine(s, time) {
  const { state, at, reason } = s.lastRun;
  if (state === 'running') return note('Running now.');
  if (state === 'never') return note(s.next ? `Last run: not yet. The first one is ${time.coming(s.next)}.` : 'Last run: never.');
  if (state === 'failed') {
    const again = s.on && s.next ? ` It tries again ${time.coming(s.next).replace(/^today /, '')}.` : '';
    const why = Object.hasOwn(WHY, reason) ? WHY[reason] : 'it stopped with a problem';
    return note(at === null ? html`The last run stopped with a problem.${again}` : html`${time.date(at)}: ${why}.${again}`);
  }
  return at === null ? '' : note(`Last run: ${time.date(at)}.`);
}

function tagOf(s) {
  const has = (code) => s.reasons.includes(code);
  if (!s.supported) return badge(has('mac-only') && s.id !== SCANS ? 'Mac only' : 'Not on this system');
  if (s.owner === 'other') return badge('Belongs to your other copy');
  if (s.owner === 'moved') return badge('Needs a fix', 'warn');
  if (has('last-run-failed')) return badge('Did not work', 'bad');
  return has('no-saved-searches') || has('all-paused') ? badge('Nothing to run', 'warn') : '';
}

function details(s, ctx, time) {
  const has = (code) => s.reasons.includes(code);
  if (!s.supported) return note(s.id === SCANS ? 'It works on a Mac or Linux only.' : 'It works on a Mac only.');
  const scanLink = html`<a href="/career/scan?tab=scheduled">Open ${ctx.look === 'route' ? 'Automatic searches' : 'Scheduled scans'}</a>`;
  const done = ctx.query?.get('done');
  return [
    s.owner === 'other' ? '' : lastRunLine(s, time),
    has('unreadable') ? warn(html`<p>This job could not be read, so there is no switch. Reload the page to try again.</p>`) : '',
    s.owner === 'moved' ? warn(html`<p>The Ownbuddy folder was moved or renamed, so this job cannot find it.</p>${s.controls.fix ? html`<div class="row-actions row-actions-start">${press(ctx.csrf, s.id, true, html`<button type="submit" class="btn btn-secondary">Fix this job</button>`)}</div>` : ''}`) : '',
    has('alerts-off') ? warn(html`<p>Mac alerts are off, so no alert will show. <a href="/settings#alerts">Turn on Mac alerts</a></p>`) : '',
    has('no-saved-searches') ? warn(html`<p>You have no saved searches, so nothing will run. ${scanLink}</p>`) : '',
    has('all-paused') ? warn(html`<p>All your saved searches are paused, so nothing will run. ${scanLink}</p>`) : '',
    // Said once: the line after a refused press has the same words.
    has('refused') && !(done === 'refused-on' && ctx.query.get('job') === s.id) ? notice('danger', refused(ctx.jobs.platform === 'darwin', 'on')) : '',
    has('job-hunt-off') ? html`<p class="note"><strong>Job hunt is off, this still runs.</strong></p>` : '',
    has('old-name') ? note('Set up under the old name, life-ops. Turning it off removes it. Turning it on again uses the new name.') : '',
  ];
}

function row(s, ctx, time) {
  const { name, what, when } = JOBS[s.id];
  const id = `job-${s.id}`;
  const query = ctx.query ?? new URLSearchParams();
  const code = query.get('done');
  const said = query.get('job') === s.id && Object.hasOwn(DONE, code ?? '') && (!Object.hasOwn(STILL, code) || STILL[code](s)) ? notice(DONE[code][0], DONE[code][1](name, ctx.jobs.platform === 'darwin')) : '';
  const inner = html`<span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span><span class="switch-word" aria-hidden="true">${s.on ? 'On' : 'Off'}</span>`;
  const can = s.on ? s.controls.turnOff : s.controls.turnOn;
  const control = can ? press(ctx.csrf, s.id, !s.on, html`<button type="submit" class="switch" role="switch" aria-checked="${s.on ? 'true' : 'false'}" aria-labelledby="${id}-name" aria-describedby="${id}-what ${id}-when">${inner}</button>`) : '';
  return html`<li class="mod-row mod-row-wrap" id="${id}">${said}<div class="mod-text"><strong id="${id}-name">${name}</strong> ${tagOf(s)}${note(what(ctx.look === 'route'), `${id}-what`)}${s.supported ? note(when, `${id}-when`) : ''}${details(s, ctx, time)}</div>${control}</li>`;
}

export async function render(ctx) {
  const states = await ctx.jobs?.read();
  const header = pageHeader({ title: 'Runs by itself', sub: 'Jobs that work even when Ownbuddy is closed.', back: ['/settings', 'Back to Settings'] });
  const page = (body) => ({ title: 'Runs by itself', lights: '/settings', body: html`${header}${body}` });
  if (!states) return page(html`<p class="note">The jobs could not be read right now. Reload the page to try again.</p>`);
  const time = clock(ctx.jobs);
  const asked = ctx.query?.get('job'); // its row stays for the line about it, also when it is no longer listed
  const copy = states.some((s) => s.reasons.includes('test-copy'))
    ? notice('info', 'This is a test copy with its own files. It cannot change the jobs of your real Ownbuddy.') : '';
  return page(html`${copy}<ul class="mod-list">${states.filter((s) => s.shown || s.id === asked).map((s) => row(s, ctx, time))}</ul>
<p class="note">While your computer is asleep or off, nothing runs. Jobs start again after it wakes or you log in.</p>
<p class="note">Turning a job off keeps your files. The <a href="/settings#morning">Morning card</a> and <a href="/settings/backups">weekly backup</a> have their own settings.</p>`);
}
