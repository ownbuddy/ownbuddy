// "Your backups" on the Backups page, and the words for counts, sizes and dates it shares with the rest of that page.
// Everything in a row comes from a folder outside Ownbuddy: it is escaped, and names are hidden with sens().
import { html, sens } from '../html.mjs';
import { timeOfName } from '../../../scripts/care/manifest.mjs';
import { emptyState } from '../components.mjs';
import { csrfInput } from '../http.mjs';

const SHOWN = 3;
export const number = (n) => Number(n).toLocaleString('en-GB');
export const many = (n, one, more = `${one}s`) => `${number(n)} ${n === 1 ? one : more}`;
export function size(bytes) {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let v = Number(bytes) || 0;
  let i = 0;
  for (; v >= 1000 && i < units.length - 1; i++) v /= 1000;
  return `${number(i && v < 10 ? Math.round(v * 10) / 10 : Math.round(v))} ${units[i]}`;
}
export const showWord = (platform) => (platform === 'darwin' ? 'Show in Finder' : platform === 'linux' ? 'Show folder' : '');

// Which place the row is in, when there are two: a name can be in both.
const sideField = (side) => (side ? html`<input type="hidden" name="where" value="${side}">` : '');

export function showButton(ctx, name, about, id, side) {
  const word = showWord(ctx.care.platform);
  return word ? html`<form method="post" action="/career/do/backup-show" class="gr-inline">${csrfInput(ctx.csrf)}<input type="hidden" name="name" value="${name}">${sideField(side)}<button type="submit" class="btn btn-quiet" id="${id}"${about ? html` aria-label="${word}, backup of ${about}"` : ''}>${word}</button></form>` : '';
}

// A press that leads to a confirm page.
export const askButton = (ctx, action, name, label, about, id, cls = 'btn btn-quiet', side = undefined) => html`<form method="post" action="/career/do/${action}" class="gr-inline">${csrfInput(ctx.csrf)}<input type="hidden" name="name" value="${name}">${sideField(side)}<button type="submit" class="${cls}" id="${id}" aria-label="${about}">${label}</button></form>`;

const tag = (kind, text) => html`<span class="tag tag-${kind}">${text}</span>`;
function stateTag(r) {
  if (r.state === 'damaged') return tag('danger', 'Damaged');
  if (r.state === 'newer') return tag('neutral', 'Newer Ownbuddy');
  if (r.state === 'unread') return tag('warning', 'Could not be read');
  if (r.summary?.kind === 'safety') return tag('neutral', 'Safety copy');
  return r.state === 'partial' ? tag('warning', 'Not complete') : tag('success', 'Complete');
}

// Which files a backup that is not complete lacks.
function missing(s) {
  const names = s?.missing?.map((m) => m.p) ?? [];
  const more = s?.missingCount > names.length ? html`<li>and ${s.missingCount - names.length} more</li>` : '';
  return names.length ? html`<details class="fold backup-missing"><summary>Which files are not in it</summary><ul>${names.map((p) => html`<li>${sens(p)}</li>`)}${more}</ul></details>` : '';
}

function row(ctx, r, i, date, otherCopies, running, shut) {
  const s = r.summary;
  const when = date(s ? Date.parse(s.made) : timeOfName(r.name));
  const version = s && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(s.version) ? ` Version ${s.version}.` : '';
  const by = { hand: 'Made by you.', weekly: 'Weekly.', safety: 'Safety copy.' }[s?.kind] ?? '';
  const facts = s && (r.state === 'ok' || r.state === 'partial') ? `${many(s.files, 'file')}, ${size(s.bytes)}. ${by}${version}` : '';
  const where = r.where === 'disk' ? html`<p class="note">On the outside disk.</p>` : r.where === 'computer' ? html`<p class="note">On this computer.</p>` : '';
  const links = facts && s.links ? html`<p class="note">The files behind ${many(s.links, 'shortcut')} are not in it.</p>` : '';
  return html`<li class="mod-row mod-row-wrap"><div class="mod-text"><strong>${when}</strong> ${stateTag(r)}${facts ? html`<p class="note">${facts}</p>` : ''}${where}${links}${r.state === 'partial' ? missing(s) : ''}${r.state === 'damaged' ? html`<p class="note">It was changed or is broken, so do not rely on it. Checking it again can take a while.</p>` : ''}${r.state === 'unread' ? html`<p class="note">Ownbuddy could not read it just now. Reload the page in a moment.</p>` : ''}${r.state === 'newer' ? html`<p class="note">Made by a newer Ownbuddy. <a href="/settings#updates">Go to Updates</a></p>` : ''}${otherCopies && !r.mine ? html`<p class="note">Made by another copy of Ownbuddy or on another computer.</p>` : ''}<div class="row-actions row-actions-start">${!running && (r.state === 'ok' || r.state === 'partial') ? askButton(ctx, 'backup-restore', r.name, 'Restore', `Restore the backup of ${when}`, `restore-${i}`, 'btn btn-secondary', r.where) : ''}${ctx.care.checkState(r.name, r.where) === 'running' ? html`<span class="note">Checking it now.</span>` : !running && r.state === 'damaged' ? askButton(ctx, 'backup-recheck', r.name, 'Check again', `Check the backup of ${when} again`, `recheck-${i}`, 'btn btn-secondary', r.where) : ''}${showButton(ctx, r.name, when, `show-${i}`, r.where)}${running || (shut && r.where === 'disk') ? '' : askButton(ctx, 'backup-delete', r.name, 'Delete', `Delete the backup of ${when}`, `delete-${i}`, undefined, r.where)}</div></div></li>`;
}

export function yourBackups(ctx, state, date) {
  const rows = state.backups;
  const other = state.other ? html`<p class="note">${many(state.other, 'folder')} in Ownbuddy Backups ${state.other === 1 ? 'is not an Ownbuddy backup, so it is' : 'are not Ownbuddy backups, so they are'} not shown.</p>` : '';
  // An empty list is "none yet" only when there never was one: the folder may have been moved or emptied.
  if (!rows.length) return html`${state.never ? emptyState({ title: 'No backups yet', text: 'Your first one will show here.' }) : ''}${other}`;
  const total = rows.reduce((sum, r) => sum + (r.summary?.bytes ?? 0), 0);
  const list = (part, from) => html`<ul class="mod-list backup-list">${part.map((r, i) => row(ctx, r, from + i, date, state.otherCopies, state.phase === 'running', state.place.problem === 'disk-readonly'))}</ul>`;
  const older = rows.length - SHOWN;
  return html`<h2 id="list">Your backups</h2><p class="note">${many(rows.length, 'backup')}, ${size(total)} together. Ownbuddy never deletes one by itself.</p>${list(rows.slice(0, SHOWN), 0)}${older > 0 ? html`<details class="fold"><summary>${many(older, 'older backup')}</summary>${list(rows.slice(SHOWN), SHOWN)}</details>` : ''}${other}${showWord(ctx.care.platform) ? html`<p class="note">Need just one file? Press ${showWord(ctx.care.platform)} and copy it out yourself.</p>` : ''}`;
}

// The title of a kept folder: to the second, and numbered when two were made in the same one.
export function keptTitle(rows, row, date) {
  const second = (r) => r.at.slice(0, 19);
  const same = rows.filter((r) => second(r) === second(row)).map((r) => r.name).sort();
  return `${date(Date.parse(row.at))}:${String(new Date(row.at).getSeconds()).padStart(2, '0')}${same.length > 1 ? ` (${same.indexOf(row.name) + 1} of ${same.length})` : ''}`;
}

// Today's files of earlier restores ({DATA}/.restore-kept). Nothing removes them but the person.
export function yourKept(ctx, rows, date, running) {
  if (!rows.length) return '';
  const word = showWord(ctx.care.platform);
  const show = (r, i, title) => (word ? html`<form method="post" action="/career/do/kept-show" class="gr-inline">${csrfInput(ctx.csrf)}<input type="hidden" name="name" value="${r.name}"><button type="submit" class="btn btn-quiet" id="kept-show-${i}" aria-label="${word}: the files from before the restore of ${title}">${word}</button></form>` : '');
  const item = (r, i) => {
    const title = keptTitle(rows, r, date);
    return html`<li class="mod-row mod-row-wrap"><div class="mod-text"><strong>${title}</strong><p class="note">${many(r.files, 'file')}, ${size(r.bytes)}.</p><div class="row-actions row-actions-start">${show(r, i, title)}${running ? '' : askButton(ctx, 'kept-remove', r.name, 'Remove', `Remove the files from before the restore of ${title}`, `kept-${i}`)}</div></div></li>`;
  };
  return html`<h2 id="kept">Your files from before the restore</h2><p class="note">What was here just before a restore. They stay on this computer until you remove them.</p><ul class="mod-list">${rows.map(item)}</ul>`;
}
