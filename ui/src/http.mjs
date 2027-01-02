// HTTP helpers for the write path: form reading, origin and CSRF checks, 303 redirects. Zero dependencies.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { html, raw } from './html.mjs';
import { phoneOf, tokenFor } from './phone/request.mjs';

export const MAX_FORM_BYTES = 64 * 1024;
export const CSRF_COOKIE = 'lo_csrf';
export const CSRF_FIELD = 'csrf';
export const PHONE_CSRF_COOKIE = '__Host-ob_csrf';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const newToken = () => randomBytes(32).toString('hex');

// Cookie for every HTML response. Plain http on localhost, so no Secure flag; a phone comes over https and gets its own.
export const csrfCookie = (req, token) => (phoneOf(req)
  ? `${PHONE_CSRF_COOKIE}=${tokenFor(req, token)}; HttpOnly; Secure; SameSite=Strict; Path=/`
  : `${CSRF_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`);

// Hidden input for every form.
export const csrfInput = (token) => html`<input type="hidden" name="${CSRF_FIELD}" value="${token}">`;

// Constant time compare; both sides are hashed first so the lengths always match.
export function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a ?? '')).digest();
  const hb = createHash('sha256').update(String(b ?? '')).digest();
  return timingSafeEqual(ha, hb);
}

export function cookieValue(header, name) {
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

// Origin, when present, must be this server: for a phone only the connection's address. When missing, or "null" (browsers send "null" on form
// posts from a page served with Referrer-Policy: no-referrer, as every page here is), Sec-Fetch-Site
// must be same-origin. A cross-site page cannot set Sec-Fetch-Site. Else 403.
export function ownOrigins(req) {
  const phone = phoneOf(req);
  const port = req.socket?.localPort;
  return phone ? [phone.origin] : [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
}

export function checkOrigin(req) {
  const { headers } = req;
  const origin = headers.origin;
  if (origin !== undefined && origin !== 'null') {
    if (ownOrigins(req).includes(origin)) return;
    throw new HttpError(403, 'Forbidden');
  }
  if (headers['sec-fetch-site'] === 'same-origin') return;
  throw new HttpError(403, 'Forbidden');
}

export function checkContentType(headers) {
  const type = String(headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') throw new HttpError(415, 'Unsupported content type');
}

// Reads a urlencoded body of at most `limit` bytes. Over the cap: 413 and the rest is not read.
export function readForm(req, limit = MAX_FORM_BYTES) {
  return new Promise((ok, fail) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) return fail(new HttpError(413, 'Too big'));
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; req.removeAllListeners('data'); fn(v); } };
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.pause(); return finish(fail, new HttpError(413, 'Too big')); }
      chunks.push(c);
    });
    req.on('end', () => finish(ok, new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', (e) => finish(fail, e));
  });
}

// One value for a field that must not repeat. Throws a 400 when it repeats.
export function one(params, name) {
  const all = params.getAll(name);
  if (all.length > 1) throw new HttpError(400, `The field ${name} was sent more than once`);
  return all.length ? all[0] : '';
}

// What an Ask box asks. A suggestion button is sent as a second "text" after the box's own, and it wins: pressing it is
// the choice made last.
export const askText = (params) => String(params.getAll('text').filter((t) => String(t).trim()).at(-1) ?? '').trim();

// The cookie half: port 3100's cookie never counts for a phone, and the phone's never counts on port 3100.
export const hasCsrfCookie = (req, token) =>
  safeEqual(cookieValue(req.headers.cookie, phoneOf(req) ? PHONE_CSRF_COOKIE : CSRF_COOKIE), tokenFor(req, token));

// Checks the double submit token: cookie and form field must both equal the token of this request.
export function checkToken(req, params, token) {
  const okCookie = hasCsrfCookie(req, token);
  const okField = safeEqual(one(params, CSRF_FIELD), tokenFor(req, token));
  if (!(okCookie && okField)) throw new HttpError(403, 'This page is out of date, please reload');
}

// Only a path on this server may be the target. A backslash is refused anywhere (browsers read it as a slash).
export function redirect303(res, location, headers = {}) {
  if (!/^\/(?![\/\\])[^\r\n\\]*$/.test(location)) throw new Error('ownbuddy ui: bad redirect target');
  res.writeHead(303, { ...headers, Location: location, 'Content-Length': 0 });
  res.end();
}
