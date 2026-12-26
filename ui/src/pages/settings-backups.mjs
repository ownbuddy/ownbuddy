// Settings, Backups (/settings/backups), and the Backups card in Settings. The state comes from care-wiring.mjs; the
// saves are the direct actions of actions/care.mjs. A message shows only when the state just read says the same.
// Works without JavaScript.
import { html, raw, app, sens, badge } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { clock } from './settings-jobs.mjs';
import { many, number, size, showButton, yourBackups } from './settings-backups-list.mjs';

const dayWords = (day) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00Z`)).replace(',', '');

const HEAD = 'Ownbuddy Backups';
const APART = 'This place cannot be used. Your files and the backups would lie inside each other.';
// Why the place cannot be used, or why a backup did not work: fixed words for fixed codes.
const PLACE = {
  link: `${HEAD} is not a normal folder. Rename what is there, then try again.`,
  file: `${HEAD} is not a normal folder. Rename what is there, then try again.`,
  unreadable: `Ownbuddy cannot open the ${HEAD} folder. Check that you may open it, then try again.`,
  data: 'Ownbuddy cannot find your data folder. Put it back, then try again.',
  'inside-data': APART, 'data-inside': APART, 'inside-app': APART, relative: 'This place cannot be used for backups.',
  disk: 'Your settings name a backup place that this version cannot use, so nothing is backed up.',
};
const CODE = {
  ...PLACE,
  write: 'Ownbuddy cannot save in this folder. Check that you may change it, then try again.',
  'no-place': PLACE.relative,
  full: 'The disk filled up, so the backup stopped. The half copy was removed. Your earlier backups are safe.',
  many: 'There are too many files for one backup.',
  unfinished: 'Ownbuddy stopped or the computer went to sleep. It is not in your list.',
  stopped: 'It was stopped. It is not in your list.',
  incomplete: 'Some files could not be copied. The rest is saved.',
};
const reason = (code) => CODE[code] ?? 'Try again.';

const box = (cls, body) => html`<div class="${cls}" role="status"><div>${body}</div></div>`;
const danger = (body) => box('notice notice-danger', body);
const amber = (body) => box('warning', body);
const info = (body) => box('notice notice-info', body);

const press = (ctx, id, label, cls = 'btn btn-primary') => html`<form method="post" action="/career/do/backup-now" class="gr-inline">${csrfInput(ctx.csrf)}<button type="submit" class="${cls}" id="${id}">${label}</button></form>`;
const again = (ctx, id) => html`<div class="row-actions row-actions-start">${press(ctx, id, 'Try again', 'btn btn-secondary')}</div>`;

const space = (last) => (Number.isFinite(last.need) && Number.isFinite(last.free) ? `It needs ${size(last.need)} and ${size(last.free)} is free. Free some space, then try again.` : 'Free some space, then try again.');

function missed(last) {
  const names = last.missing ?? [];
  const n = last.missingCount ?? names.length;
  const what = n === 1 && names[0]?.why === 'changed' ? '1 file changed while it was being copied.' : `${many(n, 'file')} could not be copied.`;
  const more = n > names.length && names.length ? html`<li>${app(`and ${number(n - names.length)} more`)}</li>` : '';
  return html`<p><strong>Backup not complete.</strong> ${what} The rest is saved.</p>${names.length ? html`<details class="fold backup-missing"><summary>Which files</summary><ul>${names.map((m) => html`<li>${sens(m.p)}</li>`)}${more}</ul></details>` : ''}`;
}

// What needs saying about backups, on the page and on the card: running, a place that cannot be used, a backup that
// did not work or is not complete. '' when all is well.
function trouble(ctx, s, date, id) {
  if (s.phase === 'running') {
    const p = s.progress;
    const count = id === 'card' ? '' : p ? ` ${number(p.files)} of ${many(p.totalFiles, 'file')}.` : ' Looking at your files.';
    return info(html`<p><strong>Backing up.</strong>${count}</p><p>You can leave this page. The backup goes on.</p>`);
  }
  const last = s.last;
  const why = (code) => (code === 'space' && last ? space(last) : reason(code));
  if (s.failed) {
    const code = s.place.problem ?? s.failed.code;
    return html`${danger(html`<p><strong>Your weekly backup did not work.</strong> ${why(code)}</p>${again(ctx, `${id}-again`)}`)}${s.good ? html`<p class="note">Last good backup: ${date(Date.parse(s.good.at))}.</p>` : ''}`;
  }
  if (s.place.problem) return danger(html`<p>${PLACE[s.place.problem] ?? PLACE.relative}</p>`);
  if (s.place.gone) return danger(html`<p><strong>The ${HEAD} folder is gone.</strong> If you moved it, move it back to your home folder. Or press Back up now to start a new one.</p>`);
  if (!last || last.code === 'busy' || last.code === 'empty') return '';
  if (last.ok) return last.complete ? '' : amber(html`${missed(last)}${again(ctx, `${id}-again`)}`);
  if (last.code === 'unfinished') return amber(html`<p><strong>The last backup did not finish.</strong> ${CODE.unfinished}</p>`);
  if (last.code === 'stopped') return amber(html`<p><strong>The last backup was stopped.</strong> It is not in your list.</p>`);
  if (last.code === 'space') return danger(html`<p><strong>Not enough space. No backup was made.</strong></p><p>${space(last)}</p>`);
  return danger(html`<p><strong>The backup did not work.</strong> ${reason(last.code)}</p>`);
}

// "Backup done" after a press: since is when it was pressed, and the backup it names must still be there.
function done(ctx, s, date) {
  const since = Number(ctx.query?.get('since'));
  const last = s.last;
  if (!since || s.phase !== 'idle' || !last?.ok || !last.complete || Date.parse(last.at) < since || !s.backups.some((r) => r.name === last.name)) return '';
  const links = last.links ? html`<p>${many(last.links, 'shortcut')} to files elsewhere ${last.links === 1 ? 'was' : 'were'} left out.</p>` : '';
  const git = last.git ? html`<p>A version history folder (.git) was left out.</p>` : '';
  return box('notice notice-success', html`<p><strong>Backup done.</strong> ${date(Date.parse(last.at))}, on this computer. ${many(last.files, 'file')}, ${size(last.bytes)}.</p>${links}${git}<div class="row-actions row-actions-start">${showButton(ctx, last.name, '', 'show-done')}</div>`);
}

const SAID = {
  busy: (s) => (s.phase === 'running' ? info(html`<p>A backup is already running. This page shows it.</p>`) : ''),
  updating: () => info(html`<p>Ownbuddy is updating. Try again when it is done.</p>`),
  restore: () => info(html`<p>A backup cannot start right now. Try again later.</p>`),
  failed: () => danger(html`<p><strong>The backup did not start.</strong> Try again.</p>`),
  gone: () => info(html`<p>That backup is not there any more.</p>`),
  'show-failed': () => danger(html`<p>The folder could not be opened. Open ${HEAD} in your home folder.</p>`),
};

const lastLine = (s, date) => {
  if (s.never) return html`<p><strong>You have no backup yet.</strong></p>`;
  const g = s.good;
  if (!g) return '';
  const lost = g.here && s.phase === 'idle' && !s.place.problem && !s.place.gone && !s.backups.some((r) => r.name === g.name) ? ' It is not in the folder any more.' : '';
  return html`<p>Last backup: ${date(Date.parse(g.at))}. ${many(g.files, 'file')}, ${size(g.bytes)}, on this computer.${lost}</p>`;
};

function nowCard(ctx, s, date) {
  const said = ctx.query?.get('said') ?? '';
  const word = Object.hasOwn(SAID, said) ? SAID[said](s) : '';
  const notes = s.notesBroken ? amber(html`<p>Ownbuddy cannot read its own notes about your backups. Your backups are not changed. Press Back up now to write the notes again.</p>`) : '';
  const button = s.phase === 'running' || s.nothing ? '' : html`<div class="row-actions row-actions-start">${press(ctx, 'backup-now', 'Back up now')}</div>`;
  const elsewhere = ctx.care.platform === 'darwin' ? 'For that, use Time Machine on a Mac, or copy the backup folder to an outside disk.' : 'For that, copy the backup folder to an outside disk.';
  return html`<section class="card" id="now"><h2>Back up now</h2>${word}${done(ctx, s, date)}${trouble(ctx, s, date, 'page')}${notes}${s.nothing ? html`<p>There is nothing to back up yet. Add something first, then come back.</p>` : s.failed && s.good && s.phase === 'idle' ? '' : lastLine(s, date)}${button}<p class="note">A copy on this computer helps after a mistake. It does not help if the computer is lost or broken. ${elsewhere}</p><p class="note">Anyone who can open the folder can read your files. Passwords, keys and program parts are not in a backup.</p></section>`;
}

function weeklyCard(ctx, s) {
  const w = s.weekly;
  const q = ctx.query?.get('weekly');
  const said = q === 'saved' && !w.broken ? box('notice notice-success', html`<p>Saved. Weekly backup is ${w.on ? 'on' : 'off'}.</p>`) : '';
  const broken = w.broken ? amber(html`<p>Ownbuddy cannot read your settings file, so the weekly backup does not run and cannot be changed. Rename the file settings.json in the ui-state folder of your data folder, then set this again.</p>`) : '';
  const form = w.broken ? '' : html`<form method="post" action="/career/do/backup-weekly" class="morning-form">${csrfInput(ctx.csrf)}<label><input type="checkbox" id="weekly-on" name="on" value="1"${w.on ? raw(' checked') : ''}> Back up my files every week</label><button type="submit" class="btn btn-secondary" id="weekly-save">Save</button></form>`;
  const next = w.broken ? '' : html`<p class="note">${w.on && w.next ? `Next backup: ${dayWords(w.next)}, or when you next open Ownbuddy after that.` : 'Weekly backup is off. It runs only while Ownbuddy is open.'}</p>`;
  return html`<section class="card" id="weekly"><h2>Weekly backup</h2>${said}${broken}${form}${next}</section>`;
}

const dates = (ctx) => clock(ctx.jobs ?? {}).date;

export async function render(ctx) {
  const header = pageHeader({ title: 'Backups', sub: 'A copy of your own files, kept apart from them.', back: ['/settings', 'Back to Settings'] });
  const page = (body) => ({ title: 'Backups', lights: '/settings', body: html`${header}${body}` });
  let s;
  try { s = await ctx.care.state({ tell: true }); } catch { return page(html`<p class="note">Backups could not be read right now. Reload the page to try again.</p>`); }
  const date = dates(ctx);
  const refresh = s.phase === 'running' ? raw('<meta http-equiv="refresh" content="3">') : '';
  return page(html`${refresh}${nowCard(ctx, s, date)}${weeklyCard(ctx, s)}${s.place.problem ? '' : yourBackups(ctx, s, date)}`);
}

// The one line on Home after a weekly backup that did not work (empty otherwise). It goes when a backup works.
export const homeBackupLine = (ctx) => (ctx.care?.failed?.() ? html`<p class="warning update-line" role="status">Your weekly backup did not work. <a href="/settings/backups">See why</a></p>` : '');

// The card in Settings. state: of care.state(), or null when it could not be read.
export function backupsCard(ctx, state) {
  const open = html`<p><a class="btn btn-secondary" href="/settings/backups">Open Backups</a></p>`;
  if (!state) return html`<section class="card" id="backups"><h2>Backups</h2>${open}</section>`;
  const date = dates(ctx);
  const g = state.good;
  const last = g ? html`<p>Last backup: ${date(Date.parse(g.at))}. ${g.complete ? badge('Complete', 'good') : badge('Not complete', 'warn')}</p>` : state.never ? html`<p>You have no backup yet.</p>` : '';
  const weekly = state.weekly.broken ? 'Your settings file cannot be read, so the weekly backup does not run.' : state.weekly.on && state.weekly.next ? `Next weekly backup: ${dayWords(state.weekly.next)}.` : 'Weekly backup is off.';
  const button = state.phase === 'running' || state.nothing || state.failed || (state.last?.ok && !state.last.complete) ? '' : html`<div class="row-actions row-actions-start">${press(ctx, 'card-now', 'Back up now')}</div>`;
  return html`<section class="card" id="backups"><h2>Backups</h2>${trouble(ctx, state, date, 'card')}${last}<p class="note">${weekly}</p>${button}${open}</section>`;
}
