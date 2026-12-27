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
const MB = (n) => `${Math.max(1, Math.round(n / 1e6)).toLocaleString('en-GB')} MB`;

// Why no safety copy could be made. why: a code of backup().
function safetyWhy({ why, need, free }) {
  if (Number.isFinite(need) && Number.isFinite(free)) return `it needs ${MB(need)} and ${MB(free)} is free`;
  if (why === 'space' || why === 'full') return 'there is not enough free space';
  return why === 'incomplete' ? 'not every file could be copied' : 'it could not be written';
}

// How the last restore ended: { good, title, text }. undone: what was put back is a safety copy.
export function restoreWords(last, { undone = false } = {}) {
  if (!last.ok) {
    const text = last.code === 'unfinished' ? 'The restore was stopped half way, so Ownbuddy went back. Your files are as they were before you pressed Restore.'
      : last.code === 'safety' ? `Nothing was changed. The safety copy could not be made: ${safetyWhy(last)}.`
        : last.code === 'damaged' ? 'This backup cannot be restored. Nothing was changed. It is damaged, was changed by hand, or is not an Ownbuddy backup.'
          : `Nothing was changed. ${restoreWhy(last.code)}`;
    return { good: false, title: 'Your files were not changed', text };
  }
  const made = madeAt(last.name);
  const day = made ? when(`${made[1]}T${made[2]}:${made[3]}:${made[4]}`) : '';
  const main = undone ? 'Undone. Your files are as they were just before you restored.'
    : last.late ? `The restore was stopped half way. Ownbuddy has now finished it.${day ? ` Your files are as they were on ${day}.` : ''}`
      : `Your files are back${day ? ` as they were on ${day}` : ''}.`;
  const addons = last.addons ? ` Your own add-ons, scripts and AI instructions were not put back (${last.addons} ${last.addons === 1 ? 'file' : 'files'}). They are in the backup folder.` : '';
  return { good: true, title: 'Your files are back', text: `${main} Your files from before are kept. Saved searches are paused: resume the ones you want.${addons}` };
}

// { running, last: care.json lastRestore | null }
export function restorePage({ running, last }) {
  const title = 'Put files back';
  if (running) {
    return { title, body: html`<h1>Your files are being put back</h1>
<div data-restore-wait><p role="status">Ownbuddy makes a safety copy of today's files, then puts yours back. Please do not close it. It restarts by itself.</p>
<p><a class="btn btn-secondary" href="/restore">Show the result</a></p>
<p class="note">If nothing happens for a few minutes, double-click Start Ownbuddy, then open this page again.</p></div>
<script src="/static/restore-wait.js" defer></script>` };
  }
  if (!last) return { title, body: html`<h1>Put files back</h1><p class="empty">Nothing has been put back yet.</p><p><a href="/settings/backups">Back to Backups</a></p>` };
  const w = restoreWords(last);
  const box = w.good ? html`<div class="notice notice-success" role="status"><div>${w.text}</div></div>` : html`<div class="warning" role="alert"><div>${w.text}</div></div>`;
  return { title, body: html`<h1>${w.title}</h1>${box}<p class="note">${when(last.at)}</p><p><a href="/settings/backups">Back to Backups</a></p>` };
}
