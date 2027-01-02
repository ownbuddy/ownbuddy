// Reading the two answers of the Tailscale program (specs/iphone.md, design of task 12, B). The text is not trusted:
// only the checked values below leave this file, and nothing in it ever throws or is logged.
export const MINIMUM = [1, 52, 0]; // the first with today's "serve --bg"; raised to the version proved on the Mac (12.6)
const MAX_TEXT = 1024 * 1024;
const STATES = new Map([['NeedsLogin', 'signed-out'], ['NeedsMachineAuth', 'signed-out'], ['InUseOtherUser', 'signed-out'],
  ['Stopped', 'off'], ['NoState', 'off'], ['Starting', 'off']]);
const NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/;
const PROXY = /^http:\/\/127\.0\.0\.1:(31(?:0[1-9]|1[0-9]|20))$/; // 3101 to 3120, never 3100

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const empty = (v) => v === undefined || v === null;
const own = (map, key) => (isMap(map) && Object.hasOwn(map, key) ? map[key] : undefined);
const only = (map, key) => isMap(map) && Object.keys(map).length === 1 && Object.hasOwn(map, key);

// -> the value, or undefined when it is no JSON text of a sensible length.
function parse(text) {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

// A user number can be longer than JavaScript holds exactly, and two of them must never count as one: every number is
// read again as the text it was written as. Only for text that is already known to be JSON.
const asWritten = (text) => JSON.parse(text.replace(/("[^"\\]*(?:\\.[^"\\]*)*")|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (all, quoted) => quoted ?? `"${all}"`));

function old(version) {
  for (let i = 0; i < 3; i += 1) if (version[i] !== MINIMUM[i]) return version[i] < MINIMUM[i];
  return false;
}

// -> { code } or { host, login, https, version }
export function readStatus(text) {
  const failed = { code: 'failed' };
  const s = parse(text);
  if (s === undefined) return { code: 'off' }; // the app is not running
  const state = own(s, 'BackendState');
  if (STATES.has(state)) return { code: STATES.get(state) };
  const version = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?![\d.])/.exec(typeof own(s, 'Version') === 'string' ? s.Version : '');
  if (!version) return failed;
  if (old(version.slice(1).map(Number))) return { code: 'old' };
  if (state !== 'Running') return failed;

  const self = own(s, 'Self');
  const tags = own(self, 'Tags');
  if (!empty(tags) && !(Array.isArray(tags) && tags.length === 0)) return failed;
  const name = own(self, 'DNSName');
  if (typeof name !== 'string' || !/^[\x21-\x7e]+$/.test(name)) return failed;
  const host = name.replace(/\.$/, '').toLowerCase();
  // A number, not a piece of text, and then its digits as written.
  const id = typeof own(self, 'UserID') === 'number' ? asWritten(text).Self.UserID : '';
  const login = /^[1-9]\d{0,19}$/.test(id) ? own(own(own(s, 'User'), id), 'LoginName') : undefined;
  const certs = own(s, 'CertDomains') ?? [];
  if (!NAME.test(host) || typeof login !== 'string' || !/^[\x20-\x7e]{1,254}$/.test(login) || !Array.isArray(certs)) return failed;
  return { host, login, https: certs.includes(host), version: version[0] };
}

// The port of a "/" that is a proxy to Ownbuddy's door and nothing more, else undefined.
function portOf(handler) {
  const m = only(handler, 'Proxy') && typeof handler.Proxy === 'string' ? PROXY.exec(handler.Proxy) : null;
  return m ? Number(m[1]) : undefined;
}

// Funnel: true, false, or null when it cannot be told.
function funnel(config) {
  const allow = own(config, 'AllowFunnel') ?? {};
  if (!isMap(allow) || Object.values(allow).some((v) => typeof v !== 'boolean')) return null;
  return Object.values(allow).includes(true);
}

// -> { code: 'failed' } or { public, other, at?, stale?, root? }. at: our entry, exactly. stale: the same shape under
// the Mac's old name. root: our "/" is there, whatever else is too; only for closing it.
export function readServe(text, host) {
  const failed = { code: 'failed' };
  const value = parse(text);
  if (value !== null && !isMap(value)) return failed;
  const config = value ?? {};
  const sessions = own(config, 'Foreground') ?? {};
  if (!isMap(sessions) || Object.values(sessions).some((v) => !isMap(v))) return failed;
  const funnels = [config, ...Object.values(sessions)].map(funnel);
  if (funnels.includes(null)) return failed;

  const out = { public: funnels.includes(true), other: false };
  const tcp = own(config, 'TCP') ?? {};
  const web = own(config, 'Web') ?? {};
  const root = portOf(own(own(own(web, `${host}:443`), 'Handlers'), '/'));

  let at;
  let stale;
  let odd = Object.keys(config).some((k) => !['TCP', 'Web', 'AllowFunnel', 'Foreground'].includes(k))
    || Object.keys(sessions).length > 0 || !isMap(tcp) || !isMap(web);
  const entries = odd ? [] : Object.entries(web);
  for (const [key, entry] of entries) {
    const name = key.endsWith(':443') ? key.slice(0, -4) : '';
    const handlers = only(entry, 'Handlers') ? entry.Handlers : undefined;
    const port = only(handlers, '/') ? portOf(handlers['/']) : undefined;
    if (port === undefined || !NAME.test(name)) odd = true;
    else if (name === host) at = port;
    else if (stale === undefined || stale === port) stale = port;
    else odd = true;
  }
  const https = only(tcp, '443') && only(tcp[443], 'HTTPS') && tcp[443].HTTPS === true;
  if (!odd && (entries.length ? !https : Object.keys(tcp).length > 0)) odd = true;

  if (odd) out.other = true;
  else {
    if (at !== undefined) out.at = at;
    if (stale !== undefined) out.stale = stale;
  }
  if (root !== undefined) out.root = root;
  return out;
}
