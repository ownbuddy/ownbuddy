// The Mac app, for the server: what the Settings card, the Home line and the mac-app actions use, and the one address the
// app itself asks, GET /mac-app/state. Reads here; every change to the app is made by the maker (run/mac-app-exec.mjs).
// Off a Mac nothing shows. options (tests only): platform, env, maker.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { newToken, safeEqual } from './http.mjs';
import { readSettings, writeSettings } from './run/claude.mjs';
import { runMaker } from './run/mac-app-exec.mjs';
import { updating } from './actions/update.mjs';
import { lockHeld, places, readConfig, status } from '../../scripts/mac-app/place.mjs';

const KEEP = 10 * 60000; // how long the card says that the last press worked
const APP_AGENT = /OwnbuddyApp\//; // chooses words and buttons only: anyone can send it

export function createMacApp({ rootDir, dataDir, getRuns, options = {} }) {
  const env = options.env ?? process.env;
  // OWNBUDDY_MAC_APP=0 is for the tests: they must see the same pages on a Mac as on Linux.
  const on = options.platform ? options.platform === 'darwin' : process.platform === 'darwin' && env.OWNBUDDY_MAC_APP !== '0';
  const maker = options.maker ?? ((word) => runMaker(word, { env }));
  const stateDir = join(dataDir, 'ui-state');
  const serverRun = newToken(); // another one after every server start
  let making = null;
  let last = null;

  const look = () => { try { return status({ env, folder: rootDir }); } catch { return null; } };
  const hasApp = (s) => ['ready', 'newer', 'other-copy'].includes(s?.state);

  // A maker of another program (the first set-up, or the server before this one) is seen by its lock.
  function locked() {
    try { return lockHeld(places(env).support); } catch { return false; }
  }

  // "No thanks", and making or removing the app, end the Home line for good.
  function hide() { writeSettings(stateDir, { macAppNotice: true }); }
  const ended = () => { try { hide(); } catch { /* an unreadable settings file is left alone */ } };

  const note = (word, result, extra = {}) => { last = result.reason === 'busy' ? null : { word, ...result, ...extra, at: Date.now() }; };

  // Goes on after the page has answered; the card asks again until it is done.
  function make({ inApp = false } = {}) {
    if (making) return making;
    const had = hasApp(look());
    last = null;
    making = maker('make').catch(() => ({ ok: false, reason: 'failed' })).then((r) => {
      making = null;
      note('make', r, { had, inApp });
      if (r.ok) ended();
    });
    return making;
  }
  async function open() {
    const r = await maker('open');
    if (r.ok) last = null; else note('open', r);
  }
  async function remove() {
    const r = await maker('remove');
    note('remove', r);
    if (r.ok) ended();
  }
  async function tools() { await maker('tools'); if (last) last.shown = false; } // the box with "Try again" shows once more

  // A failure is said once: on the next visit its cause may be gone.
  function recall() {
    if (!last || last.shown || Date.now() - last.at >= KEEP) return null;
    if (!last.ok) last.shown = true;
    return last;
  }

  // For the Home line: someone who used Ownbuddy before, has no app and never had one, and did not say no.
  function offer() {
    try {
      if (readSettings(stateDir).macAppNotice === true || look()?.state !== 'none' || readConfig(places(env).config)) return false;
      return readdirSync(dataDir).some((name) => name !== 'ui-state' && !name.startsWith('.'));
    } catch { return false; }
  }

  // What one request sees.
  const view = (req) => ({
    on, inApp: APP_AGENT.test(req.headers['user-agent'] ?? ''), status: look, offer, hide, make, open, remove, tools,
    making: () => Boolean(making) || locked(),
    last: recall,
  });

  // GET /mac-app/state: only with the app's header, never from another site. No path, name or label in the answer.
  function handle(req, res, path, { send }) {
    if (path !== '/mac-app/state' || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
    const token = req.headers['x-ownbuddy-app'];
    const site = req.headers['sec-fetch-site'];
    if (!on || token === undefined || (site !== undefined && site !== 'same-origin')) { send(404, 'text/plain; charset=utf-8', 'Not found'); return true; }
    const mine = Boolean(env.OWNBUDDY_APP_TOKEN) && safeEqual(token, env.OWNBUDDY_APP_TOKEN);
    const tasks = (getRuns()?.list?.() ?? []).filter((r) => r.status === 'queued' || r.status === 'running').length
      + (updating.value ? 1 : 0); // Quit asks during "Update now" too
    send(200, 'application/json; charset=utf-8', JSON.stringify({ v: 1, run: serverRun, mine, tasks }), { 'Cache-Control': 'no-store' });
    return true;
  }

  return { view, handle, settled: () => making ?? Promise.resolve() };
}
