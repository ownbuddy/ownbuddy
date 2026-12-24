// Action requests inside an assistant reply. The reply never acts: each valid request becomes a card whose
// button posts to an existing action (and so reaches its normal confirm page) or is a plain link.
// An unknown or malformed request stays visible as text.
import { STATUS_ORDER } from './tracker.mjs';

const OPEN = '<<act:';
const OPENER = /<<act:([a-zA-Z]{1,30})[ \t]+/y;
const MAX_ARGS = 2000;

// Start index of a trailing partial `<<act:` opener (kept for a streamed reply), else -1.
export function pendingActOpenerStart(acc) {
  const withColon = /<<act:[a-zA-Z]*$/.exec(acc);
  if (withColon) return withColon.index;
  for (let k = Math.min(acc.length, OPEN.length - 1); k > 0; k--) if (acc.endsWith(OPEN.slice(0, k))) return acc.length - k;
  return -1;
}

// Splits a reply into [{ type: 'text', text } | { type: 'act', id, args, raw } | { type: 'bad', raw }].
export function parseEnvelopes(text) {
  const src = String(text ?? '');
  const out = [];
  let at = 0;
  const pushText = (t) => { if (t) out.push({ type: 'text', text: t }); };
  for (;;) {
    const i = src.indexOf(OPEN, at);
    if (i < 0) break;
    pushText(src.slice(at, i));
    OPENER.lastIndex = i;
    const m = OPENER.exec(src);
    const end = src.indexOf('>>', i);
    const lineEnd = src.indexOf('\n', i);
    if (!m || end < 0 || (lineEnd >= 0 && lineEnd < end)) { // no id, no close, or the close is on another line
      const stop = lineEnd >= 0 ? lineEnd : src.length;
      out.push({ type: 'bad', raw: src.slice(i, stop) });
      at = stop;
      continue;
    }
    const body = src.slice(m.index + m[0].length, end);
    const raw = src.slice(i, end + 2);
    let args = null;
    if (body.length <= MAX_ARGS) { try { args = JSON.parse(body); } catch { args = null; } }
    if (args && typeof args === 'object' && !Array.isArray(args)) out.push({ type: 'act', id: m[1], args, raw });
    else out.push({ type: 'bad', raw });
    at = end + 2;
  }
  pushText(src.slice(at));
  return out;
}

const str = (v, max = 300) => (typeof v === 'string' && v.trim() && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v) ? v.trim() : null);
const https = (v) => { const s = str(v, 1000); try { return s && ['https:', 'http:'].includes(new URL(s).protocol) ? s : null; } catch { return null; } };
const NUM = (v) => { const s = String(v ?? '').trim(); return /^\d{1,6}$/.test(s) ? s : null; };

// Old dashboard paths to this app's pages. Only these are followed.
const PATHS = [
  [/^\/$/, () => '/career'], [/^\/pipeline$/, () => '/career/applications'], [/^\/pipeline\/(\d{1,6})$/, (m) => `/career/applications/${m[1]}`],
  [/^\/portals$/, () => '/career/portals'], [/^\/analytics$/, () => '/career/analytics'], [/^\/cv$/, () => '/career/cv'],
  [/^\/config$/, () => '/career/settings'], [/^\/apply$/, () => '/career/apply-helper'], [/^\/inbox$/, () => '/career/inbox'],
  [/^\/scan$/, () => '/career/scan'], [/^\/runs$/, () => '/career/runs'],
];
function mapPath(p) {
  const s = str(p, 200);
  if (!s) return null;
  const [path, query = ''] = s.split('?');
  for (const [re, to] of PATHS) { const m = re.exec(path); if (m) return to(m) + (query && /^[\w=&%.+-]{1,150}$/.test(query) ? `?${query}` : ''); }
  return null;
}

const STATUS_BY_LOWER = new Map(STATUS_ORDER.map((s) => [s.toLowerCase(), s]));
const list = (v, max = 12) => (Array.isArray(v) ? v.map((x) => str(x, 100)).filter(Boolean).slice(0, max) : []);

// One request -> a card { label, sentence, link } or { label, sentence, post: { action, fields: [[name, value]] } },
// or null when the request is unknown or its values are not acceptable.
export function cardFor(id, args) {
  switch (id) {
    case 'navigate': { const to = mapPath(args.path); return to ? { label: 'Open', sentence: `Open ${to}`, link: to } : null; }
    case 'filterPipeline': {
      const q = new URLSearchParams();
      const st = STATUS_BY_LOWER.get(String(args.tab ?? '').toLowerCase());
      if (st) q.set('status', st);
      const text = str(args.q, 100); if (text) q.set('q', text);
      return { label: 'Show in the pipeline', sentence: 'Show these applications in the pipeline', link: `/career/applications${q.size ? `?${q}` : ''}` };
    }
    case 'evaluateCompany': { const c = str(args.company, 100); return c ? { label: 'Show in the inbox', sentence: `Show the waiting jobs of ${c}`, link: `/career/inbox?${new URLSearchParams({ q: c })}` } : null; }
    case 'explore': case 'scan': return { label: 'Open Find jobs', sentence: 'Open the job finder', link: '/career/scan' };
    case 'apply': { const u = https(args.url); return u ? { label: 'Open the form helper', sentence: `Open the form helper for ${u}`, link: `/career/apply-helper?${new URLSearchParams({ url: u })}` } : null; }
    case 'setStatus': {
      const n = NUM(args.n); const st = STATUS_BY_LOWER.get(String(args.status ?? '').toLowerCase());
      return n && st ? { label: 'Review the status change', sentence: `Set application ${n} to ${st}`, post: { action: 'status', fields: [['n', n], ['status', st]] } } : null;
    }
    case 'evaluate': { const u = https(args.url); return u ? { label: 'Review the evaluation', sentence: `Evaluate ${u}`, post: { action: 'run-start', fields: [['kind', 'evaluate'], ['url', u]] } } : null; }
    case 'research': { const t = str(args.target, 500); return t ? { label: 'Review the research run', sentence: `Research ${t}`, post: { action: 'run-start', fields: [['kind', 'research'], ['target', t]] } } : null; }
    case 'generatePdf': { const n = NUM(args.n); return n ? { label: 'Review the CV file run', sentence: `Make a tailored CV file for application ${n}`, post: { action: 'run-start', fields: [['kind', 'pdf'], ['n', n]] } } : null; }
    case 'remember': { const f = str(args.fact, 500); return f ? { label: 'Review what to remember', sentence: `Remember: ${f}`, post: { action: 'memory-add', fields: [['fact', f]] } } : null; }
    case 'setProfile': {
      const fields = [];
      for (const k of ['name', 'email', 'location', 'currency', 'remote', 'seniority']) { const v = str(args[k], 200); if (v) fields.push([k, v]); }
      for (const k of ['compMin', 'compMax']) { const v = NUM(args[k]) ?? (Number.isSafeInteger(args[k]) && args[k] >= 0 ? String(args[k]) : null); if (v) fields.push([k, v]); }
      for (const r of list(args.roles)) fields.push(['roles', r]);
      return fields.length ? { label: 'Review the profile change', sentence: `Change ${fields.length === 1 ? 'one profile field' : 'profile fields'}: ${[...new Set(fields.map(([k]) => k))].join(', ')}`, post: { action: 'profile-set', fields } } : null;
    }
    case 'setPersonalization': {
      const json = JSON.stringify(args);
      return json.length <= MAX_ARGS * 2 && Object.keys(args).length ? { label: 'Review the personalization change', sentence: `Change personalization sections: ${Object.keys(args).slice(0, 8).join(', ')}`, post: { action: 'personalization-set', fields: [['json', json]] } } : null;
    }
    case 'setPortals': { const roles = list(args.roles); return roles.length ? { label: 'Review the scan filter change', sentence: `Use these roles in the scan filters: ${roles.join(', ')}`, post: { action: 'portals-filters', fields: roles.map((r) => ['roles', r]) } } : null; }
    default: return null; // includes setApplyField and filters this app does not have
  }
}

// Parsed reply -> parts for the page: { type: 'text', text } | { type: 'card', ...card } | { type: 'plain', text } (a request shown as text).
export function replyParts(text) {
  return parseEnvelopes(text).map((p) => {
    if (p.type === 'text') return p;
    if (p.type === 'bad') return { type: 'plain', text: p.raw };
    const card = cardFor(p.id, p.args);
    return card ? { type: 'card', ...card } : { type: 'plain', text: p.raw };
  });
}
