// Which requests came through the phone door. Only the code that owns that listener marks them; no header is ever
// read to decide it, so a request cannot turn itself into a phone request or back.
const marks = new WeakMap();
const isHttps = (origin) => { try { const u = new URL(origin); return u.protocol === 'https:' && u.origin === origin; } catch { return false; } };

// phone: { origin: the connection's https address, csrf: this phone's form token, ...anything else the door knows }.
export function markPhone(req, phone) {
  if (!isHttps(phone?.origin) || !phone?.csrf) throw new Error('ownbuddy ui: markPhone needs an https origin and a token');
  marks.set(req, Object.freeze({ ...phone }));
}

export const phoneOf = (req) => marks.get(req) ?? null;

// The form token for this request: the phone's own, or the server's for the Mac.
export const tokenFor = (req, serverToken) => phoneOf(req)?.csrf ?? serverToken;
