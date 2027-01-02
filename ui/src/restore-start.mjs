// Every start goes through here, after the port is ours and before the app is made: a restore that was under way is
// finished or undone first. While that cannot be done, one plain page is answered on every address and the app is never
// made. The pages are titled "- Ownbuddy", so Start still finds this copy, and Stop works as always.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BACKUP_NAME } from '../../scripts/care/manifest.mjs';
import { finishRestore } from '../../scripts/care/finish.mjs';
import { lockFinish, ownedElsewhere } from '../../scripts/care/owner.mjs';
import { readCare, writeCare } from '../../scripts/care/care-state.mjs';
import { guardDataFolder } from './run/exec.mjs';
import { HEADERS } from './routes.mjs';

const doc = (title, body, refresh = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${refresh}
<title>${title} - Ownbuddy</title></head><body><main>${body}</main></body></html>
`;

export const PAGES = {
  waiting: doc('Putting your files back', `<h1>Your files are being put back</h1>
<p>Another Ownbuddy window is doing this now. Keep it open. This page opens Ownbuddy by itself when it is done.</p>
<p><a href="/">Try now</a></p>`, '<meta http-equiv="refresh" content="3">'),
};

const holds = (dir) => { try { return readdirSync(dir).some((n) => !n.startsWith('.')); } catch { return false; } };
// The blocked page says only what is so: which folders hold something now, and a safety copy only when one was made.
export function blockedPage(dataDir) {
  let safety = '';
  try { safety = readCare(dataDir).restoring?.safetyName ?? ''; } catch { /* not said */ }
  const where = [
    holds(join(dataDir, '.restore', 'old')) && 'Files from before are in <b>data/.restore/old</b>.',
    holds(join(dataDir, '.restore-kept')) && '<b>data/.restore-kept</b> holds files from before a restore, in folders named by date and time.',
    holds(join(dataDir, '.restore', 'new')) && 'Files from the backup that are not yet in place are in <b>data/.restore/new</b>.',
    BACKUP_NAME.test(safety) && `A full safety copy of your files from before is in your <b>Ownbuddy Backups</b> folder: <b>${safety}</b>.`,
  ].filter(Boolean);
  return doc('Not opened', `<h1>Ownbuddy has not opened</h1>
<p>Putting your files back stopped half way, and Ownbuddy could not finish it. It stays closed so that old and new files do not get mixed. Nothing was deleted.</p>
<ol>
<li>Close other programs that use files in your Ownbuddy folder, and free some space on your disk.</li>
<li>Stop Ownbuddy, then start it again the way you always do.</li>
<li>Still this page? Restart your computer and start Ownbuddy again.</li>
<li>Still this page? Do not move or delete anything in the Ownbuddy folder. Ask for help and show this page.</li>
</ol>
<h2>Where your files are</h2>
<p>All inside your Ownbuddy folder, in the folder <b>data</b>. Some may still be in place. ${where.join(' ')}</p>
<p>Folders whose name starts with a dot are hidden on a Mac: in Finder press Command, Shift and full stop to see them.</p>
<p><a href="/">Try again</a></p>`);
}

// openApp({ dataDir, make, asked }) -> { handler, open(), state() }. make() builds the app. asked: the id of the restore
// that the server before this one restarted for (OWNBUDDY_RESTORE).
export function openApp({ dataDir, make, asked = '', finish = finishRestore, env = process.env }) {
  let app = null;
  let state = 'waiting';

  function settle() {
    if (guardDataFolder(dataDir, env)) return { state: 'none' }; // while tests run, never the real data
    if (ownedElsewhere(dataDir)) return null;
    const release = lockFinish(dataDir);
    if (!release) return null;
    try { return finish(dataDir); } finally { release(); }
  }

  function open() {
    if (app) return app;
    const r = settle();
    state = !r ? 'waiting' : r.state === 'blocked' ? 'blocked' : 'open';
    if (state !== 'open') return null;
    // Finished by a start that nobody asked for: it had stopped half way.
    if (r.state === 'restored' && r.id !== asked) {
      try { writeCare(dataDir, { lastRestore: { ...readCare(dataDir).lastRestore, late: true } }); } catch { /* said less exactly */ }
    }
    app = make();
    return app;
  }

  const handler = (req, res) => {
    if (open()) return app(req, res);
    const body = Buffer.from(state === 'blocked' ? blockedPage(dataDir) : PAGES[state]);
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', Connection: 'close' });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  return { handler, open, state: () => state };
}
