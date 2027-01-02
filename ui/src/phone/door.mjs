// The second door, for phones: its own server on 127.0.0.1, open only while the feature is on. The connection points
// here and never at the app's own port, so everything that comes in here is a phone (gate.mjs).
import { createServer } from 'node:http';
import { createGate } from './gate.mjs';
import { marking } from '../look/theirs.mjs';
import { createPairing } from './pairing.mjs';
import { createPhoneStore, FIRST_PORT, LAST_PORT } from './store.mjs';
import { loadPhoneStatics } from '../statics.mjs';

const WAIT_MS = 300; // between two tries for a port, as for the app's own
const LOOK_EVERY_MS = 5000; // how often a page may ask the connection whether it is back
const LOOK_WAIT_MS = 300; // the longest that page waits for the answer
const LIMITS = { maxHeaderSize: 16 * 1024, headersTimeout: 15000, requestTimeout: 5 * 60 * 1000, keepAliveTimeout: 5000, connectionsCheckingInterval: 5000 };
// What the pages of the door load besides their own files. None of them holds anything personal.
const OPEN_STATICS = ['/static/style.css', '/static/base.css', '/static/components.css', '/static/route.css', '/static/theme.js', '/static/mark.svg', '/static/favicon.svg'];

// connection: see specs/iphone.md section 7. handle: the app. limits: tests only.
export function createPhoneAccess({ dataDir, connection, staticDir, statics, handle, runKind, plan, restoring, connected, now, limits, firstPort = FIRST_PORT }) {
  const clock = now ? { now } : {};
  const store = createPhoneStore(dataDir, clock);
  const pairing = createPairing({ store, connected, ...clock });
  const files = { ...Object.fromEntries(OPEN_STATICS.map((p) => [p, statics[p]])), ...loadPhoneStatics(staticDir) };
  const gate = createGate({ store, pairing, connection, files, app: handle, runKind, plan, restoring });

  let server = null;
  let problem = null; // null, 'port', or a code of the connection
  let unpointed = false; // the connection could not be pointed at the door
  let lookedAt = -Infinity;
  let looking = null;
  const time = () => (now ? now() : new Date()).getTime();
  let queue = Promise.resolve();
  const inTurn = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  // The connection's answer, never a throw.
  const ask = async (fn) => {
    try { const r = await fn(); return r?.ok ? r : { ok: false, code: r?.code ?? 'failed' }; } catch { return { ok: false, code: 'failed' }; }
  };

  const listen = (port) => new Promise((done) => {
    // A door opened from a page would inherit that page's marking (look/theirs.mjs); each request starts without it.
    const s = createServer({ ...LIMITS, ...limits }, (req, res) => marking.exit(gate.handle, req, res));
    s.maxConnections = 64;
    s.maxHeadersCount = 0; // no header is ever left out (the public tunnel mark); maxHeaderSize limits them all
    s.on('upgrade', (req, socket) => socket.destroy());
    s.on('connect', (req, socket) => socket.destroy());
    s.once('error', () => done(false));
    s.listen(port, '127.0.0.1', () => {
      s.on('error', () => {});
      server = s;
      done(true);
    });
  });
  async function listenFree() {
    for (let port = firstPort; port <= LAST_PORT; port += 1) if (await listen(port)) return port;
    return null;
  }
  // Closes the door and cuts everything that is open.
  function shut() {
    const s = server;
    server = null;
    if (!s) return;
    s.close();
    s.closeAllConnections();
  }

  // What the connection said about the saved address. Open to the whole internet: the door closes.
  function judge(saved, c) {
    if (!c.ok && c.code === 'public') shut();
    problem = !c.ok ? c.code : c.origin !== saved.origin ? 'failed' : null;
  }

  // At start and after a restart. retries: an older copy may still be letting go of the port.
  const start = ({ retries = 0 } = {}) => inTurn(async () => {
    const saved = store.status();
    if (!saved.on || server) return;
    let tries = retries;
    while (!(await listen(saved.port))) {
      if (tries-- <= 0) { problem = 'port'; return; } // never moved without being asked
      await new Promise((ok) => setTimeout(ok, WAIT_MS));
    }
    judge(saved, await ask(() => connection.check()));
  });

  // "Check again": opens the door (on a new port when the saved one is taken) and points the connection at it.
  async function again(saved) {
    const c = await ask(() => connection.check());
    if (!c.ok && c.code === 'public') { judge(saved, c); return c; }
    if (!server && !(await listen(saved.port)) && (await listenFree()) === null) {
      problem = 'port';
      return { ok: false, code: 'port' };
    }
    const port = server.address().port;
    const o = await ask(() => connection.open(port));
    if (!o.ok) {
      if (o.code === 'public') shut();
      problem = o.code;
      unpointed = true;
      return o;
    }
    try {
      if (!store.setDoor({ port, origin: o.origin })) { shut(); return { ok: false, code: 'off' }; }
    } catch { problem = 'failed'; return { ok: false, code: 'failed' }; }
    problem = null;
    unpointed = false;
    return { ok: true, origin: o.origin };
  }
  const checkAgain = () => inTurn(async () => {
    const saved = store.status();
    return saved.on ? again(saved) : { ok: false, code: 'off' };
  });

  // "Needs a fix" goes away by itself once the connection is back. A port that another program took stays until "Check again".
  async function look() {
    const saved = store.status();
    if (!saved.on || !problem || problem === 'port') return;
    const c = await ask(() => connection.check());
    if (!store.status().on) return;
    if (!c.ok || c.origin !== saved.origin) { judge(saved, c); return; }
    if (!server && !(await listen(saved.port))) { problem = 'port'; return; }
    if (unpointed) await again(saved);
    else problem = null;
  }
  // Before the Mac draws a page. A slow connection does not hold the page: its answer counts for the next one.
  async function refresh() {
    const at = time();
    if (!looking && problem && Math.abs(at - lookedAt) >= LOOK_EVERY_MS) {
      lookedAt = at;
      looking = inTurn(look).catch(() => {}).finally(() => { looking = null; });
    }
    if (!looking) return;
    let timer;
    await Promise.race([looking, new Promise((ok) => { timer = setTimeout(ok, LOOK_WAIT_MS); })]);
    clearTimeout(timer);
  }

  // { ok: true, origin } or { ok: false, code } with nothing changed.
  const turnOn = () => inTurn(async () => {
    const saved = store.status();
    if (saved.on) return again(saved);
    const c = await ask(() => connection.check());
    if (!c.ok) return c;
    shut(); // a door still open for a list that could not be read
    const port = await listenFree();
    if (port === null) return { ok: false, code: 'port' };
    const o = await ask(() => connection.open(port));
    if (!o.ok) { shut(); return o; }
    try { store.turnOn({ port, origin: o.origin }); } catch {
      shut();
      await ask(() => connection.close());
      return { ok: false, code: 'failed' };
    }
    problem = null;
    unpointed = false;
    return { ok: true, origin: o.origin };
  });

  // Access ends at once, even while something else is waiting for the connection.
  function cutOff() {
    pairing.end();
    shut();
    problem = null;
    unpointed = false;
    try { store.turnOff(); return true; } catch { return false; } // the store still lets nobody in
  }
  const turnOff = () => {
    cutOff();
    return inTurn(async () => {
      const ok = cutOff(); // whatever was turning it on has ended by now
      const closed = (await ask(() => connection.close())).ok;
      return { ok, closed }; // closed false: no phone gets in, but the connection could not be taken down
    });
  };

  // { ok: false }: it could not be saved. Until a restart the phone is out all the same.
  function removePhone(id) {
    try { return { ok: store.removePhone(id) }; } catch { return { ok: false }; } finally { gate.cut(id); }
  }

  // For the Mac's pages: the store's answer, and whether the door is open and what is wrong.
  const status = () => {
    const saved = store.status();
    return { ...saved, listening: server !== null, problem: saved.state === 'broken' ? 'broken' : problem };
  };

  const { unseen, seen } = store; // the phones connected and not yet noticed on Home

  return { connection, pairing, handle: gate.handle, start, turnOn, turnOff, checkAgain, refresh, removePhone, unseen, seen, status, close: shut };
}
