// The one address a Copilot sign in may show: GitHub's own page, asking for no more than is known, with the answer coming
// back to a program on this computer. Checked before a person ever sees it. It is never written to a file or a log.
const CLIENT_ID = 'Ov23ctDVkRmgkPke0Mmm'; // GitHub's public id of Copilot for Terminal, as in Copilot 1.0.128
const SCOPES = new Set('read:user read:org repo gist codespace write:plugin_gateway_connections'.split(' '));
const ONCE = ['client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method'];
const FOUND = /https?:\/\/[^\s"'<>\x1b]+(?=[\s"'<>\x1b])/gi;

// The whole addresses in what a program wrote: one counts only when something follows it.
export const addressesIn = (text) => (String(text).match(FOUND) ?? []).map((a) => a.replace(/[.,;:)]+$/, ''));

function returnsHere(value, notPort) {
  const port = Number(/^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/callback$/.exec(value)?.[1]);
  return port >= 1024 && port <= 65535 && port !== Number(notPort);
}

// notPort: Ownbuddy's own port.
export function goodAddress(text, notPort) {
  let url;
  try { url = new URL(text); } catch { return false; }
  // the start is compared as written too, so that nothing the parser tidies away (a port 443, a "@") gets through
  if (!String(text).replace(/^https:/, '').startsWith('//github.com/login/oauth/authorize?')) return false;
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.port || url.hash) return false;
  const q = url.searchParams;
  // no second writing of one of the six ("Scope", "scope[]"): GitHub might read it instead of the one checked here
  if ([...q.keys()].some((key) => { const name = key.toLowerCase().replace(/\[.*$/s, ''); return name !== key && ONCE.includes(name); })) return false;
  if (ONCE.some((name) => q.getAll(name).length !== 1 || !q.get(name))) return false;
  const asked = q.get('scope').split(/[ ,]+/).filter(Boolean);
  return q.get('client_id') === CLIENT_ID && q.get('code_challenge_method') === 'S256' && returnsHere(q.get('redirect_uri'), notPort)
    && asked.length > 0 && asked.every((s) => SCOPES.has(s));
}

// Did this request come from a browser on this Mac? The address of a sign in is shown to no other.
export function onThisMac(req) {
  const h = req.headers ?? {};
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress) && !h.forwarded && !h['x-forwarded-for'];
}
