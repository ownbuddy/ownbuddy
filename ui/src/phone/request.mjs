// Which requests came through the phone door. Only the code that owns that listener marks them; no header is ever
// read to decide it, so a request cannot turn itself into a phone request or back.
import { AsyncLocalStorage } from 'node:async_hooks';

// Holds true for everything that a phone's request sets off, however deep (gate.mjs).
export const fromPhone = new AsyncLocalStorage();
// What an error line may say: after a phone's request only the error's code, since a message can hold what was typed or a path.
export const logWords = (err) => {
  if (!fromPhone.getStore()) return err && err.message; // the Mac's own lines stay as they are
  return /^[A-Z][A-Z0-9_]{1,40}$/.test(err?.code) ? err.code : 'from a phone';
};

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
