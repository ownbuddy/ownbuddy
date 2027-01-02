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
const CHECK_EVERY = { well: 5 * 60 * 1000, wrong: 30 * 1000 }; // the regular check, while on
const LIMITS = { maxHeaderSize: 16 * 1024, headersTimeout: 15000, requestTimeout: 5 * 60 * 1000, keepAliveTimeout: 5000, connectionsCheckingInterval: 5000 };
// What the pages of the door load besides their own files. None of them holds anything personal.
const OPEN_STATICS = ['/static/style.css', '/static/base.css', '/static/components.css', '/static/route.css', '/static/theme.js', '/static/mark.svg', '/static/favicon.svg'];

// connection: see specs/iphone.md section 7 and task 12. handle: the app. limits and every: tests only.
export function createPhoneAccess({ dataDir, connection, staticDir, statics, handle, runKind, plan, restoring, connected, now, limits, firstPort = FIRST_PORT, every = CHECK_EVERY }) {
  const clock = now ? { now } : {};
  const store = createPhoneStore(dataDir, clock);
  const pairing = createPairing({ store, connected, ...clock });
  const files = { ...Object.fromEntries(OPEN_STATICS.map((p) => [p, statics[p]])), ...loadPhoneStatics(staticDir) };
  const gate = createGate({ store, pairing, connection, files, app: handle, runKind, plan, restoring });

  let server = null;
  let problem = null; // null, 'port', 'renamed', or a code of the connection
  let unpointed = false; // the connection could not be pointed at the door
  const held = new Set(store.status().held); // ports our entry may point at, besides the one in the file
  let owed = false; // the port is another program's and the connection could not be closed yet
  let askedAt = 0; // when the regular check last asked
  let offered = null; // the public name last asked about
  let agreed = null; // the public name the person said yes to, since the app started
  let lookedAt = -Infinity;
  let looking = null;
  let timer = null;
  let over = false; // close(): the app is ending
  const time = () => (now ? now() : new Date()).getTime();
  let queue = Promise.resolve();
  const inTurn = (fn) => { const p = queue.then(fn).finally(schedule); queue = p.catch(() => {}); return p; };
  // The connection's answer, never a throw.
  const ask = async (fn) => {
    try { const r = await fn(); return r?.ok ? r : { ...r, ok: false, code: r?.code ?? 'failed' }; } catch { return { ok: false, code: 'failed' }; }
  };
  const no = (code) => ({ ok: false, code });

  // While on, the connection is asked again and again; sooner while something is wrong.
  function schedule() {
    clearTimeout(timer);
    if (over || !store.status().on) return;
    // It wakes at the short interval and asks at the long one: a Mac that slept is asked again soon after it wakes.
    timer = setTimeout(() => { inTurn(tick).catch(() => {}); }, Math.min(every.wrong, every.well));
    timer.unref();
  }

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

  // The port in the file and the held ones: what open() may find our entry at.
  const earlier = (port) => { const all = [...new Set([port, ...held])].filter(Boolean); return all.length > 1 ? all : all[0]; };
  const remember = () => { try { store.setHeld([...held]); } catch { /* still held in memory */ } };
  // What a failed open() left: a number is the one place our entry is; 'unknown' may be the port just asked for.
  function noteLeft({ left }, port) {
    if (typeof left === 'number') { held.clear(); held.add(left); } else if (left) held.add(port);
  }
  // Takes away our entry at this port and at every held one. False: it may still be there.
  async function closeAll(port) {
    let ok = true;
    for (const p of new Set([port, ...held])) { // ok: a read back showed that nothing of ours is at p
      if ((await ask(() => connection.close(p))).ok) held.delete(p);
      else { held.add(p); ok = false; }
    }
    remember();
    return ok;
  }
  // Another program has our port: nothing may point at it. Not closed: tried again by the regular check.
  async function portTaken(port) {
    problem = 'port';
    owed = !(await closeAll(port));
  }

  // Closes the connection and notes it. False: it is still there, and "closing" stays in the file.
  async function takeDown(port) {
    const ok = await closeAll(port);
    if (ok) try { store.closed(); } catch { /* tried again at the next start */ }
    return ok;
  }

  // What the connection said about the saved address. Open to the whole internet: the door closes, and our own
  // entry is taken away too.
  async function judge(saved, c) {
    if (c.code === 'public') {
      shut();
      unpointed = false;
      problem = 'public';
      await closeAll(saved.port);
      return;
    }
    if (c.ok && c.at === saved.port && held.size) { held.clear(); remember(); } // our one entry is where the file says
    problem = c.origin && c.origin !== saved.origin ? 'renamed' : c.ok ? null : c.code;
  }

  // At start and after a restart. retries: an older copy may still be letting go of the port.
  const start = ({ retries = 0 } = {}) => {
    over = false;
    return inTurn(async () => {
      const saved = store.status();
      if (!saved.on) { if (saved.closing) await takeDown(saved.port); return; }
      if (server) return;
      let tries = retries;
      while (!(await listen(saved.port))) {
        if (tries-- <= 0) { await portTaken(saved.port); return; } // never moved without being asked
        await new Promise((ok) => setTimeout(ok, WAIT_MS));
      }
      await judge(saved, await ask(() => connection.check(saved.port)));
    });
  };

  // A name goes on a public list only after a yes for exactly that one. Asked before anything else is said.
  function mustAsk(origin, name, saved) {
    if (!connection.publishesName || !origin || (saved.on && origin === saved.origin)) return false;
    if (name === origin) agreed = origin;
    if (agreed === origin) return false;
    offered = origin;
    return true;
  }

  // "Check again": opens the door (on a new port when the saved one is taken) and points the connection at it.
  async function again(saved, name) {
    const c = await ask(() => connection.check());
    if (c.code === 'public') { await judge(saved, c); return no('public'); }
    if (mustAsk(c.origin, name, saved)) { problem = 'renamed'; return no('name'); } // while on, only a new name asks
    if (!c.ok) { problem = c.code; unpointed = true; return no(c.code); }
    if (!server && !(await listen(saved.port)) && (await listenFree()) === null) {
      await portTaken(saved.port);
      return no('port');
    }
    const port = server.address().port;
    const o = await ask(() => connection.open(port, earlier(saved.port), c.origin));
    if (!o.ok) {
      // The file only gets the new port when the entry is really there; else it keeps the old one and holds the rest.
      noteLeft(o, port);
      if (o.left === port) try { store.setDoor({ port, origin: saved.origin }); } catch { /* it is held */ }
      remember();
      if (o.code === 'public') await judge(saved, o);
      problem = o.code;
      unpointed = true;
      return no(o.code);
    }
    try {
      if (!store.setDoor({ port, origin: o.origin })) { held.add(port); shut(); return no('off'); } // turned off meanwhile
    } catch { held.add(port); problem = 'failed'; return no('failed'); }
    held.clear();
    remember();
    problem = null;
    unpointed = false;
    owed = false;
    return { ok: true, origin: o.origin };
  }
  const checkAgain = ({ name } = {}) => inTurn(async () => {
    const saved = store.status();
    return saved.on ? again(saved, name) : no('off');
  });

  // "Needs a fix" goes away by itself once the connection is back. A taken port and "public" stay until "Check again".
  async function look() {
    const saved = store.status();
    if (!saved.on || !problem || problem === 'port') return;
    const c = await ask(() => connection.check(unpointed ? undefined : saved.port));
    if (!store.status().on) return;
    // Taking our entry away ends Funnel for it, so the next answer no longer says why. The words stay.
    if (problem === 'public' && c.code !== 'public') { if (held.size) await closeAll(saved.port); return; }
    if (!c.ok || c.origin !== saved.origin) { await judge(saved, c); return; }
    if (!server && !(await listen(saved.port))) { await portTaken(saved.port); return; }
    if (unpointed) await again(saved);
    else problem = null;
  }
  // The regular check. A failed answer is asked once more; still not ok: what is open is cut (accepts refuses the rest).
  async function tick() {
    const saved = store.status();
    if (over || !saved.on) return;
    if (problem === 'port') { if (owed) owed = !(await closeAll(saved.port)); return; }
    if (problem) { await look(); return; }
    if (Math.abs(Date.now() - askedAt) < every.well) return;
    askedAt = Date.now();
    let c = await ask(() => connection.check(saved.port));
    if (c.code !== 'public' && (!c.ok || c.origin !== saved.origin)) c = await ask(() => connection.check(saved.port));
    if (over || !store.status().on) return;
    await judge(saved, c);
    if (problem) server?.closeAllConnections();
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

  // { ok: true, origin } or { ok: false, code } with nothing changed. name: the public name the person said yes to.
  const turnOn = ({ name } = {}) => inTurn(async () => {
    const saved = store.status();
    if (saved.on) return again(saved, name);
    const c = await ask(() => connection.check());
    if (mustAsk(c.origin, name, saved)) return no('name');
    if (!c.ok) return no(c.code);
    shut(); // a door still open for a list that could not be read
    // An entry of ours is there already: getting its port proves that nobody else uses it.
    const port = c.at ? (await listen(c.at) ? c.at : null) : await listenFree();
    if (port === null) return no(c.at ? 'other' : 'port');
    const o = await ask(() => connection.open(port, earlier(saved.port), c.origin));
    if (!o.ok) {
      shut();
      noteLeft(o, port);
      if (o.left) try { store.leftOpen({ port: typeof o.left === 'number' ? o.left : port, origin: c.origin }); } catch { /* held */ }
      remember();
      return no(o.code);
    }
    try { store.turnOn({ port, origin: o.origin }); } catch {
      shut();
      await closeAll(port); // not closed: held, and noted if the file can be written
      return no('failed');
    }
    held.clear();
    remember();
    problem = null;
    unpointed = false;
    return { ok: true, origin: o.origin };
  });

  // Access ends at once, even while something else is waiting for the connection.
  function cutOff() {
    clearTimeout(timer);
    pairing.end();
    shut();
    problem = null;
    unpointed = false;
    try { store.turnOff(); return true; } catch { return false; } // the store still lets nobody in
  }
  const turnOff = () => {
    const before = store.status();
    cutOff();
    return inTurn(async () => {
      const during = store.status();
      const ok = cutOff(); // whatever was turning it on has ended by now
      const all = [before, during, store.status()];
      // Off and nothing owed: the connection is not touched.
      const closed = all.some((s) => s.on || s.closing) ? await takeDown(during.port ?? before.port) : true;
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

  const close = () => { over = true; clearTimeout(timer); shut(); };

  return { connection, pairing, handle: gate.handle, start, turnOn, turnOff, checkAgain, refresh, removePhone, unseen, seen, status, offered: () => offered, close };
}
