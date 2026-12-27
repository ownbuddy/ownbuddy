// The presses of Settings, Backups. Back up now, the weekly switch and showing a folder are one press: they change or
// remove nothing of yours. Restore, Delete and Remove ask first, on a confirm page. The answer is a fixed code, a date or
// a folder name of ours in the address, never text.
import { one } from '../http.mjs';
import { BACKUP_NAME, timeOfName } from '../../../scripts/care/manifest.mjs';
import { KEPT_NAME } from '../../../scripts/care/kept.mjs';
import { somethingToCopy } from '../../../scripts/care/walk.mjs';
import { clock } from '../pages/settings-jobs.mjs';
import { keptTitle, many, size } from '../pages/settings-backups-list.mjs';
import { onlyComplete } from '../care-last.mjs';

const PAGE = '/settings/backups';

const named = (pattern) => (fields) => {
  const name = one(fields, 'name');
  return pattern.test(name) ? { args: { name } } : { error: 'That backup is not known.' };
};
const back = (query, at = 'now') => ({ redirect: `${PAGE}?${query}#${at}` });
const when = (ctx, at) => clock(ctx.jobs ?? {}).date(at);
// A plan of these has no script behind it, and works also with Job hunt off.
const asks = (plan) => ({ rows: [], steps: [], tech: [], anyModule: true, back: PAGE, ...plan });
const UNDO_NONE = 'Undo: no. It cannot be brought back.';

async function restorePlan({ name }, ctx) {
  const row = (await ctx.care.backups()).rows.find((r) => r.name === name);
  if (!row) return back('said=r-gone');
  if (row.state !== 'ok' && row.state !== 'partial') return back(`said=r-${row.state}`);
  const s = row.summary;
  const date = when(ctx, Date.parse(s.made));
  const nothing = !(await somethingToCopy(ctx.dataDir).catch(() => true));
  const n = s.missingCount;
  const warnings = [
    !row.mine && 'This backup was made by another copy of Ownbuddy. It may hold another computer’s or another person’s files. Restore it only if you know where it came from.',
    row.state === 'partial' && `This backup is not complete. ${many(n, 'file or folder', 'files or folders')} ${n === 1 ? 'is' : 'are'} missing from it. What you have of ${n === 1 ? 'it' : 'them'} today stays as it is.`,
  ].filter(Boolean);
  return asks({
    sentence: nothing ? `Put your files from ${date} on this computer?` : `Put your files back as they were on ${date}?`,
    rows: [
      `Comes back: your files and settings from that day, ${many(s.files, 'file')}, ${size(s.bytes)}.`,
      nothing ? 'You have no files here yet, so nothing is replaced and no safety copy is needed.'
        : row.state === 'partial' ? 'Replaced: your files as they are now, except those missing from this backup: today’s version of those stays. What else you added or changed since then will be gone from Ownbuddy.'
          : 'Replaced: all your files in Ownbuddy as they are now. What you added or changed since then will be gone from Ownbuddy.',
      ...(nothing ? [] : ['First: Ownbuddy makes a safety copy of today’s files. If that fails, nothing changes.', 'Undo: yes. Restore the safety copy.']),
      'Your own notes for the AI come back. Add-ons, scripts, the AI tools’ own instruction files, passwords and keys do not: today’s stay as they are.',
      'Your choice of AI and of where backups go stays as it is today. Saved job searches come back paused.',
      'If Claude is open in another window, close it first.',
      'Also: jobs that run by themselves wait meanwhile. Ownbuddy restarts. Your backups are not touched.',
    ],
    ...(warnings.length && { warning: warnings.join(' ') }),
    ...(row.state === 'partial' && {
      hidden: s.missing.map((m) => m.p),
      tick: `I understand that ${many(n, 'file or folder', 'files or folders')} will not come back from this backup`,
    }),
    yes: { label: 'Yes, restore', danger: !nothing },
  });
}

async function deletePlan({ name }, ctx) {
  const { rows } = await ctx.care.backups();
  const row = rows.find((r) => r.name === name);
  if (!row) return back('said=d-gone');
  const s = row.state === 'damaged' ? null : row.summary;
  const date = when(ctx, row.summary ? Date.parse(row.summary.made) : timeOfName(name));
  const only = onlyComplete(rows, name);
  const warning = { all: 'After this you have no complete backup. Make a new one first.',
    own: 'After this you have no complete backup of your own. The other complete ones were made by another copy of Ownbuddy. Make a new one first.' }[only];
  return asks({
    sentence: only === 'all' ? 'Delete your only complete backup?' : `Delete the backup of ${date}?`,
    rows: [`Removed: ${only === 'all' ? `the backup of ${date}` : 'this copy'}${s ? `, ${size(s.bytes)}` : ''}. Your files in Ownbuddy stay.`, UNDO_NONE],
    ...(warning && { warning }),
    yes: { label: 'Yes, delete it', danger: true }, only, expect: await ctx.care.identity(name),
  });
}

function keptPlan({ name }, ctx) {
  const row = ctx.care.kept().find((r) => r.name === name);
  if (!row) return back('said=k-gone', 'kept');
  const now = ctx.care.countKept(name);
  if (!now) return back('said=k-failed', 'kept');
  return asks({
    sentence: `Remove your files from before the restore of ${keptTitle(ctx.care.kept(), row, (at) => when(ctx, at))}?`,
    rows: [`Removed: ${many(now.files, 'file')}, ${size(now.bytes)}. Your files in Ownbuddy and your backups stay.`, UNDO_NONE],
    yes: { label: 'Yes, delete them', danger: true }, expect: ctx.care.keptStamp(name),
  });
}

export const actions = {
  'backup-restore': {
    validate: named(BACKUP_NAME),
    plan: restorePlan,
    async confirmed(plan, ctx) {
      const r = await ctx.care.restore(plan.args.name, { incomplete: !!plan.tick && one(ctx.fields, 'understood') === '1' });
      return r.ok ? { redirect: '/restore' } : back(`said=r-${r.code}`);
    },
  },
  'backup-delete': {
    validate: named(BACKUP_NAME),
    plan: deletePlan,
    async confirmed(plan, ctx) {
      const r = await ctx.care.deleteBackup(plan.args.name, { only: plan.only, expect: plan.expect });
      return r.ok ? back(`deleted=${encodeURIComponent(plan.args.name)}`) : back(`said=d-${r.code}`);
    },
  },
  // One press: it only reads the backup and notes what it found. The reading goes on after the answer.
  'backup-recheck': {
    direct: true,
    validate: named(BACKUP_NAME),
    async runDirect({ name }, ctx) {
      const r = await ctx.care.recheck(name);
      return back(r === 'started' ? `checked=${encodeURIComponent(name)}` : `said=c-${r}`);
    },
  },
  'kept-show': {
    direct: true,
    validate: named(KEPT_NAME),
    async runDirect({ name }, ctx) {
      const r = await ctx.care.showKept(name);
      return r === 'ok' ? { redirect: `${PAGE}#kept` } : back(`said=${r === 'gone' ? 'k-gone' : 'show-failed'}`);
    },
  },
  'kept-remove': {
    validate: named(KEPT_NAME),
    plan: keptPlan,
    async confirmed(plan, ctx) {
      const r = ctx.care.removeKept(plan.args.name, { expect: plan.expect });
      return back(`said=k-${r.ok ? 'removed' : r.code}`, 'kept');
    },
  },
  'backup-now': {
    direct: true,
    validate: () => ({ args: {} }),
    async runDirect(_args, ctx) {
      const since = Date.now(); // before the start, so a backup that ends at once still counts
      const r = ctx.care.start('hand');
      return { redirect: r.ok ? `${PAGE}?since=${since}#now` : `${PAGE}?said=${r.code}#now` };
    },
  },
  // Stop on a restore that is being prepared. The one press that is let through while files are being put back.
  'restore-stop': {
    direct: true,
    validate: () => ({ args: {} }),
    async runDirect(_args, ctx) {
      return { redirect: ctx.care.stopRestore().ok ? '/restore' : `${PAGE}?said=late#now` };
    },
  },
  'backup-weekly': {
    direct: true,
    validate(fields) {
      const on = one(fields, 'on');
      if (on && on !== '1') return { error: 'Choose on or off.' };
      return { args: { on: on === '1' } };
    },
    async runDirect({ on }, ctx) {
      return { redirect: `${PAGE}?weekly=${ctx.care.setWeekly(on).ok ? 'saved' : 'failed'}#weekly` };
    },
  },
  'backup-show': {
    direct: true,
    validate(fields) {
      const name = one(fields, 'name');
      return BACKUP_NAME.test(name) ? { args: { name } } : { error: 'That backup is not known.' };
    },
    async runDirect({ name }, ctx) {
      const r = await ctx.care.show(name);
      return { redirect: r === 'ok' ? `${PAGE}#list` : `${PAGE}?said=${r === 'gone' ? 'gone' : 'show-failed'}#now` };
    },
  },
};
