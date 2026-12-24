// The Settings switches: turn one part of ownbuddy on or off. UI bookkeeping only (one key in
// {DATA}/ui-state/settings.json); no personal data changes, so no confirmation page.
import { HttpError, one } from '../http.mjs';
import { MODULE_KEYS, setModule } from '../modules.mjs';
import { HOURS, setMorning } from '../today/today.mjs';
import { setAlerts } from '../tasks/alerts.mjs';
import { LOOKS, setLook, setLookNoticeSeen } from '../look/look.mjs';

export const actions = {
  'modules-set': {
    direct: true,
    validate(fields) {
      const key = one(fields, 'module');
      const on = one(fields, 'on');
      if (!MODULE_KEYS.includes(key)) return { error: 'That part is not known.' };
      if (on !== '1' && on !== '0') return { error: 'Choose on or off.' };
      return { args: { key, on: on === '1' } };
    },
    async runDirect(args, ctx) {
      let r;
      try {
        r = setModule(ctx.dataDir, args.key, args.on);
      } catch (e) {
        if (e?.code === 'SETTINGS_UNREADABLE') throw new HttpError(500, e.message);
        throw new HttpError(500, 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.');
      }
      if (r.error === 'last') return { redirect: '/settings?error=last' };
      if (r.error) throw new HttpError(400, 'That part is not known.');
      return { redirect: `/settings?saved=${args.key}#m-${args.key}` };
    },
  },
  // The morning Today card: on or off and its hour. UI bookkeeping only (the "morning" key of settings.json).
  'morning-set': {
    direct: true,
    validate(fields) {
      const hour = Number(one(fields, 'hour'));
      if (!HOURS.includes(hour)) return { error: 'Choose a time from the list.' };
      return { args: { on: one(fields, 'daily') === '1', hour } };
    },
    async runDirect(args, ctx) {
      try { setMorning(ctx.dataDir, args); } catch (e) {
        if (e?.code === 'SETTINGS_UNREADABLE') throw new HttpError(500, e.message);
        throw new HttpError(500, 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.');
      }
      return { redirect: '/settings?saved=morning#morning' };
    },
  },
  // Mac alerts when a task settles: on or off. UI bookkeeping only (the "alerts" key of settings.json).
  'alerts-set': {
    direct: true,
    validate(fields) { return { args: { on: one(fields, 'alerts') === '1' } }; },
    async runDirect(args, ctx) {
      try { setAlerts(ctx.dataDir, args.on); } catch (e) {
        if (e?.code === 'SETTINGS_UNREADABLE') throw new HttpError(500, e.message);
        throw new HttpError(500, 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.');
      }
      return { redirect: '/settings?saved=alerts#alerts' };
    },
  },
  // Classic or the new look. UI bookkeeping only (the "look" key of settings.json).
  'look-set': {
    direct: true,
    validate(fields) {
      const look = one(fields, 'look');
      return LOOKS.includes(look) ? { args: { look } } : { error: 'That look is not known.' };
    },
    async runDirect(args, ctx) {
      try { setLook(ctx.dataDir, args.look); } catch (e) {
        if (e?.code === 'SETTINGS_UNREADABLE') throw new HttpError(500, e.message);
        throw new HttpError(500, 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.');
      }
      return { redirect: '/settings?saved=look#look' };
    },
  },
  // Got it on the Home line about the new look.
  'look-notice-seen': {
    direct: true,
    validate() { return { args: {} }; },
    async runDirect(args, ctx) {
      try { setLookNoticeSeen(ctx.dataDir); } catch (e) {
        if (e?.code === 'SETTINGS_UNREADABLE') throw new HttpError(500, e.message);
        throw new HttpError(500, 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.');
      }
      return { redirect: '/' };
    },
  },
};
