// The presses of Settings, Backups: back up now, the weekly switch, and showing a backup folder. One press, no confirm
// page: nothing here changes or removes a file of yours. The answer is a fixed code in the address, never text.
import { one } from '../http.mjs';
import { BACKUP_NAME } from '../../../scripts/care/manifest.mjs';

const PAGE = '/settings/backups';

export const actions = {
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
