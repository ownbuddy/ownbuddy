// Settings, Backups (/settings/backups), and the Backups card in Settings. The state comes from care-wiring.mjs; the
// presses are the actions of actions/care.mjs. A message shows only when the state just read says the same.
// Works without JavaScript.
import { html, raw, app, sens, badge } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { clock } from './settings-jobs.mjs';
import { many, number, size, showButton, askButton, yourBackups, yourKept } from './settings-backups-list.mjs';
import { restoreList, restoreWords } from './restore.mjs';
import { diskWords, staleDisk, onWhere, placeCard } from './settings-backups-place.mjs';
import { BACKUP_NAME, timeOfName } from '../../../scripts/care/manifest.mjs';

const dayWords = (day) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00Z`)).replace(',', '');

const HEAD = 'Ownbuddy Backups';
const GONE = [`The ${HEAD} folder is gone.`, 'If you moved it, move it back to your home folder. Or press Back up now to start a new one.'];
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
const UNSET = 'Ownbuddy cannot read your settings file, which says where backups go, so no backup was made. Check that settings.json in the ui-state folder is a normal file that can be read, then try again.';
const CODE = {
  ...PLACE,
  settings: UNSET,
  write: 'Ownbuddy cannot save in this folder. Check that you may change it, then try again.',
  'no-place': GONE.join(' '),
  slow: 'It took too long and was stopped. It is not in your list.',
  full: 'The disk filled up, so the backup stopped. The half copy was removed. Your earlier backups are safe.',
  many: 'There are too many files for one backup.',
  unfinished: 'Ownbuddy stopped or the computer went to sleep. It is not in your list.',
  stopped: 'It was stopped. It is not in your list.',
  incomplete: 'Not everything could be copied. The rest is saved.',
};
// The code comes from a file anybody can edit, so only the list's own words count (not "__proto__").
const known = (words, code, other) => (Object.hasOwn(words, code) ? words[code] : other);
// Words for a disk that is in order again are in the past: "not connected" would not be true any more.
const reason = (s, code) => (!s.place.problem && staleDisk(code) ? 'Your outside disk could not be used then. Press Back up now to make one.' : diskWords(s, code) ?? known(CODE, code, 'Try again.'));
// Did not work: told until a backup works. Busy and empty are no try, and stopping one is the person's own doing.
const lost = (last) => !!last && !last.ok && !['busy', 'empty', 'stopped'].includes(last.code);
// What went wrong with the place is old news once the place is good again. 'data' is also said for a folder that cannot be read.
export const stale = (s, code) => !s.place.problem && (code === 'settings' ? !s.weekly.broken : code === 'no-place' ? s.place.exists : code !== 'data' && Object.hasOwn(PLACE, code));

const box = (cls, body) => html`<div class="${cls}" role="status"><div>${body}</div></div>`;
const danger = (body) => box('notice notice-danger', body);
const amber = (body) => box('warning', body);
const info = (body) => box('notice notice-info', body);

const press = (ctx, id, label, cls = 'btn btn-primary') => html`<form method="post" action="/career/do/backup-now" class="gr-inline">${csrfInput(ctx.csrf)}<button type="submit" class="${cls}" id="${id}">${label}</button></form>`;
const again = (ctx, id) => html`<div class="row-actions row-actions-start">${press(ctx, id, 'Try again', 'btn btn-secondary')}</div>`;

// Shortcuts are not followed, so what lies behind them is not in the backup: said wherever a backup is called good.
const outside = (n) => (n ? ` The files behind ${many(n, 'shortcut')} are not in it.` : '');
function which(names, n, title) {
  const more = n > names.length && names.length ? html`<li>${app(`and ${number(n - names.length)} more`)}</li>` : '';
  return names.length ? html`<details class="fold backup-missing"><summary>${title}</summary><ul>${names.map((p) => html`<li>${sens(p)}</li>`)}${more}</ul></details>` : '';
}

const space = (last) => (Number.isFinite(last.need) && Number.isFinite(last.free) ? `It needs ${size(last.need)} and ${size(last.free)} is free. That includes spare room to be safe. Free some space, then try again.` : 'Free some space, then try again.');

function missed(last) {
  const names = last.missing ?? [];
  const n = last.missingCount ?? names.length;
  const folders = Math.min(n, last.missingFolders ?? names.filter((m) => m.d).length);
  const counted = [n > folders && many(n - folders, 'file'), folders && many(folders, 'folder')].filter(Boolean).join(' and ');
  const what = n === 1 && names[0]?.why === 'changed' ? '1 file changed while it was being copied.' : `${counted} could not be copied.`;
  return html`<p><strong>Backup not complete.</strong> ${what} The rest is saved.</p>${which(names.map((m) => m.p), n, 'What was not copied')}`;
}

// Did a backup end after the weekly one that did not work? Then that one is what there is to say.
const newer = (s) => !!s.last && !['busy', 'empty', 'stopped'].includes(s.last.code) && !stale(s, s.last.code) && Date.parse(s.last.at) > Date.parse(s.failed.at);
// The weekly failure itself is said. A last backup that is not complete says it with its list of files instead.
const weekly = (s) => !!s.failed && !newer(s) && !(s.last?.ok && !s.last.complete);

// What needs saying about backups, on the page and on the card: running, a place that cannot be used, a backup that
// did not work or is not complete. '' when all is well.
function trouble(ctx, s, date, id) {
  if (s.phase === 'running') {
    const p = s.progress;
    const count = id === 'card' ? '' : p ? ` ${number(p.files)} of ${many(p.totalFiles, 'file')}.` : ' Looking at your files.';
    return info(html`<p><strong>Backing up.</strong>${count}</p><p>You can leave this page. The backup goes on.</p>`);
  }
  const last = s.last;
  if (weekly(s)) {
    const code = s.place.problem && s.place.problem !== 'disk-looking' ? s.place.problem : s.failed.code;
    const why = stale(s, code) ? '' : code === 'space' && last ? space(last) : reason(s, code);
    return html`${danger(html`<p><strong>Your weekly backup did not work.</strong> ${why}</p>${again(ctx, `${id}-again`)}`)}${s.good ? html`<p class="note">Last good backup: ${date(Date.parse(s.good.at))}.${outside(s.good.links)}</p>` : ''}`;
  }
  const failed = lost(last) && !stale(s, last.code);
  const head = failed ? html`<strong>The last backup did not ${last.code === 'unfinished' ? 'finish' : 'work'}.</strong> ` : '';
  if (s.place.problem === 'disk-looking') return (failed ? danger : info)(html`<p>${head}${diskWords(s, 'disk-looking')}</p>`);
  // A disk that is away is nothing broken until a backup did not work: amber, not red.
  if (s.place.problem) return (s.place.disk && !failed ? amber : danger)(html`<p>${head}${(s.place.problem === 'disk-away' && !failed && diskWords(s, 'disk-idle')) || diskWords(s, s.place.problem) || known(PLACE, s.place.problem, PLACE.relative)}</p>`);
  if (s.place.gone) return danger(html`<p>${head}<strong>${GONE[0]}</strong> ${GONE[1]}</p>`);
  if (s.good?.broken && (!last || last.ok)) return amber(html`<p><strong>Your last backup cannot be used.</strong> It was changed or is broken. Make a new one.</p>${again(ctx, `${id}-again`)}`);
  if (!last || last.code === 'busy' || last.code === 'empty') return '';
  if (last.ok) {
    if (last.complete) return '';
    const late = s.failed && !newer(s) ? html`<p><strong>Your weekly backup did not work.</strong></p>` : '';
    return amber(html`${late}${missed(last)}${again(ctx, `${id}-again`)}`);
  }
  if (stale(s, last.code)) return '';
  if (last.code === 'unfinished') return amber(html`<p><strong>The last backup did not finish.</strong> ${CODE.unfinished}</p>`);
  if (last.code === 'stopped') return amber(html`<p><strong>The last backup was stopped.</strong> It is not in your list.</p>`);
  if (last.code === 'space') return danger(html`<p><strong>Not enough space. No backup was made.</strong></p><p>${space(last)}</p>`);
  return danger(html`<p><strong>The backup did not work.</strong> ${reason(s, last.code)}</p>`);
}

// "Backup done" after a press: since is when it was pressed, and the backup it names must still be there.
function done(ctx, s, date) { // the backup that was just made is in the chosen place
  const since = Number(ctx.query?.get('since'));
  const last = s.last;
  if (!since || s.phase !== 'idle' || !last?.ok || !last.complete || Date.parse(last.at) < since || !s.backups.some((r) => r.name === last.name && r.state !== 'damaged')) return '';
  const links = last.links ? html`<p>${outside(last.links).trim()}</p>` : '';
  const git = last.git ? html`<p>A version history folder (.git) was left out.</p>` : '';
  return box('notice notice-success', html`<p><strong>Backup done.</strong> ${date(Date.parse(last.at))}, ${onWhere(s, !!s.place.disk)}. ${many(last.files, 'file')}, ${size(last.bytes)}.</p>${links}${git}<div class="row-actions row-actions-start">${showButton(ctx, last.name, '', 'show-done', s.place.disk ? 'disk' : undefined)}</div>`);
}

const SAID = {
  busy: (s) => (s.phase === 'running' ? info(html`<p>A backup is already running. This page shows it.</p>`) : ''),
  updating: () => info(html`<p>Ownbuddy is updating. Try again when it is done.</p>`),
  restore: () => info(html`<p>A backup cannot start right now. Try again later.</p>`),
  failed: () => danger(html`<p><strong>The backup did not start.</strong> Try again.</p>`),
  gone: () => info(html`<p>That backup is not there any more.</p>`),
  // After Restore, Delete and Remove: why nothing happened, or that it did.
  'r-task': () => amber(html`<p>Not now. A task is running. Wait until it is done, then try again.</p><p><a href="/tasks">Open Tasks</a></p>`),
  'r-backup': () => amber(html`<p>Not now. A backup is running. Try again when it is done.</p>`),
  'r-update': () => amber(html`<p>Not now. Ownbuddy is updating. Try again after it restarts.</p>`),
  'r-job': () => amber(html`<p>Not now. A job that runs by itself is working. Try again in a few minutes.</p>`),
  'r-signin': () => amber(html`<p>Not now. A sign in is going on. Finish it, then try again.</p>`),
  'r-requests': () => amber(html`<p>Not now. Ownbuddy is still busy with another page. Try again in a moment.</p>`),
  'r-held': () => info(html`<p>Your files are already being put back.</p>`),
  'r-incomplete': () => amber(html`<p>This backup is not complete. Nothing was changed. Press Restore again and tick the box.</p>`),
  'r-unread': () => amber(html`<p>Nothing was changed. The backup could not be read just now. Check that its disk is connected, then try again.</p>`),
  'c-ok': () => box('notice notice-success', html`<p>Checked again: that backup is fine. You can restore it.</p>`),
  'c-damaged': () => danger(html`<p>Checked again: that backup is still damaged.</p>`),
  'c-newer': () => amber(html`<p>That backup was made by a newer Ownbuddy. Update first.</p>`),
  'c-unread': () => amber(html`<p>It could not be read just now. Nothing was noted about it. Try again.</p>`),
  'c-busy': () => amber(html`<p>Not now. A backup or a restore is running.</p>`),
  'c-gone': () => info(html`<p>That backup is not there any more.</p>`),
  late: () => info(html`<p>It was too late to stop: your files are being put back, or that has already ended.</p>`),
  'd-moved': () => amber(html`<p>Nothing was deleted. The folder of that name is no longer the one you were asked about. Look at the list, then press Delete again.</p>`),
  'k-moved': () => amber(html`<p>Nothing was removed. Those files changed since you asked. Press Remove again.</p>`),
  'r-moved': () => amber(html`<p>Nothing was changed. The backup of that name is no longer the one you were asked about. Look at the list, then press Restore again.</p>`),
  'r-gone': () => info(html`<p>That backup is not there any more. Nothing was changed.</p>`),
  'r-damaged': () => danger(html`<p>This backup cannot be restored. Nothing was changed. It is damaged, was changed by hand, or is not an Ownbuddy backup.</p>`),
  'r-newer': () => amber(html`<p>That backup was made by a newer Ownbuddy. Update first, then restore.</p>`),
  'r-disk': () => danger(html`<p>Nothing was changed. The backup place cannot be used.</p>`),
  'r-data': () => danger(html`<p>Nothing was changed. Ownbuddy cannot find or use your data folder.</p>`),
  'r-failed': () => danger(html`<p>The restore did not start. Nothing was changed. Try again.</p>`),
  'd-busy': () => amber(html`<p>Not now. A backup or a restore is running. Nothing was deleted.</p>`),
  'd-gone': () => info(html`<p>That backup is not there any more.</p>`),
  'd-changed': () => amber(html`<p>Your list of backups changed. What deleting it would leave you with has changed. Nothing was deleted. Press Delete again if you still want to.</p>`),
  'd-mounted': () => danger(html`<p>Nothing was deleted. Another disk sits inside that backup folder.</p>`),
  'd-leftover': () => danger(html`<p><strong>Not everything was deleted.</strong> The backup is out of your list, but some of its files are still in a hidden folder in ${HEAD} whose name starts with .ownbuddy-deleting. Ownbuddy tries again when it next starts, and with the next backup it makes there.</p>`),
  'd-failed': () => danger(html`<p>The backup could not be deleted. Try again.</p>`),
  'k-removed': () => box('notice notice-success', html`<p>Your files from before that restore were removed.</p>`),
  'k-busy': () => amber(html`<p>Not now. A backup or a restore is running. Nothing was removed.</p>`),
  'k-gone': () => info(html`<p>Those files are not there any more.</p>`),
  'k-mounted': () => danger(html`<p>Nothing was removed. Another disk sits inside that folder.</p>`),
  'k-failed': () => danger(html`<p>They could not be removed. Try again.</p>`),
  'show-failed-disk': () => danger(html`<p>The folder could not be opened. Check that the disk is connected, then open ${HEAD} on it.</p>`),
  'show-failed-kept': (_s, ctx) => danger(html`<p>The folder could not be opened. Your files from before a restore are in this folder: ${sens(ctx.care.keptPlace)}. It is a hidden folder.</p>`),
  'show-failed': () => danger(html`<p>The folder could not be opened. Open ${HEAD} in your home folder.</p>`),
};

// What a disk can answer to Restore and Delete, in the words of the card "Where backups go".
const ON_DISK = {
  away: 'The disk is not connected. Connect it, then try again.',
  other: 'The disk that is connected is not the one you chose. Connect your own disk, then try again.',
  changed: 'This is not the disk you chose. Press Look for disks and choose your disk again.',
  two: 'Two connected disks carry the same Ownbuddy mark. Unplug the copy, then try again.',
  refused: 'Your computer did not let Ownbuddy use the disk. On a Mac: System Settings, Privacy & Security, Files and Folders.',
  readonly: 'The disk can only be read, so nothing can be deleted on it. Unlock it, or delete with another program.',
  gone: 'The disk was taken out. Connect it, then look at the list again.',
  looking: 'The disk has not answered yet. Wait a moment, then try again.',
};
for (const [code, words] of Object.entries(ON_DISK)) {
  SAID[`r-disk-${code}`] = () => amber(html`<p>Nothing was changed. ${words}</p>`);
  SAID[`d-disk-${code}`] = () => amber(html`<p>Nothing was deleted. ${words}</p>`);
  SAID[`c-disk-${code}`] = () => amber(html`<p>It was not checked. ${words}</p>`);
  SAID[`s-disk-${code}`] = () => amber(html`<p>The folder was not opened. ${words}</p>`);
}
export const SAID_CODES = Object.freeze(Object.keys(SAID));

// Only when the named backup is really gone from the list.
function deleted(ctx, s, date) {
  const name = ctx.query?.get('deleted') ?? '';
  const side = ctx.query?.get('where') ?? ''; // the other place may hold a backup of the same name
  if (!BACKUP_NAME.test(name) || s.backups.some((r) => r.name === name && (!side || (r.where ?? 'computer') === side))) return '';
  return box('notice notice-success', html`<p>The backup of ${date(timeOfName(name))} was deleted.</p>`);
}

// What "Check again" found, or that it is still reading.
function checked(ctx, date) {
  const name = ctx.query?.get('checked') ?? '';
  const side = ['disk', 'computer'].includes(ctx.query?.get('where')) ? ctx.query.get('where') : '';
  const state = BACKUP_NAME.test(name) ? ctx.care.checkState(name, side) : '';
  if (!state) return '';
  const of = `the backup of ${date(timeOfName(name))}`;
  if (state === 'running') return info(html`<p>Checking ${of}. A large one can take some minutes. You can keep using Ownbuddy.</p><p><a href="${`/settings/backups?checked=${encodeURIComponent(name)}${side ? `&where=${side}` : ''}#now`}">See if it is done</a></p>`);
  return SAID[`c-${state}`]?.() ?? '';
}

// The last restore, told for a day (the Restore page keeps it after that).
const DAY = 24 * 60 * 60 * 1000;
function restored(ctx, s) {
  const { running, last } = ctx.care.restoreState({ tell: true });
  if (running || !last || !(last.fresh || Date.now() - Date.parse(last.at) < DAY)) return '';
  if (!last.ok && (!last.fresh || Date.parse(s.good?.at) > Date.parse(last.at))) return ''; // seen once, or a backup worked since
  // The safety copy is on this computer; a backup of the same name on a disk is another one.
  const safety = (name, id) => s.backups.find((r) => r.name === name && r.where !== 'disk' && r.summary?.kind === 'safety' && (!id || r.summary.id === id));
  const copy = last.ok && !last.undo && s.phase === 'idle' ? safety(last.safetyName, last.safetyId) : undefined;
  const w = restoreWords(last, { undo: copy ? 'button' : '' });
  const undo = copy ? html`<div class="row-actions row-actions-start">${askButton(ctx, 'backup-restore', copy.name, 'Undo restore', 'Undo the restore', 'undo-restore', 'btn btn-secondary', copy.where)}</div>` : '';
  return w.good ? box('notice notice-success', html`<p>${w.text}</p>${restoreList(w.list)}${undo}`) : amber(html`<p>${w.text}</p>`);
}

const lastLine = (s, date) => {
  if (s.never) return html`<p><strong>You have no backup yet.</strong></p>`;
  const g = s.good;
  if (!g) return '';
  const lost = g.here && s.phase === 'idle' && !s.place.problem && !s.place.gone && !s.backups.some((r) => r.name === g.name) ? ' It is not in the folder any more.' : '';
  const names = g.links ? s.backups.find((r) => r.name === g.name)?.summary?.linked ?? [] : [];
  return html`<p>Last backup: ${date(Date.parse(g.at))}. ${many(g.files, 'file')}, ${size(g.bytes)}, ${onWhere(s, g.onDisk)}.${lost}${outside(g.links)}</p>${which(names, g.links, 'Which shortcuts')}`;
};

function nowCard(ctx, s, date) {
  const said = ctx.query?.get('said') ?? '';
  const word = Object.hasOwn(SAID, said) ? SAID[said](s, ctx) : '';
  const notes = s.notesBroken ? amber(html`<p>Ownbuddy cannot read its own notes about your backups. Your backups are not changed. Press Back up now to write the notes again.</p>`) : '';
  const button = s.phase === 'running' || s.nothing ? '' : html`<div class="row-actions row-actions-start">${press(ctx, 'backup-now', 'Back up now')}</div>`;
  const elsewhere = ctx.care.platform === 'darwin' ? 'For that, use Time Machine on a Mac, or copy the backup folder to an outside disk.' : 'For that, copy the backup folder to an outside disk.';
  const risk = s.place.disk ? 'A copy on an outside disk helps if the computer is lost or broken, as long as the disk is kept apart from it.' : `A copy on this computer helps after a mistake. It does not help if the computer is lost or broken. ${elsewhere}`;
  return html`<section class="card" id="now"><h2>Back up now</h2>${restored(ctx, s)}${deleted(ctx, s, date)}${checked(ctx, date)}${word}${done(ctx, s, date)}${trouble(ctx, s, date, 'page')}${notes}${s.nothing ? html`<p>There is nothing to back up yet. Add something first, then come back.</p>` : s.phase === 'idle' && s.good && weekly(s) ? '' : lastLine(s, date)}${button}<p class="note">${risk}</p><p class="note">Anyone who can open the folder can read your files. Known password and key files are left out. Passwords you wrote in your own notes are copied. Program parts are not in a backup.</p></section>`;
}

function weeklyCard(ctx, s) {
  const w = s.weekly;
  const q = ctx.query?.get('weekly');
  const said = q === 'saved' && !w.broken ? box('notice notice-success', html`<p>Saved. Weekly backup is ${w.on ? 'on' : 'off'}.</p>`) : '';
  const broken = w.broken ? amber(html`<p>Ownbuddy cannot read your settings file, so the weekly backup does not run and cannot be changed. You can still press Back up now.</p>`) : '';
  const form = w.broken ? '' : html`<form method="post" action="/career/do/backup-weekly" class="morning-form">${csrfInput(ctx.csrf)}<label><input type="checkbox" id="weekly-on" name="on" value="1"${w.on ? raw(' checked') : ''}> Back up my files every week</label><button type="submit" class="btn btn-secondary" id="weekly-save">Save</button></form>`;
  const next = w.broken ? '' : html`<p class="note">${w.on && w.next ? `Next backup: ${dayWords(w.next)}, or when you next open Ownbuddy after that.` : 'Weekly backup is off. It runs only while Ownbuddy is open.'}</p>`;
  return html`<section class="card" id="weekly"><h2>Weekly backup</h2>${said}${broken}${form}${next}</section>`;
}

const dates = (ctx) => clock(ctx.jobs ?? {}).date;

// With the chosen disk not there its backups are not listed: said, so they are not thought lost.
const awayLine = (s) => (s.place.disk && !s.place.disk.connected && s.place.problem !== 'disk-looking'
  ? html`<p class="note">The backups on your outside disk are not in this list just now. They show again when the disk is connected.</p>` : '');

export async function render(ctx) {
  const header = pageHeader({ title: 'Backups', sub: 'A copy of your own files, kept apart from them.', back: ['/settings', 'Back to Settings'] });
  const page = (body) => ({ title: 'Backups', lights: '/settings', body: html`${header}${body}` });
  const asked = Promise.resolve(ctx.care.places?.({ look: ctx.query?.get('look') === '1' })).catch(() => null); // beside state(): one wait, not two
  let s;
  try { s = await ctx.care.state(); } catch { return page(html`<p class="note">Backups could not be read right now. Reload the page to try again.</p>`); }
  const date = dates(ctx);
  const running = s.phase === 'running';
  const where = await asked;
  const refresh = s.phase === 'running' || s.unsettled ? raw('<meta http-equiv="refresh" content="3">') : '';
  return page(html`${refresh}${nowCard(ctx, s, date)}${weeklyCard(ctx, s)}${placeCard(ctx, s, where)}${awayLine(s)}${s.place.problem && !(s.place.disk && s.backups.length) ? '' : yourBackups(ctx, s, date)}${yourKept(ctx, ctx.care.kept(), date, running)}`);
}

// The one line on Home after a backup that did not work (empty otherwise). It goes when a backup works. One made by
// hand that failed on the folder itself is left to the Backups page, which knows whether the folder is in order again.
export function homeBackupLine(ctx) {
  const f = ctx.care?.failed?.();
  if (!f || (f.byHand && (f.code === 'settings' || f.code === 'no-place' || (f.code !== 'data' && Object.hasOwn(PLACE, f.code))))) return '';
  return html`<p class="warning update-line" role="status">Your ${f.byHand ? 'last' : 'weekly'} backup did not work. <a href="/settings/backups">See why</a></p>`;
}

// The card in Settings. state: of care.state(), or null when it could not be read.
export function backupsCard(ctx, state) {
  const open = html`<p><a class="btn btn-secondary" href="/settings/backups">Open Backups</a></p>`;
  if (!state) return html`<section class="card" id="backups"><h2>Backups</h2>${open}</section>`;
  const date = dates(ctx);
  const g = state.good;
  const said = state.phase !== 'running' && weekly(state); // the trouble above already names the last good one
  const last = g && !said ? html`<p>Last backup: ${date(Date.parse(g.at))}. ${g.broken ? badge('Damaged', 'warn') : g.complete ? badge('Complete', 'good') : badge('Not complete', 'warn')}${outside(g.links)}</p>` : state.never ? html`<p>You have no backup yet.</p>` : '';
  const next = state.weekly.broken ? 'Your settings file cannot be read, so the weekly backup does not run.' : state.weekly.on && state.weekly.next ? `Next weekly backup: ${dayWords(state.weekly.next)}.` : 'Weekly backup is off.';
  const button = state.phase === 'running' || state.nothing || (state.failed && weekly(state)) || (state.last?.ok && !state.last.complete) ? '' : html`<div class="row-actions row-actions-start">${press(ctx, 'card-now', 'Back up now')}</div>`;
  return html`<section class="card" id="backups"><h2>Backups</h2>${trouble(ctx, state, date, 'card')}${last}<p class="note">${next}</p>${button}${open}</section>`;
}
