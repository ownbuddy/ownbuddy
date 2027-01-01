// Settings, "Check everything works" (/settings/check) and its card in Settings. The result comes from data/health.mjs;
// the words for it are all here. Pressing Check is the direct action check-run. Works without JavaScript.
import { html, raw, app, badge } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { reportHref } from '../page-type.mjs';
import { clock } from './settings-jobs.mjs';
import { many, size } from './settings-backups-list.mjs';
import { CAREER_KEYS } from '../data/health.mjs';
import { JOB_IDS } from '../data/own-jobs.mjs';

const [REMINDER, SCANS, WORKABLE] = JOB_IDS;
const JOB_NAMES = { [REMINDER]: 'Interview reminder', [SCANS]: 'Saved job searches', [WORKABLE]: 'New Berlin jobs from Workable' };

const SUB = 'It only reads. Nothing is changed or sent, and no AI is used.';
const TAGS = { needs: ['Needs you', 'bad'], look: ['Have a look', 'warn'], unchecked: ['Could not check', 'warn'], notset: ['Not set up yet', 'neutral'], skipped: ['Not checked', 'neutral'], good: ['Good', 'good'] };

const READY = ['/getting-ready', 'Open Getting ready'];
const AI = ['/settings#ai', 'Open AI settings'];
const RUNS = ['/settings/jobs', 'Open Runs by itself'];
const BACKUPS = ['/settings/backups', 'Open Backups'];
const UPDATES = ['/settings#updates', 'Open Updates'];
const REPORT = [reportHref('/settings/check'), 'Report a problem'];
// The button of a red or amber line: the report form opens with that line's own fixed words in it (reportLine below).
const report = (r) => [`${REPORT[0]}&line=${encodeURIComponent(r.key)}&code=${encodeURIComponent(r.code)}`, REPORT[1]];

// A button that depends on the state or the look is a function of (line, ctx). A page is named as the menu names it.
const named = (ctx, route, classic) => `Open ${ctx.look === 'route' ? route : classic}`;
const MY_JOBS = (ctx) => ['/career/applications', named(ctx, 'My jobs', 'Pipeline')];
// Making a PDF: the design page is the one with the notice and the button that puts the program in.
const DESIGN = (r, ctx) => ['/career/design', named(ctx, 'Look', 'Design')];
const TRACKER = (r, ctx) => (r.code === 'none' ? MY_JOBS(ctx) : report(r));
const CV = (r, ctx) => (r.code === 'none' ? READY : ['/career/cv', named(ctx, 'My CV', 'CV')]);
const YOUR_PROFILE = (r, ctx) => (r.code === 'unreadable' ? report(r) : r.code === 'check' ? ['/career/settings', named(ctx, 'Preferences', 'Job hunt settings')] : READY);
const FILES = (r) => (r.state === 'notset' ? null : report(r));
const BACKUP = (r) => (r.code === 'readonly' ? report(r) : BACKUPS);
// The AI card can mend a settings file only when the file stops the AI tasks; any other damage has no button anywhere.
const SETTINGS = (r, ctx) => (r.code === 'choice' || ctx.runs?.trouble?.() ? AI : report(r));

const job = (r) => JOB_NAMES[r.job] ?? 'A job';
// An AI: its name and where its sign in is put right. words: by code, of the line's own state.
const ai = (name, fix) => ({
  title: name,
  fix,
  words: {
    in: `Found. You were signed in when Ownbuddy last used it. No question was asked.`,
    'not-found': 'Not found.',
    'signed-out': 'You are not signed in.',
    unusable: `Ownbuddy cannot use it as it is now.`,
    failed: 'Its last check did not work.',
    untested: 'Found. It has not been tested yet.',
    unknown: 'Found. Ownbuddy has not used it yet, so it does not know if you are signed in.',
  },
});
const NEEDED = 'Job hunt needs it before it can score a job.';
// Getting ready does not mend the parts, so the line says what to do and the button reports it.
const PARTS = {
  title: 'Ownbuddy’s own parts', fix: report,
  words: {
    ok: 'All there, and the program it runs on is new enough.',
    'old-node': 'The program Ownbuddy runs on is too old for it. Report it, to hear how to get a newer one.',
    'no-packages': 'A part of Ownbuddy is missing. Close Ownbuddy and start it again, and it puts the part in by itself. If this stays, report it.',
  },
};
const applications = (r, one, any) => (r.n ? one(r.n) : any);

// key -> { title, words: { code: sentence or (line) => sentence }, fix: [href, label] of its one button, if any }
const LINES = {
  parts: PARTS,
  'ai:claude': ai('Claude', READY),
  'ai:codex': ai('Codex (Beta)', AI),
  'ai:copilot': ai('Copilot (Beta)', AI),
  'ai:ollama': { title: 'Ollama (Beta)', fix: ['/settings/ollama', 'Set up Ollama'], words: { in: 'Its model passed the test. Ollama was not asked now.', 'no-model': 'No tested model is ready.', failed: 'Its model did not pass the last test.' } },
  files: { title: 'Your files', fix: FILES, words: { ok: 'They can be opened and saved.', none: 'Nothing is saved yet.', closed: 'Ownbuddy cannot save your files. Restart Ownbuddy. If it stays, report it.', away: 'Part of your files is kept in another place that cannot be reached. If it is on a disk, connect it, then press Check again.' } },
  settings: { title: 'Your settings', fix: SETTINGS, words: { ok: 'They can be read.', unreadable: 'Your settings file cannot be read.', choice: 'Your saved choice of AI could not be understood.' } },
  space: { title: 'Free space', words: { free: (r) => `${size(r.n)} free.`, low: (r) => `Only ${size(r.n)} free. Free some space.` } },
  tracker: {
    title: 'Job hunt files', fix: TRACKER,
    words: {
      ok: 'They can be read.', none: 'You have no list of applications yet.',
      line: (r) => `Your list of applications has a line that cannot be read${applications(r, (n) => `, at application ${n}`, '')}. Ownbuddy cannot put it right. Report it.`,
      unreadable: 'Your list of applications cannot be read. Report it.',
      reports: (r) => `The saved report of ${applications(r, (n) => `application ${n}`, 'an application')} is missing. Ownbuddy cannot make it again. Report it.`,
      'job-sites': 'Your list of job sites cannot be read. Report it.',
      'reports-unsure': 'A saved report does not fit your list of applications. Report it.',
    },
  },
  cv: { title: 'Your CV', fix: CV, words: { ok: 'Ready.', none: NEEDED, 'no-experience': 'Some checks cannot read the work experience in your CV. Use the heading Experience, and start each job with a line like ### Company — Location.' } },
  profile: { title: 'Your profile', fix: YOUR_PROFILE, words: { ok: 'Ready.', none: NEEDED, unreadable: 'Your profile file cannot be read, so Job hunt cannot use it. Report it.', check: 'Something in your profile needs a look. The next page says what.' } },
  pdf: { title: 'Making PDF files', fix: DESIGN, words: { ok: 'Ready.', missing: 'The program that makes PDF files is missing, so you cannot make a CV or save it as a PDF until you put it in. The button for that is on the next page.', design: 'Your chosen design cannot be used, so no new CV can be made. The next page says why.', 'own-design': 'A design of your own cannot be used. The next page says why.' } },
  jobs: {
    title: 'Jobs that run by themselves', fix: RUNS,
    words: {
      on: 'The ones that are on work.', off: 'None is turned on.', moved: (r) => `${job(r)} cannot find the Ownbuddy folder.`, stopped: (r) => `${job(r)} did not work last time.`,
      'alerts-off': (r) => `${job(r)}: Mac alerts are off, so no alert will show.`, 'no-searches': (r) => `${job(r)}: you have no saved searches, so nothing will run.`,
      'all-paused': (r) => `${job(r)}: all your saved searches are paused, so nothing will run.`, refused: (r) => `${job(r)}: your computer did not let it be turned on.`,
      unreadable: (r) => `${job(r)} could not be read.`, 'other-copy': (r) => `${job(r)} belongs to your other copy of Ownbuddy, so it was not looked at.`,
      'not-run': (r) => `${job(r)} is on, but it has not been seen to run yet.`, 'test-copy': 'This is a test copy, so they were not looked at.',
    },
  },
  backup: {
    title: 'Last backup', fix: BACKUP,
    words: {
      age: (r) => (r.n ? `${many(r.n, 'day')} old.` : 'Made less than a day ago.'), old: (r) => `${many(r.n, 'day')} old.`, never: 'You have no backup yet.',
      incomplete: 'The last backup is not complete.', failed: 'The last backup did not work.', unfinished: 'The last backup did not finish.',
      gone: 'The Ownbuddy Backups folder is gone.', place: 'The place for backups cannot be used.', disk: 'Your chosen outside disk cannot be used right now. Connect it, then press Check again.', 'disk-other': 'Your chosen outside disk cannot be used right now. Open Backups to see why.', 'disk-readonly': 'Your chosen disk can only be read. Choose another place for backups.', 'other-place': 'Your last backup is on an outside disk you used before. Press Back up now to make one here.', lost: 'The last backup is not in the folder any more.', damaged: 'The last backup cannot be used.',
      unrecorded: 'Ownbuddy has no note of when the last backup was made.', 'just-started': 'A backup is starting. Press Check again in a minute.',
      readonly: 'Ownbuddy cannot save into the Ownbuddy Backups folder. Allow changes to that folder again, then press Check again.',
    },
  },
  update: { title: 'New version', fix: UPDATES, words: { latest: 'You have the latest version.', new: 'A new version is ready.', offline: 'This needs the internet.', 'not-yet': 'Ownbuddy has not looked for one lately.', zip: 'This copy cannot update itself yet.' } },
};

// When a line could not be looked at, whichever it is.
const NOT_LOOKED = { late: 'It took too long. Press Check again.', broke: 'It could not be checked. Press Check again.' };

function textOf(r) {
  const words = LINES[r.key].words;
  const w = r.state === 'unchecked' && Object.hasOwn(NOT_LOOKED, r.code) ? NOT_LOOKED[r.code] : Object.hasOwn(words, r.code) ? words[r.code] : NOT_LOOKED.broke;
  return typeof w === 'function' ? w(r) : w;
}

// What the report form is filled with for a red or amber line: its title and fixed words, never a number, a name or a
// path. key and code come from the address, so anything that is not a line of the check gives ''.
export function reportLine(key, code) {
  if (!Object.hasOwn(LINES, key ?? '') || !Object.hasOwn(LINES[key].words, code ?? '') || ['ok', 'none'].includes(code)) return '';
  if (!['parts', 'files', 'settings', 'tracker', 'profile', 'backup'].includes(key)) return '';
  const w = LINES[key].words[code];
  return `Check everything works says, under ${LINES[key].title}: ${typeof w === 'function' ? w({ key, code }) : w}`;
}

// The one sentence on top and its look. The first that fits wins.
export function summary(lines) {
  const of = (state) => lines.filter((l) => l.state === state).length;
  const [need, worth, missed, unset] = [of('needs'), of('look'), of('unchecked'), of('notset')];
  const things = (n) => many(n, 'thing');
  const more = (n) => (n === 1 ? '1 more is worth a look.' : `${n} more are worth a look.`);
  if (need) {
    const text = [`${things(need)} ${need === 1 ? 'needs' : 'need'} you.`, worth ? more(worth) : '', missed ? `${missed} could not be checked.` : ''];
    return { text: text.filter(Boolean).join(' '), look: lines.some((l) => l.key === 'files' && l.state === 'needs') ? 'notice notice-danger' : 'warning' };
  }
  if (missed) return { text: `${things(missed)} could not be checked. ${worth ? `${things(worth)} ${worth === 1 ? 'is' : 'are'} worth a look.` : 'The rest is good.'}`, look: 'warning' };
  if (worth) return { text: `Nothing is broken. ${things(worth)} ${worth === 1 ? 'is' : 'are'} worth a look.`, look: 'warning' };
  const extra = [
    unset ? `${things(unset)} ${unset === 1 ? 'is' : 'are'} not set up yet.` : '',
    lines.some((l) => l.code === 'offline') ? 'You are offline, so new versions were not looked up.' : '',
    lines.some((l) => l.key.startsWith('ai:') && l.state === 'skipped') ? 'Your AI sign in was not checked.' : '',
  ];
  return { text: ['Everything works.', ...extra].filter(Boolean).join(' '), look: 'notice notice-success' };
}

const OLD = 24 * 60 * 60 * 1000;
const note = (cls, body) => html`<div class="${cls}" role="status"><div>${body}</div></div>`;
const press = (ctx, label, cls = 'btn btn-primary') => html`<form method="post" action="/career/do/check-run" class="gr-inline">${csrfInput(ctx.csrf)}<button type="submit" class="${cls}">${label}</button></form>`;
const actions = (...inner) => html`<div class="row-actions row-actions-start check-actions">${inner}</div>`;
const RUNNING = 'Checking. This takes up to a minute.';
// "today, 27 December, 10:00": the date sits inside a sentence.
const when = (ctx, at) => clock(ctx.jobs ?? {}).date(at).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase());

// The last result with the lines of parts that are on now.
function lastOf(ctx) {
  const last = ctx.health?.last() ?? null;
  const career = ctx.modules?.career !== false;
  return last && { at: Date.parse(last.at), lines: last.lines.filter((l) => career || !CAREER_KEYS.includes(l.key)) };
}

const row = (ctx) => (r, i) => {
  const line = LINES[r.key];
  const [word, kind] = TAGS[r.state];
  const fix = r.state !== 'good' && r.state !== 'unchecked' && !(r.key === 'update' && r.code === 'offline') ? (typeof line.fix === 'function' ? line.fix(r, ctx) : line.fix) : null;
  return html`<li class="mod-row mod-row-wrap"><div class="mod-text"><strong id="check-${i}">${app(line.title)}</strong> ${badge(word, kind)}<p class="note">${app(textOf(r))}</p>${fix ? actions(html`<a class="btn btn-secondary" href="${fix[0]}" aria-describedby="check-${i}">${app(fix[1])}</a>`) : ''}</div></li>`;
};

export function render(ctx) {
  const header = pageHeader({ title: 'Check everything works', sub: SUB, back: ['/settings', 'Back to Settings'] });
  const page = (body) => ({ title: 'Check everything works', lights: '/settings', body: html`${header}<div id="result">${body}</div>` });
  if (ctx.health?.running()) return page(html`${raw('<meta http-equiv="refresh" content="3">')}${note('notice notice-info', html`<p>${RUNNING} This page refreshes by itself.</p>`)}`);
  const last = lastOf(ctx);
  if (!last) return page(html`<p class="empty">Not checked yet.</p>${actions(press(ctx, 'Check now'))}`);
  const top = summary(last.lines);
  const old = ctx.health.now().getTime() - last.at > OLD ? html` This is an old result. Press Check again to see how things are now.` : '';
  return page(html`${note(top.look, html`<p><strong>${top.text}</strong></p>`)}<p class="note">Checked ${when(ctx, last.at)}.${old}</p>
<ul class="mod-list check-list">${last.lines.map(row(ctx))}</ul>${actions(press(ctx, 'Check again'))}
<p class="note">Still stuck? <a href="${REPORT[0]}">${REPORT[1]}</a>. The report leaves your private things out.</p>`);
}

// The card in Settings.
export function checkCard(ctx) {
  const running = ctx.health?.running();
  const last = running ? null : lastOf(ctx);
  const said = running ? RUNNING : last ? `Last check: ${when(ctx, last.at)}. ${summary(last.lines).text}` : 'Not checked yet.';
  const see = running || last ? html`<a class="btn btn-secondary" href="/settings/check">${running ? 'See how far it is' : 'See the result'}</a>` : '';
  return html`<section class="card" id="check"><h2>Check everything works</h2><p>${said}</p><p class="note">${SUB}</p>${actions(running ? '' : press(ctx, 'Check now', 'btn btn-secondary'), see)}</section>`;
}
