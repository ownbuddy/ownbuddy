// Connecting one phone: the Mac makes a code, a phone types it, the Mac says yes, the phone gets its key.
// Kept in memory only, so a restart ends it. One code and one waiting phone at a time. Nothing here is logged.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { MAX_PHONES } from './store.mjs';

const CODE_MS = 10 * 60 * 1000;
const YES_MS = 2 * 60 * 1000; // for the yes, and again for the phone to fetch its key
const LOCK_MS = 60 * 1000;
const TRIES = 5;

const digits = (n) => String(randomInt(10 ** n)).padStart(n, '0');
const sha = (v) => createHash('sha256').update(v).digest();
// Constant time, whatever was sent.
const same = (given, kept) => typeof given === 'string' && typeof kept === 'string' && timingSafeEqual(sha(given), sha(kept));
const iso = (ms) => new Date(ms).toISOString();

// connected(): called once for each key that is handed out.
export function createPairing({ store, connected = () => {}, now = () => new Date() }) {
  // step: none, code, ask, allowed, connected, no, unanswered, old, locked, failed
  let s = { step: 'none' };
  let lockedUntil = 0; // outlives s, so Cancel does not cut the wait short

  const time = () => now().getTime();
  const timed = (step, ms, rest) => ({ ...rest, step, from: time(), until: time() + ms });
  // Every question first ends what is over. A clock that was set back ends it too.
  function current() {
    if (!store.status().on) s = { step: 'none' };
    else if (s.until !== undefined && (time() >= s.until || time() < s.from)) {
      s = s.step === 'code' ? { step: 'old' } : { step: 'unanswered', ticket: s.ticket, code: s.code };
    }
    return s;
  }
  // A clock that was set back does not stretch the wait: never more than LOCK_MS from now.
  const locked = () => {
    lockedUntil = Math.min(lockedUntil, time() + LOCK_MS);
    return time() < lockedUntil;
  };
  const full = () => store.status().phones.length >= MAX_PHONES;

  // Mac: a new code. It ends the old one and any phone that was waiting.
  function newCode() {
    current();
    if (!store.status().on) return { ok: false, why: 'off' };
    if (full()) return { ok: false, why: 'full' };
    if (locked()) return { ok: false, why: 'wait', until: iso(lockedUntil) };
    s = timed('code', CODE_MS, { code: digits(6), left: TRIES });
    return { ok: true, code: s.code, until: iso(s.until) };
  }

  // Phone: the typed code. A right one is used up; the ticket is what this phone asks with from now on.
  function submit(typed) {
    const given = typeof typed === 'string' ? typed.replace(/\s/g, '') : '';
    const { step, code } = current();
    if (step === 'locked') return { ok: false, why: 'locked' };
    if (step !== 'code') return { ok: false, why: same(given, code) ? 'used' : 'old' };
    if (!same(given, code)) {
      s.left -= 1;
      if (s.left > 0) return { ok: false, why: 'wrong', left: s.left };
      s = { step: 'locked' };
      lockedUntil = time() + LOCK_MS;
      return { ok: false, why: 'locked' };
    }
    const asking = { code, ticket: randomBytes(32).toString('base64url'), request: randomBytes(8).toString('hex'), number: digits(4) };
    s = timed('ask', YES_MS, asking);
    return { ok: true, ticket: s.ticket, number: s.number };
  }

  // Mac: what to show. Never the ticket.
  function mac() {
    const { step, code, request, number, until, phone } = current();
    if (step === 'code') return { state: step, code, until: iso(until) };
    if (step === 'ask') return { state: step, request, number, until: iso(until) };
    if (step === 'connected') return { state: step, phone };
    if (step === 'locked') { locked(); return { state: step, until: iso(lockedUntil) }; }
    return { state: step };
  }

  // Mac: yes or no to the one request it was shown. Only true is a yes.
  function answer(request, allow) {
    const { step, code, ticket, request: asked } = current();
    if (!store.status().on) return { ok: false, why: 'off' };
    if (step !== 'ask' || !same(request, asked)) return { ok: false, why: 'gone' };
    if (allow !== true) s = { step: 'no', code, ticket };
    else if (full()) return { ok: false, why: 'full' };
    else s = timed('allowed', YES_MS, { code, ticket });
    return { ok: true };
  }

  // Phone: has the Mac said yes? The key is made here, once, and not kept.
  function wait(ticket) {
    const at = current();
    if (!same(ticket, at.ticket)) return { state: 'gone' };
    if (at.step === 'ask') return { state: 'waiting', number: at.number, until: iso(at.until) };
    if (at.step === 'no' || at.step === 'failed') return { state: at.step };
    if (at.step === 'unanswered') return { state: 'late' };
    if (at.step !== 'allowed') return { state: 'gone' };
    let added = null;
    try { added = store.addPhone(); } catch { /* not saved, so no key */ }
    if (!added) {
      s = { step: 'failed', ticket: at.ticket, code: at.code };
      return { state: 'failed' };
    }
    // The ticket is dropped with it: a second look gets nothing.
    s = { step: 'connected', phone: added.phone, code: at.code };
    try { connected(); } catch { /* an alert is a courtesy; Home shows it too */ }
    return { state: 'yes', ...added };
  }

  // Phone: Cancel.
  function cancel(ticket) {
    if (!same(ticket, current().ticket)) return false;
    s = { step: 'none' };
    return true;
  }

  // Mac: Cancel, and Turn off.
  const end = () => { s = { step: 'none' }; };

  return { newCode, submit, mac, answer, wait, cancel, end };
}
