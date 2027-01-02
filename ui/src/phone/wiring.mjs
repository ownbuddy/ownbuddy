// The Mac's side of connecting phones: GET /settings/iphone and its forms. Only for the Mac: the phone door refuses every
// /settings/ address (rules.mjs), and a marked request is left alone here too. Without a connection there is no page.
import { HttpError, checkOrigin, checkToken, readForm, one, redirect303 } from '../http.mjs';
import { phoneOf } from './request.mjs';
import { phonePage, FAILED } from '../pages/settings-phone.mjs';

const PAGE = '/settings/iphone';
// Each form: what it does, and what the next page is told. The code is never part of an address.
// name: the public name the person said yes to; the door only takes it when it is the one the connection has.
const ASK_NAME = '?ask=name';
const FORMS = {
  '/settings/iphone/on': async (phones, form) => {
    const r = await phones.turnOn({ name: one(form, 'name') });
    return r.ok ? '' : r.code === 'name' ? ASK_NAME : `?failed=${FAILED.has(r.code) ? r.code : 'failed'}`;
  },
  '/settings/iphone/check': async (phones, form) => { // the page reads what is wrong itself
    const r = await phones.checkAgain({ name: one(form, 'name') });
    return r.code === 'name' ? ASK_NAME : '';
  },
  '/settings/iphone/off': async (phones) => {
    const r = await phones.turnOff();
    return !r.ok ? '?done=off-failed' : r.closed ? '?done=off' : '?done=off-open';
  },
  '/settings/iphone/seen': async (phones) => { phones.seen(); return ''; },
  '/settings/iphone/code': async (phones) => {
    const r = phones.pairing.newCode();
    return !r.ok && r.why === 'wait' ? '?done=wait' : '';
  },
  '/settings/iphone/cancel': async (phones) => { phones.pairing.end(); return ''; },
  // Only the word "yes", for the request that was shown, is a yes.
  '/settings/iphone/answer': async (phones, form) => {
    const r = phones.pairing.answer(one(form, 'request'), one(form, 'allow') === 'yes');
    return r.ok ? '' : r.why === 'gone' ? '?done=gone' : '';
  },
  '/settings/iphone/remove': async (phones, form) => {
    const id = one(form, 'id');
    const phone = phones.status().phones.find((p) => p.id === id);
    return phones.removePhone(id).ok && phone ? `?done=removed&name=${encodeURIComponent(phone.name)}` : '?done=remove-failed';
  },
};

// phones(): the app's phone access, or null. now(): the clock the codes run on.
export function createPhoneWiring({ phones, now = () => new Date() }) {
  async function handle(req, res, path, { csrf, send, page, headers }) {
    const access = phones();
    if (!access || phoneOf(req)) return false;
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (read && (path === '/settings' || path === PAGE)) await access.refresh(); // "Needs a fix" may be over
    if (path === '/settings/iphone' && read) {
      const query = new URLSearchParams(req.url.split('#')[0].split('?')[1] ?? '');
      page(200, phonePage({ phones: access, csrf, query, now: now() }));
      return true;
    }
    if (req.method !== 'POST' || !Object.hasOwn(FORMS, path)) return false;
    try {
      checkOrigin(req);
      const form = await readForm(req);
      checkToken(req, form, csrf);
      const said = await FORMS[path](access, form);
      redirect303(res, path === '/settings/iphone/seen' ? '/' : `${PAGE}${said}`, headers);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      send(err.status, 'text/plain; charset=utf-8', err.message);
    }
    return true;
  }
  return { handle };
}
