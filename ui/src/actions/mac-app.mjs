// The buttons of the Mac app card and the Home line. No field of the request reaches a command or a path. Not on a Mac:
// there are no such actions.
import { HttpError } from '../http.mjs';

const button = (work) => ({
  direct: true,
  validate() { return { args: {} }; },
  async runDirect(args, ctx) {
    if (!ctx.macApp?.on) throw new HttpError(404, 'Not found');
    return { redirect: await work(ctx.macApp) };
  },
});
const CARD = '/settings#mac-app';

export const actions = {
  'mac-app-make': button((mac) => { mac.make({ inApp: mac.inApp }); return CARD; }), // not waited for
  'mac-app-open': button(async (mac) => { await mac.open(); return CARD; }),
  'mac-app-remove': button(async (mac) => { await mac.remove(); return CARD; }),
  'mac-app-tools': button(async (mac) => { await mac.tools(); return CARD; }),
  'mac-app-hide': button((mac) => {
    try { mac.hide(); } catch (e) {
      throw new HttpError(500, e?.code === 'SETTINGS_UNREADABLE' ? e.message : 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.');
    }
    return '/';
  }),
};
