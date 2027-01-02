// The phones that may come in: {DATA}/ui-state/phones.json. Only the SHA-256 of a phone's key is kept.
// The file is read anew for every question, so one that is gone or damaged lets nobody in at once.
// A damaged file is never written over, except by turning the feature on again.
// "closing": the feature is off, but the connection may still point here and has to be closed (specs/iphone.md, task 12).
// "held": ports besides "port" that the connection may still point at, until a read back shows that it does not.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { createState } from '../state.mjs';

const FILE = 'phones.json';
export const MAX_PHONES = 10;
export const FIRST_PORT = 3101;
export const LAST_PORT = 3120;
const MAX_HELD = 4;
const USE_EVERY_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_LASTS_MS = 400 * DAY_MS; // from the day it was connected
const UNUSED_ENDS_MS = 90 * DAY_MS;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/; // 32 bytes

const sha = (key) => createHash('sha256').update(key).digest();
const text = (v, re) => typeof v === 'string' && re.test(v);
const time = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isPort = (port) => Number.isInteger(port) && port >= FIRST_PORT && port <= LAST_PORT;
function isDoor({ port, origin }) {
  if (!isPort(port)) return false;
  try { const u = new URL(origin); return u.protocol === 'https:' && u.origin === origin; } catch { return false; }
}
const isPhone = (p) => !!p && text(p.id, /^[0-9a-f]{16}$/) && text(p.name, /^.{1,40}$/) && text(p.hash, /^[0-9a-f]{64}$/)
  && time(p.added) && (p.last === null || time(p.last)) && (p.unseen === undefined || p.unseen === true)
  && (p.was === undefined || typeof p.was === 'string');
const isSaved = (v) => !!v && v.v === 1 && typeof v.on === 'boolean' && isDoor(v) && Number.isInteger(v.next) && v.next > 0
  && Array.isArray(v.phones) && v.phones.length <= MAX_PHONES && v.phones.every(isPhone)
  && new Set(v.phones.map((p) => p.id)).size === v.phones.length && (v.closing === undefined || v.closing === true)
  && (v.held === undefined || (Array.isArray(v.held) && v.held.length <= MAX_HELD && v.held.every(isPort)));
// What the rest of the app may see of a phone: never the hash. was: the address it was connected under, noted when the
// address changed. again: its key is for that one, so it has to be connected again.
const shown = (origin) => ({ id, name, added, last, was }) => ({ id, name, added, last, ...(was && was !== origin ? { again: true } : {}) });

export function createPhoneStore(dataDir, { now = () => new Date() } = {}) {
  const files = () => createState(join(dataDir, 'ui-state'));
  // Held in memory too, so "Remove" and "Turn off" hold even when the file cannot be written.
  const removed = new Set();
  let shut = false;
  // A key that is over is gone: not listed, not let in, and left out of the next write.
  const live = (p) => now() - Date.parse(p.added) < KEY_LASTS_MS && now() - Date.parse(p.last ?? p.added) < UNUSED_ENDS_MS;

  // { state: 'none' } no file yet, { state: 'broken' } not to be trusted, or { state: 'ok', saved }.
  function load() {
    let saved;
    try {
      const raw = files().readText(FILE);
      if (raw === null) return { state: 'none' };
      saved = JSON.parse(raw);
    } catch { return { state: 'broken' }; }
    if (!isSaved(saved)) return { state: 'broken' };
    const phones = shut ? [] : saved.phones.filter(live); // a removed one that could not be saved stays, so it can be removed again
    return { state: 'ok', saved: { ...saved, on: saved.on && !shut, phones }, wasOn: saved.on };
  }
  const write = ({ on, port, origin, next, phones, closing, held }) => files().writeAtomic(FILE, `${JSON.stringify({ v: 1, on, port, origin, next, phones, ...(closing ? { closing } : {}), ...(held?.length ? { held } : {}) }, null, 2)}\n`);
  // The saved state while the feature is on, without the removed phones, else null: the only way to a phone.
  const open = () => {
    const { saved } = load();
    return saved?.on ? { ...saved, phones: saved.phones.filter((p) => !removed.has(p.id)) } : null;
  };

  function status() {
    const { state, saved } = load();
    if (!saved) return { state, on: false, port: null, origin: null, phones: [] };
    return { state, on: saved.on, port: saved.port, origin: saved.origin, phones: saved.phones.map(shown(saved.origin)), ...(saved.closing ? { closing: true } : {}), ...(saved.held?.length ? { held: saved.held } : {}) };
  }

  // The person turns it on. Already on: only the door changes. Anything else starts afresh, with no phone.
  function turnOn({ port, origin }) {
    if (!isDoor({ port, origin })) throw new Error('Not a port and address for phones');
    const before = open();
    const phones = (before?.phones ?? []).map((p) => (before.origin === origin || p.was ? p : { ...p, was: before.origin }));
    write({ next: 1, ...before, phones, on: true, port, origin, closing: false });
    shut = false;
  }

  // A new port or address while on.
  function setDoor({ port, origin }) {
    if (!open()) return false;
    turnOn({ port, origin });
    return true;
  }

  // True: nothing on disk lets a phone in. False: the file is damaged and is left as it is (it lets nobody in).
  function turnOff() {
    const { state, saved, wasOn } = load(); // wasOn: what the file says, also after a write that failed
    shut = true;
    if (saved) write({ ...saved, on: false, next: 1, phones: [], closing: saved.closing || wasOn });
    return state !== 'broken';
  }

  // The first turn on failed and the connection could not take its entry away again.
  function leftOpen({ port, origin }) {
    if (!isDoor({ port, origin })) return;
    write({ on: false, port, origin, next: 1, phones: [], closing: true });
  }

  // The connection is closed: nothing is owed any more.
  function closed() {
    const { saved } = load();
    if (saved?.closing && !saved.on) write({ ...saved, closing: false });
  }

  // The ports the entry may still be at, for after a restart. With no file there is nothing to note them in.
  function setHeld(ports) {
    const { saved, wasOn } = load();
    if (!saved) return;
    const held = ports.filter((p) => isPort(p) && p !== saved.port).slice(-MAX_HELD);
    if (String(held) === String(saved.held ?? [])) return;
    write({ ...saved, closing: saved.closing || (wasOn && !saved.on), held }); // a turn off that could not be written
  }

  // The key is made here and handed out once. null: off, or full.
  function addPhone() {
    const saved = open();
    if (!saved || saved.phones.length >= MAX_PHONES) return null;
    const key = randomBytes(32).toString('base64url');
    const name = saved.next === 1 ? 'iPhone' : `iPhone ${saved.next}`;
    const phone = { id: randomBytes(8).toString('hex'), name, hash: sha(key).toString('hex'), added: now().toISOString(), last: null, unseen: true };
    write({ ...saved, next: saved.next + 1, phones: [...saved.phones, phone] });
    return { key, phone: shown(saved.origin)(phone) };
  }

  function removePhone(id) {
    const { saved } = load();
    if (!saved?.phones.some((p) => p.id === id)) return false;
    removed.add(id);
    write({ ...saved, phones: saved.phones.filter((p) => p.id !== id) });
    return true;
  }

  // Every phone is compared, each in constant time.
  function findPhone(key) {
    if (!text(key, KEY_RE)) return null;
    const hash = sha(key);
    let found = null;
    const saved = open();
    for (const p of saved?.phones ?? []) if (timingSafeEqual(Buffer.from(p.hash, 'hex'), hash)) found = p;
    return found && shown(saved.origin)(found);
  }

  // Notes the last use. Never stops a request: a write that fails is left for the next one.
  function used(id) {
    const saved = open();
    const phone = saved?.phones.find((p) => p.id === id);
    const at = now();
    if (!phone || (phone.last && Math.abs(at - Date.parse(phone.last)) < USE_EVERY_MS)) return;
    phone.last = at.toISOString();
    try { write(saved); } catch { /* the next use tries again */ }
  }

  // Phones connected that nobody has said "seen" to on Home.
  const unseen = () => open()?.phones.filter((p) => p.unseen).length ?? 0;
  function seen() {
    const saved = open();
    if (!saved) return;
    for (const p of saved.phones) delete p.unseen;
    try { write(saved); } catch { /* shown again next time */ }
  }

  return { status, turnOn, setDoor, turnOff, leftOpen, closed, setHeld, addPhone, removePhone, findPhone, used, unseen, seen };
}
