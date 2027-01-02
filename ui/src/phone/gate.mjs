// The code every request through the phone door meets first, in this order: the connection, the address, the few open
// files, pairing, the phone's key, the allow list (rules.mjs). Only then does the app see it, marked as a phone.
// Errors are a plain word with no path, name or count. Nothing about a request or a phone is logged.
import { createHmac, randomBytes } from 'node:crypto';
import { checkOrigin, checkToken, cookieValue, csrfCookie, readForm, redirect303 } from '../http.mjs';
import { PHONE_HEADERS } from '../statics.mjs';
import { fromPhone, markPhone, tokenFor } from './request.mjs';
import { marking, unmarked } from '../look/theirs.mjs';
import { ruleFor, ruleForFields } from './rules.mjs';
import * as pages from './pages.mjs';

const KEY = '__Host-ob_phone';
const TRY = '__Host-ob_try';
const cookie = (name, value, seconds) => `${name}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${seconds}`;
const KEY_SECONDS = 400 * 24 * 60 * 60; // the longest a browser keeps a cookie
const MAX_PAIR_FORM = 1024;
const PAIR_BODY_MS = 10000;
const HTML = 'text/html; charset=utf-8';

// files: { path: [type, body] } that anyone on the connection may read. restoring(): a backup is being put back.
export function createGate({ store, pairing, connection, files, app, runKind, plan, restoring }) {
  const secret = randomBytes(32); // of this server run: the form tokens
  const tokenOf = (id) => createHmac('sha256', secret).update(id).digest('hex');
  const under = new Map(); // phone id -> its requests under way

  // "Remove": what that phone has open now is cut.
  const cut = (id) => { for (const req of under.get(id) ?? []) req.socket.destroy(); under.delete(id); };

  function say(req, res, status, type, body, extra = {}) {
    // A page asked for by the app is drawn with the new look's marks (look/theirs.mjs): none leaves.
    const buf = Buffer.from(typeof body === 'string' && marking.getStore() ? unmarked(body) : body);
    res.writeHead(status, { ...PHONE_HEADERS, ...extra, 'Content-Type': type, 'Content-Length': buf.length });
    res.end(req.method === 'HEAD' ? undefined : buf);
  }
  // A refusal ends the connection, so that a body nobody asked for is not read.
  const refuse = (req, res, status, word) => say(req, res, status, 'text/plain; charset=utf-8', word, { Connection: 'close' });
  const turnAway = (req, res) => say(req, res, 403, HTML, pages.refused(), { Connection: 'close' });
  // A page of the door itself, with the form token of this request.
  const show = (req, res, status, body, cookies = [], extra = {}) => say(req, res, status, HTML, body, { ...extra, 'Set-Cookie': [csrfCookie(req, ''), ...cookies] });
  const go = (res, to, cookies = []) => redirect303(res, to, { ...PHONE_HEADERS, ...(cookies.length ? { 'Set-Cookie': cookies } : {}) });

  // "Do this on your Mac", or that what was asked about is gone. A program gets the status alone.
  function deny(req, res, verdict) {
    const status = verdict === 'gone' ? 404 : 403;
    if (!/\btext\/html\b/.test(String(req.headers.accept ?? ''))) return refuse(req, res, status, verdict === 'gone' ? 'Not found' : 'Forbidden');
    return say(req, res, status, HTML, verdict === 'gone' ? pages.expired() : pages.macOnly(req.url), { Connection: 'close' });
  }

  async function pairingRoutes(req, res, path, query, paired) {
    const csrf = tokenFor(req, '');
    const ticket = cookieValue(req.headers.cookie, TRY);
    const read = req.method !== 'POST';
    if (path === '/pair' && read) {
      const code = /^\d{6}$/.test(query.get('code') ?? '') ? query.get('code') : ''; // only fills the box
      return show(req, res, 200, pages.connect({ csrf, code }));
    }
    // Pairing stops while a backup is put back, and before wait() makes a key.
    if (restoring()) return show(req, res, 409, pages.busy(), [], { Connection: 'close' });
    if (path === '/pair/wait') {
      if (req.method === 'HEAD') return say(req, res, 200, HTML, ''); // a look without a body must not use up the key
      const at = pairing.wait(ticket);
      if (at.state === 'waiting') return show(req, res, 200, pages.waiting({ csrf, number: at.number }));
      if (at.state === 'yes') return show(req, res, 200, pages.connected(), [cookie(KEY, at.key, KEY_SECONDS), cookie(TRY, '', 0)]);
      if (at.state === 'gone' && paired) return go(res, '/');
      const end = { no: pages.saidNo, late: pages.late, failed: pages.failed }[at.state];
      return end ? show(req, res, 200, end(), [cookie(TRY, '', 0)]) : go(res, '/pair', [cookie(TRY, '', 0)]);
    }
    const slow = setTimeout(() => req.socket.destroy(), PAIR_BODY_MS);
    let params;
    try {
      checkOrigin(req);
      params = await readForm(req, MAX_PAIR_FORM);
      checkToken(req, params, '');
    } finally { clearTimeout(slow); }
    if (path === '/pair/cancel') {
      pairing.cancel(ticket);
      return go(res, '/pair', [cookie(TRY, '', 0)]);
    }
    const r = pairing.submit(params.get('code'));
    if (r.ok) return go(res, '/pair/wait', [cookie(TRY, r.ticket, 600)]);
    return show(req, res, 200, pages.connect({ csrf, why: r.why, left: r.left }));
  }

  async function answer(req, res) {
    const { headers, method } = req;
    // 1. Came through the connection, and not from the open internet. 2. To exactly the connection's address.
    if (headers['tailscale-funnel-request'] !== undefined || connection.accepts(headers) !== true) return turnAway(req, res);
    const { on, origin } = store.status();
    if (!on || headers.host !== new URL(origin).host || !req.url.startsWith('/')) return turnAway(req, res);
    const [path, ...rest] = req.url.split('#')[0].split('?');
    const read = method === 'GET' || method === 'HEAD';
    // 3. The open files.
    if (read && path === '/favicon.ico') { res.writeHead(204, PHONE_HEADERS); return res.end(); }
    if (read && Object.hasOwn(files, path)) return say(req, res, 200, ...files[path]);

    const key = cookieValue(headers.cookie, KEY);
    const phone = store.findPhone(key);
    // 4. Pairing.
    if (((path === '/pair' || path === '/pair/wait') && (read || (method === 'POST' && path === '/pair')))
      || (path === '/pair/cancel' && method === 'POST')) {
      markPhone(req, { origin, csrf: tokenOf(phone?.id ?? 'unpaired') }); // a connected phone keeps its own token
      return pairingRoutes(req, res, path, new URLSearchParams(rest.join('?')), phone);
    }
    // 5. The key. Without a good one every address and method gets the same answer.
    if (!phone) {
      markPhone(req, { origin, csrf: tokenOf('unpaired') });
      return show(req, res, 401, pages.notConnected({ csrf: tokenFor(req, ''), removed: key !== '' }), [], { Connection: 'close' });
    }

    const mine = under.get(phone.id) ?? new Set();
    under.set(phone.id, mine.add(req));
    res.once('close', () => mine.delete(req));
    // 6. The allow list. /settings is the phone's own small page (app.mjs).
    const verdict = ruleFor({ method, url: req.url, runKind, plan });
    // Where the answer depends on the form ('fields'), the app asks once it has read it, before anything runs.
    const refused = (_req, _res, fields) => {
      const said = verdict === 'fields' ? ruleForFields({ url: req.url, fields, runKind }) : 'phone';
      if (said !== 'phone') deny(req, res, said);
      return said !== 'phone';
    };
    markPhone(req, { origin, csrf: tokenOf(phone.id), id: phone.id, refused, runKind, plan }); // the last two: draw.mjs
    if (method === 'POST') checkOrigin(req); // changes from another website, before anything else looks at them
    if (!restoring()) store.used(phone.id);
    if (verdict !== 'phone' && verdict !== 'fields') return deny(req, res, verdict);
    return app(req, res);
  }

  async function handle(req, res) {
    try {
      await fromPhone.run(true, answer, req, res);
    } catch (err) {
      const status = err?.status; // HttpError: a refused or too big form
      if (!status) console.error('ownbuddy ui: a phone request failed'); // never the request or the reason
      if (res.headersSent || res.destroyed) res.destroy();
      else refuse(req, res, status ?? 500, status ? err.message : 'Server error'); // http.mjs: fixed words only
    }
  }

  return { handle, cut };
}
