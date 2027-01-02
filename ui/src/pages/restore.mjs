// The plain view of a restore: while it runs, and how it ended. It works without JavaScript (a link to look again);
// static/restore-wait.js looks by itself. The words for each code are fixed: nothing from a file is shown but a date.
import { html, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';

const WHY = {
  unfinished: 'Ownbuddy stopped before your files were changed.',
  changed: 'Your files changed while the restore was being prepared, so nothing was put back. Try again.',
  failed: 'Something went wrong while your files were being put back.',
  restart: 'Ownbuddy could not restart itself. Try again.',
  stopped: 'It was stopped.',
  damaged: 'This backup is damaged, so it was not used.',
  newer: 'This backup was made by a newer Ownbuddy. Update first.',
  incomplete: 'This backup is not complete.',
  space: 'There is not enough free space. Free some, then try again.',
  full: 'The disk filled up. Free some space, then try again.',
  safety: 'Ownbuddy could not first make a full safety copy of your files, so it changed nothing.',
  linked: 'A shortcut sits where the backup has files. Move the shortcut, then try again.',
  clash: 'A file and a folder have the same name, so it could not be put back.',
  mounted: 'Another disk sits inside your data folder. Take it out, then try again.',
  data: 'Ownbuddy cannot find or use your data folder.',
  gone: 'That backup is no longer there.',
  disk: 'The backup place cannot be used.',
  'disk-away': 'The disk with your backup is not connected. Connect it, then try again.',
  'disk-gone': 'The disk was taken out while the backup was being read. Connect it, then try again.',
  'disk-refused': 'Your computer did not let Ownbuddy use the disk. On a Mac, allow it under System Settings, Privacy & Security, Files and Folders.',
  unread: 'The backup could not be read just now. Check that its disk is connected, then try again.',
  nothing: 'Nothing in this backup could be put back. Its files are programs or instructions for AI tools, which stay in the backup folder.',
};
export const restoreWhy = (code) => (Object.hasOwn(WHY, code) ? WHY[code] : 'Try again.');

const when = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const madeAt = (name) => /^(\d{4}-\d{2}-\d{2}) (\d{2})\.(\d{2})\.(\d{2})/.exec(name ?? '');
const MB = (n) => `${Math.max(1, Math.round(n / 1e6)).toLocaleString('en-GB')} MB`;

// Why no safety copy could be made. why: a code of backup().
function safetyWhy({ why, need, free }) {
  if (Number.isFinite(need) && Number.isFinite(free)) return `it needs ${MB(need)} and ${MB(free)} is free. That includes spare room to be safe`;
  if (why === 'space' || why === 'full') return 'there is not enough free space';
  return why === 'incomplete' ? 'not every file could be copied' : 'it could not be written';
}

const count = (n, word = 'file') => `${n} ${n === 1 ? word : `${word}s`}`;

// What a good restore did not do, one short line each, with up to 10 names.
function lines(last) {
  const named = last.named ?? {};
  const were = (n) => (n === 1 ? 'was' : 'were');
  return [
    last.missing && { text: `${last.missing} ${last.missing === 1 ? 'file or folder' : 'files or folders'} ${were(last.missing)} not in that backup. What you have of ${last.missing === 1 ? 'it' : 'them'} today stayed.`, names: named.missing, n: last.missing },
    last.paused && { text: 'Your saved job searches are paused. Resume the ones you want.' },
    last.addons && { text: `${count(last.addons)} that can run programs or steer the AI ${were(last.addons)} not put back.`, names: named.addons, n: last.addons },
    last.lists === 'program' && { text: 'Your list of job sites was not put back, because it starts a program.' },
    last.lists === 'unread' && { text: 'Your list of job sites was not put back, because it could not be checked.' },
    last.leftOut && { text: `${count(last.leftOut)} ${were(last.leftOut)} too large or could not be read, so not put back.`, names: named.leftOut, n: last.leftOut },
  ].filter(Boolean);
}

// How the last restore ended: { good, title, text, list }. undo: '' or how to go back: 'button' (under the text) or
// 'page' (on the Backups page).
export function restoreWords(last, { undo = '' } = {}) {
  if (!last.ok) {
    const text = last.code === 'unfinished' ? 'The restore was stopped half way, so Ownbuddy went back. Your files are as they were before you pressed Restore.'
      : last.code === 'safety' ? `Nothing was changed. The safety copy could not be made: ${safetyWhy(last)}.`
        : last.code === 'damaged' ? 'This backup cannot be restored. Nothing was changed. It is damaged, was changed by hand, or is not an Ownbuddy backup.'
          : `Nothing was changed. ${restoreWhy(last.code)}`;
    return { good: false, title: 'Your files were not changed', text, list: [] };
  }
  const made = madeAt(last.name);
  const day = made ? when(`${made[1]}T${made[2]}:${made[3]}:${made[4]}`) : '';
  const back = last.missing ? `Your files${day ? ` from ${day}` : ''} are back, but that backup was not complete.` : `Your files are back${day ? ` as they were on ${day}` : ''}.`;
  const main = last.undo ? 'Undone. Your files are as they were just before you restored.'
    : last.late ? `The restore was stopped half way. Ownbuddy has now finished it. ${back}` : back;
  const go = !last.undo && undo ? ` Changed your mind? Press Undo restore${undo === 'page' ? ' on the Backups page' : ''}.` : '';
  return { good: true, title: 'Your files are back', text: `${main}${go}`, list: lines(last) };
}

// The lines under the result. Names are private details: hidden when the person hides them.
export function restoreList(list) {
  if (!list.length) return '';
  const names = (l) => (l.names?.length ? html` ${sens(l.names.join(', '))}${l.n > l.names.length ? ` and ${l.n - l.names.length} more` : ''}` : '');
  return html`<ul>${list.map((l) => html`<li>${l.text}${names(l)}</li>`)}</ul>`;
}

// { running, stoppable, last: care.json lastRestore | null }
export function restorePage({ running, stoppable, last }, csrf) {
  const title = 'Put files back';
  if (running) {
    return { title, body: html`<h1>Your files are being put back</h1>
<div data-restore-wait><p role="status">If there are files here today, Ownbuddy first makes a safety copy of them. Then it puts the backup's files back and restarts by itself. Please do not close it.</p>
${stoppable ? html`<form method="post" action="/career/do/restore-stop">${csrfInput(csrf)}<p>You can still stop: nothing of your files has been changed. They stay as they are.</p><button type="submit" class="btn btn-secondary">Stop</button></form>` : ''}
<p><a class="btn btn-secondary" href="/restore">Show the result</a></p>
<p class="note">If nothing happens for a few minutes, start Ownbuddy the way you always do, then open this page again.</p></div>
<script src="/static/restore-wait.js" defer></script>` };
  }
  if (!last) return { title, body: html`<h1>Put files back</h1><p class="empty">Nothing has been put back yet.</p><p><a href="/settings/backups">Back to Backups</a></p>` };
  const w = restoreWords(last, { undo: last.safetyName ? 'page' : '' });
  const box = w.good ? html`<div class="notice notice-success" role="status"><div>${w.text}${restoreList(w.list)}</div></div>` : html`<div class="warning" role="alert"><div>${w.text}</div></div>`;
  return { title, body: html`<h1>${w.title}</h1>${box}<p class="note">${when(last.at)}</p><p><a href="/settings/backups">Back to Backups</a></p>` };
}
