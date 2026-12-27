// The plain view of a restore: while it runs, and how it ended. It works without JavaScript (a link to look again);
// static/restore-wait.js looks by itself. The words for each code are fixed: nothing from a file is shown but a date.
import { html } from '../html.mjs';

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
};
export const restoreWhy = (code) => (Object.hasOwn(WHY, code) ? WHY[code] : 'Try again.');

const when = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const madeAt = (name) => /^(\d{4}-\d{2}-\d{2}) (\d{2})\.(\d{2})\.(\d{2})/.exec(name ?? '');

// { running, last: care.json lastRestore | null }
export function restorePage({ running, last }) {
  const title = 'Put files back';
  if (running) {
    return { title, body: html`<h1>Your files are being put back</h1>
<div data-restore-wait><p role="status">Keep Ownbuddy open. It restarts by itself.</p>
<p><a class="btn btn-secondary" href="/restore">Show the result</a></p>
<p class="note">If nothing happens for a few minutes, double-click Start Ownbuddy, then open this page again.</p></div>
<script src="/static/restore-wait.js" defer></script>` };
  }
  if (!last) return { title, body: html`<h1>Put files back</h1><p class="empty">Nothing has been put back yet.</p><p><a href="/settings/backups">Back to Backups</a></p>` };
  const made = madeAt(last.name);
  const body = last.ok
    ? html`<h1>Your files are back</h1>
<div class="notice notice-success" role="status"><div>${made ? html`As they were on ${when(`${made[1]}T${made[2]}:${made[3]}:${made[4]}`)}.` : ''} ${last.late ? 'It had stopped half way, and is now finished.' : ''}
Your files from before are kept. Saved searches are paused: resume the ones you want.
${last.addons ? ' Your own add-ons were not put back. They are in the backup folder.' : ''}</div></div>`
    : html`<h1>Your files were not changed</h1><div class="warning" role="status"><div>${restoreWhy(last.code)}</div></div>`;
  return { title, body: html`${body}<p class="note">${when(last.at)}</p><p><a href="/settings/backups">Back to Backups</a></p>` };
}
