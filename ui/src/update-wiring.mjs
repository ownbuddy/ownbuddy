// Update notice: the quiet background check (when the app starts, then every hour) and the dot on the Settings icon.
// The check itself is the updater script (git fetch with the person's own sign-in); nothing else leaves the computer.
import { runUpdater } from './run/update-exec.mjs';
import { status, showNotice, history, undoable } from '../../scripts/update/update.mjs';
import { setMenuBadge } from './shell.mjs';

// The cached check, Later and Skip, the history and whether the last update can be undone. Never throws.
export function updateView(rootDir, dataDir, now = new Date()) {
  const quiet = (f, d) => { try { return f(); } catch { return d; } };
  const cached = quiet(() => status({ root: rootDir, dataDir }), null);
  return { cached, show: showNotice(cached, now), history: quiet(() => history({ root: rootDir, dataDir }), []), undo: quiet(() => undoable({ root: rootDir, dataDir, now }), null) };
}

export function refreshBadge(rootDir, dataDir) {
  setMenuBadge('/settings', updateView(rootDir, dataDir).show ? 1 : 0);
}

export function startUpdateChecks({ rootDir, dataDir, firstMs = 15000, everyMs = 60 * 60 * 1000, run = runUpdater }) {
  const tick = async () => { await run(rootDir, 'check'); refreshBadge(rootDir, dataDir); };
  refreshBadge(rootDir, dataDir);
  setTimeout(tick, firstMs).unref?.();
  setInterval(tick, everyMs).unref?.();
}
