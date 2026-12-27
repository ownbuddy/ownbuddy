// The card "Where backups go" on the Backups page, and the words about an outside disk. A disk's name is personal:
// it is always inside sens(), and no form field, address or log holds it.
import { html, raw, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { size } from './settings-backups-list.mjs';

const PRESS = 'Connect it, then press Back up now. Nothing was saved anywhere else.';
const HERE_TOO = 'You can also choose This computer under Where backups go.';
const WORDS = {
  'disk-looking': (name) => html`Ownbuddy is still looking for ${name}. It has not answered yet. Reload the page in a moment.`,
  'disk-away': (name) => html`${name} is not connected. ${PRESS} ${HERE_TOO}`,
  'disk-idle': (name) => html`${name} is not connected. Connect it before your next backup. ${HERE_TOO}`,
  'disk-other': (name) => html`A disk called ${name} is connected, but it is not the one you chose. Connect your own disk. If this is your disk, press Look for disks and choose it again.`,
  'disk-changed': () => 'The disk that carries your Ownbuddy mark is not the disk you chose. It may be a copy of it. Check that it is your own disk, then press Look for disks and choose it again.',
  'disk-two': () => 'Two connected disks carry the same Ownbuddy mark, so one is a copy of the other. Unplug the copy, then try again.',
  'disk-refused': () => 'Your computer did not let Ownbuddy use this disk. On a Mac: System Settings, Privacy & Security, Files and Folders. Allow it, then try again.',
  'disk-readonly': () => 'This disk can only be read. Choose another place under Where backups go. If the disk has a lock switch, you can also unlock it and connect it again.',
  'disk-gone': () => 'The disk was taken out, so the backup did not finish. Earlier backups on it are safe. Connect it again, then press Back up now.',
};
const theDisk = (s) => (s.place.disk?.name ? sens(s.place.disk.name) : 'The disk');
// The words for a disk code, or null. 'full' and 'disk' say more when a disk is chosen or named.
export function diskWords(s, code) {
  if (Object.hasOwn(WORDS, code)) return WORDS[code](theDisk(s));
  if (code === 'full' && s.place.disk) return html`The disk filled up, so the backup stopped. The half copy was removed. Your earlier backups are safe. Free some space on the disk, or choose another place under Where backups go.`;
  if (code === 'disk') return 'Your settings name a backup place that this version cannot use, so nothing is backed up. Choose a place under Where backups go.';
  return null;
}
// News that is old once the disk is good again. A disk taken out on the way stays news.
export const staleDisk = (code) => Object.hasOwn(WORDS, code) && code !== 'disk-gone';

// Where the last good backup is, for "Last backup: ..., on X."
export const onWhere = (s, onDisk) => (!onDisk ? 'on this computer'
  : s.good?.here && s.place.disk?.name ? html`on ${sens(s.place.disk.name)}` : 'on an outside disk');

// What the card says after Save: only when the state just read says the same.
const SAID = {
  computer: (s, was) => (s.place.disk || s.place.problem === 'disk' ? null : [true,
    html`Saved. Backups go to this computer.${was === 'disk' ? ' The backups on the outside disk stay on it. To see them again, choose that disk.' : ''}`]),
  disk: (s, was) => (s.place.disk?.connected ? [true,
    html`Saved. Backups go to ${sens(s.place.disk.name)}. Backups already on this computer stay and are in your list.${was === 'disk' ? ' The backups on the disk you used before stay on it.' : ''}`] : null),
};
const FAILED = {
  'disk-away': 'That disk is not connected any more. Nothing was changed.', 'disk-refused': WORDS['disk-refused'](), 'disk-readonly': 'This disk can only be read. Nothing was changed. Choose another place.',
  link: 'Ownbuddy Backups on that disk is not a normal folder. Rename what is there, then try again.', file: 'Ownbuddy Backups on that disk is not a normal folder. Rename what is there, then try again.',
  full: 'That disk is full. Free some space on it, then try again.', write: 'Ownbuddy cannot save on that disk. Nothing was changed. Check that you may change it, then try again.',
  'disk-looking': 'The disk has not answered yet. Nothing was changed. Wait a moment, then try again.',
  settings: 'Ownbuddy cannot read your settings file, so the place was not changed.', busy: 'Not now. A backup or a restore is running. Try again when it is done.',
};
function said(ctx, s) {
  const code = ctx.query?.get('place') ?? '';
  if (Object.hasOwn(FAILED, code)) return html`<div class="warning" role="status"><div><p>${FAILED[code]}</p></div></div>`;
  const good = Object.hasOwn(SAID, code) ? SAID[code](s, ctx.query.get('was')) : null;
  return good ? html`<div class="notice notice-success" role="status"><div><p>${good[1]}</p></div></div>` : '';
}

const OPEN = ' Anyone who has the disk can open the files. They are not locked with a password.';
function pick(value, title, note, { checked = false, off = false } = {}) {
  return html`<label class="pick"><input type="radio" name="place" value="${value}"${checked ? raw(' checked') : ''}${off ? raw(' disabled') : ''}> <strong>${title}</strong><span class="note">${note}</span></label>`;
}
function diskRow(d, twin) { // twin: the chosen disk is away and this one has its name
  const room = `Outside disk, ${size(d.size)}${d.free === null ? '' : `, ${size(d.free)} free`}.`;
  const why = d.refused ? ` ${WORDS['disk-refused']()}` : !d.writable ? ' This disk can only be read, so it cannot be chosen.' : '';
  return pick(d.key, twin ? html`${sens(d.label)} (another disk)` : sens(d.label), `${room}${d.locked ? '' : OPEN}${why}${twin ? ' It has the same name as your chosen disk, but it is not that disk.' : ''}`, { checked: d.chosen, off: d.refused || (!d.writable && !d.chosen) });
}

// where: of care.places(), or null (then there is no card).
export function placeCard(ctx, s, where) {
  if (!where || where.fixed) return '';
  const { chosen, disks, free, looked } = where;
  const away = chosen && !disks.some((d) => d.chosen);
  const computer = pick('computer', 'This computer', `In Ownbuddy Backups, in your home folder.${free === null ? '' : ` ${size(free)} free.`}`, { checked: !chosen });
  const gone = away ? pick('keep', sens(chosen.name || 'Your disk'), where.searching ? 'Your chosen disk. Ownbuddy is still looking for it.' : 'Your chosen disk. It cannot be used right now.', { checked: true }) : '';
  const none = !looked ? '' : where.waiting ? html`<p class="note">Still looking at a disk that has not answered. Press Look for disks again in a moment.</p>`
    : disks.length ? '' : html`<p class="note">No outside disk is connected. Connect one, then press Look for disks again.</p>`;
  const offered = looked || chosen;
  const save = offered ? html`<button type="submit" class="btn btn-secondary" id="place-save">Save</button>` : '';
  const search = html`<a class="${offered ? 'btn btn-quiet' : 'btn btn-secondary'}" href="/settings/backups?look=1#where">${looked ? 'Look for disks again' : 'Look for disks'}</a>`;
  const note = offered ? html`<p class="note">Choosing a disk makes a folder named Ownbuddy Backups on it, with a small file so Ownbuddy knows the disk again.</p>`
    : html`<p class="note">To back up to an outside disk, connect it and press Look for disks. No disk is read before that. Your computer may then ask whether Ownbuddy may use it.</p>`;
  return html`<section class="card" id="where"><h2>Where backups go</h2>${said(ctx, s)}<form method="post" action="/career/do/backup-place">${csrfInput(ctx.csrf)}${computer}${disks.map((d) => diskRow(d, away && !!chosen.name && d.name === chosen.name))}${gone}${none}${note}<div class="row-actions row-actions-start">${save}${search}</div></form><p class="note">Changing this moves and deletes nothing. Backups already made stay where they are.</p></section>`;
}
