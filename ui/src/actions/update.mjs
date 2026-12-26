// Settings > Updates: Check now, Update now, Undo update, Later, Skip this version. Direct: each is a button the person
// pressed on the Updates card, which shows what will happen. After an update or an undo the app restarts itself.
import { HttpError } from '../http.mjs';
import { held, HELD } from '../run/hold-state.mjs';
import { runUpdater, relaunchServer } from '../run/update-exec.mjs';
import { snooze } from '../../../scripts/update/update.mjs';
import { refreshBadge } from '../update-wiring.mjs';

const BACK = '/settings';
// The last answer of Update now or Undo, shown once on the card (kept in memory, never in the address).
export const lastResult = { value: null };
export const updating = { value: false }; // no backup starts while the code is being changed
const BACKUP_RUNS = 'A backup is running. Wait for it to finish, then try again.';
const busyTasks = (ctx) => { try { return (ctx.runs?.list?.() ?? []).filter((r) => r.status === 'running' || r.status === 'queued').length; } catch { return 0; } };
const plain = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 400);

function step(cmd) {
  return {
    direct: true,
    validate() { return { args: {} }; },
    async runDirect(_args, ctx) {
      if (!ctx.rootDir) throw new HttpError(503, 'Updates are not available here.');
      const changes = cmd !== 'check';
      const wait = !changes ? null : held(ctx.dataDir) ? ['restore', HELD] : ctx.care?.busy() ? ['backup', BACKUP_RUNS] : null;
      if (wait) {
        const [code, text] = wait;
        lastResult.value = { cmd, ok: false, moved: false, reason: text, problems: [{ code, text }], at: Date.now() };
        return { redirect: `${BACK}?result=1#updates` };
      }
      let r;
      if (changes) updating.value = true;
      try { r = await (ctx.runUpdater ?? runUpdater)(ctx.rootDir, cmd, { tasks: busyTasks(ctx) }); }
      finally { if (changes) updating.value = r?.ok === true && r.from !== r.to; } // it restarts: stays held until then
      refreshBadge(ctx.rootDir, ctx.dataDir);
      if (cmd === 'check') return { redirect: `${BACK}?checked=1#updates` };
      const moved = r?.ok === true && r.from && r.to && r.from !== r.to;
      lastResult.value = { cmd, ok: r?.ok === true, moved, reason: plain(r?.reason), problems: (r?.problems ?? []).map((p) => ({ code: plain(p.code), text: plain(p.text) })), at: Date.now() };
      if (moved) (ctx.relaunch ?? relaunchServer)();
      return { redirect: `${BACK}?${moved ? 'restarting=1' : 'result=1'}#updates` };
    },
  };
}

const hide = (skip) => ({
  direct: true,
  validate() { return { args: {} }; },
  async runDirect(_args, ctx) {
    try { snooze({ root: ctx.rootDir, dataDir: ctx.dataDir, skip }); } catch { throw new HttpError(500, 'That could not be saved.'); }
    refreshBadge(ctx.rootDir, ctx.dataDir);
    return { redirect: `${BACK}#updates` };
  },
});

// A ZIP copy becomes one that can update itself. It reaches GitHub and adds a folder, so it has its own confirm page.
const connect = {
  validate() { return { args: {} }; },
  plan() {
    return { sentence: 'Turn on updates for this copy of Ownbuddy.', steps: [], back: '/settings', anyModule: true,
      rows: ['What: new versions show up here, and Update now installs them.',
        'From: github.com/ownbuddy/ownbuddy, the public home of Ownbuddy. Nothing about you is sent.',
        'Your files and your data folder stay as they are. It takes a minute or two.'] };
  },
  async confirmed(_plan, ctx) {
    if (!ctx.rootDir) throw new HttpError(503, 'Updates are not available here.');
    if (held(ctx.dataDir)) throw new HttpError(409, HELD);
    const runner = ctx.runUpdater ?? runUpdater;
    const r = await runner(ctx.rootDir, 'connect');
    if (r?.ok === true) await runner(ctx.rootDir, 'check');
    refreshBadge(ctx.rootDir, ctx.dataDir);
    lastResult.value = { cmd: 'connect', ok: r?.ok === true, moved: false, reason: plain(r?.reason), problems: [], at: Date.now() };
    return { redirect: `${BACK}?result=1#updates` };
  },
};

export const actions = {
  'update-connect': connect,
  'update-check': step('check'),
  'update-now': step('update'),
  'update-undo': step('undo'),
  'update-later': hide(false),
  'update-skip': hide(true),
};
