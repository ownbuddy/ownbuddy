// Reads a pasted list of jobs, locally and without Claude: a copied LinkedIn or StepStone results page, a job alert
// email, or a plain list (one job per line: title, company, city). Pure: text in, jobs out. Nothing here is an instruction.
// parseJobPaste(text, { max }) -> { mode: 'none' | 'one-link' | 'many', url?, jobs, extra, ignored, total }
//   jobs: the first `max` jobs { title, company, location, posted, url }; extra: the rest; ignored: lines that were not
//   understood (not the known page noise such as "Saved" or "3 connections work here"), at most 10.

export const MAX_PASTE_JOBS = 50;
export const MAX_PASTE_CHARS = 200000;
const FIELD = 200;
const MAX_IGNORED = 10;

const URL_RE = /https?:\/\/[^\s"'<>|]+/gi;
const VERIFIED = /\s*\((?:verified job|with verification)\)\s*/gi;
const AGO = /((?:\d+|an?|one)\s+(?:minute|hour|day|week|month|year)s?\s+ago|just now|today|yesterday)/i;
const POSTED = new RegExp(`^(?:re)?posted\\s+${AGO.source}`, 'i');
const BARE_AGO = new RegExp(`^${AGO.source}(?:${AGO.source})?$`, 'i');
// Page parts that are never a job and never worth showing back.
const NOISE = [
  /^[*•·▪◦-]/, // bullet lines: insights, salary hints, skills
  /\b(?:connections?|alumni|employees?|people)\b.*\bworks? here$/i,
  /^(?:saved|viewed|applied|promoted|easy apply|new|be an early applicant|actively recruiting|top applicant|in your network|dismiss|hide|save|apply)$/i,
  /^(?:over\s+)?\d[\d,.]*\+?\s+applicants?$/i,
  /^your profile (?:and resume )?(?:matches|is a match).*$/i,
  /^(?:responses managed off linkedin|no longer accepting applications)$/i,
];
const HEADER = /^(?:\d[\d,.]*\+?\s+results?|jobs where you.*|top job picks for you|recommended for you|more jobs for you|are these results helpful\??|show all|see more jobs|…|\.\.\.)$/i;
const LOCATION = /\b(?:remote|hybrid|on-?site|berlin|munich|münchen|hamburg|cologne|köln|frankfurt|stuttgart|düsseldorf|leipzig|dresden|germany|deutschland|europe|emea|london|amsterdam|paris|vienna|wien|zurich|zürich|dublin|lisbon|barcelona|madrid|warsaw|prague|united kingdom|netherlands|austria|switzerland|area|region)\b/i;

const clip = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, FIELD);
const isNoise = (l) => NOISE.some((r) => r.test(l));
const isHeader = (l) => HEADER.test(l);
export const looksLikeLocation = (l) => l.length <= 80 && (LOCATION.test(l) || /^[A-ZÄÖÜ][\w .'-]+,\s*[A-Z][\w .'-]+$/u.test(l));
const agoOf = (l) => { const m = AGO.exec(l); return m ? m[1].toLowerCase() : ''; };

// "Staff Engineer (Verified job)Staff Engineer" or "Staff EngineerStaff Engineer" -> "Staff Engineer"; else ''.
export function doubledTitle(line) {
  const s = line.replace(VERIFIED, '').trim();
  if (s.length < 6 || s.length % 2) {
    // "Title (Verified job)Title" can also leave a space on one side only
    const v = line.split(VERIFIED).map((x) => x.trim()).filter(Boolean);
    return v.length === 2 && v[0] === v[1] ? v[0] : '';
  }
  const half = s.length / 2;
  return s.slice(0, half) === s.slice(half) ? s.slice(0, half).trim() : '';
}

const lines = (text) => String(text ?? '').slice(0, MAX_PASTE_CHARS).replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\u00a0/g, ' ').trim());

// A copied results page: each job starts with its title printed twice on one line.
function blocks(all) {
  const jobs = [];
  const ignored = [];
  let job = null;
  for (const l of all) {
    if (!l) continue;
    const title = doubledTitle(l);
    if (title) { job = { title: clip(title), company: '', location: '', posted: '', url: '' }; jobs.push(job); continue; }
    if (POSTED.test(l) || BARE_AGO.test(l)) { if (job && !job.posted) job.posted = agoOf(l); continue; }
    if (isNoise(l)) continue;
    if (job && !job.company && !isHeader(l)) { job.company = clip(l); continue; }
    if (job && !job.location && looksLikeLocation(l)) { job.location = clip(l); continue; }
    ignored.push(l);
  }
  return { jobs: jobs.filter((j) => j.company), ignored };
}

// A plain list: one job a line. Tab, " | ", " · ", " at ", a long dash, a comma or " - " between the parts.
export function splitLine(l) {
  const at = /^(.{3,}?)\s+at\s+(.+?)(?:\s*(?:,|\(|\s-\s)\s*(.+?)\)?)?$/i.exec(l);
  for (const sep of ['\t', ' | ', ' · ', ' — ', ' – ']) {
    const p = l.split(sep).map((x) => x.trim()).filter(Boolean);
    if (p.length >= 2) return { title: p[0], company: p[1], location: p.slice(2).join(', ') };
  }
  if (at) return { title: at[1], company: at[2], location: at[3] ?? '' };
  const c = l.split(',').map((x) => x.trim()).filter(Boolean);
  if (c.length >= 2 && c.length <= 4) return { title: c[0], company: c[1], location: c.slice(2).join(', ') };
  const d = l.split(' - ').map((x) => x.trim()).filter(Boolean);
  if (d.length >= 3) return { title: d.slice(0, -2).join(' - '), company: d.at(-2), location: d.at(-1) };
  return null;
}

function list(all) {
  const jobs = [];
  const ignored = [];
  for (const l of all) {
    if (!l || isNoise(l)) continue;
    const p = isHeader(l) ? null : splitLine(l.replace(URL_RE, '').trim());
    if (p && p.title && p.company && p.title.length <= FIELD && p.company.length <= 120) {
      const posted = agoOf(p.location);
      jobs.push({ title: clip(p.title), company: clip(p.company), location: clip(posted ? p.location.replace(AGO, '').replace(/[,\s]+$/, '') : p.location), posted, url: '' });
    } else ignored.push(l);
  }
  return { jobs, ignored };
}

// An alert email or a list of links: one job per link, named by the lines just above it (an alert email: title,
// company, city) or by the words on its own line. A LinkedIn link is kept as its job page, without tracking parts.
const LI_JOB = /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/\s?#]*?-)?(\d{6,})/i;
const cleanLink = (u) => { const m = LI_JOB.exec(u); return m ? u.slice(0, u.indexOf('linkedin.com')).replace(/[^/]*$/, '') + `www.linkedin.com/jobs/view/${m[1]}` : u; };
function links(all) {
  const jobs = [];
  const seen = new Set();
  let above = [];
  for (const l of all) {
    const found = [...l.matchAll(URL_RE)].map(([u]) => cleanLink(u.replace(/[.,;)\]]+$/, '')));
    if (!found.length) { if (l && !isNoise(l) && !isHeader(l) && !POSTED.test(l)) above.push(l); continue; }
    const words = l.replace(URL_RE, '').trim();
    for (const url of found) {
      if (seen.has(url)) continue;
      seen.add(url);
      const p = words ? splitLine(words) : null;
      const near = above.slice(-3);
      const loc = near.findIndex((x, k) => k > 0 && looksLikeLocation(x));
      const named = p ? { title: p.title, company: p.company, location: p.location } : words ? { title: words, company: '', location: '' }
        : { title: near[0] ?? '', company: near.length > 1 && loc !== 1 ? near[1] : '', location: loc > 0 ? near[loc] : '' };
      jobs.push({ title: clip(named.title), company: clip(named.company), location: clip(named.location), posted: '', url });
    }
    above = [];
  }
  return { jobs, ignored: [] };
}

// A link to this Mac or a home network (localhost, 10.x, 192.168.x, .local) is never a job posting: it is dropped.
const LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[|[^/]*\.(local|internal|lan|home)$)/i;
export const isLocalLink = (u) => { try { return LOCAL.test(new URL(u).hostname); } catch { return true; } };
const safe = (j) => (j.url && isLocalLink(j.url) ? { ...j, url: '' } : j);
const keyOf = (j) => (j.url ? `u:${j.url}` : `t:${j.company.toLowerCase()}|${j.title.toLowerCase()}`);

export function parseJobPaste(text, { max = MAX_PASTE_JOBS } = {}) {
  const raw = String(text ?? '');
  const all = lines(raw);
  const urls = [...new Set((raw.slice(0, MAX_PASTE_CHARS).match(URL_RE) ?? []).map((u) => u.replace(/[.,;)\]]+$/, '')))].filter((u) => !isLocalLink(u));
  const words = all.filter((l) => l && !l.match(URL_RE));
  if (urls.length === 1 && words.length <= 2 && !isLocalLink(urls[0])) return { mode: 'one-link', url: urls[0], jobs: [], extra: [], ignored: [], total: 1 };
  const titled = all.some((l) => doubledTitle(l));
  const found = urls.length >= 2 || (urls.length === 1 && LI_JOB.test(urls[0])) ? links(all) : titled ? blocks(all) : list(all);
  const seen = new Set();
  const jobs = found.jobs.map(safe).filter((j) => (j.title || j.url) && !seen.has(keyOf(j)) && seen.add(keyOf(j)));
  const ignored = found.ignored.slice(0, MAX_IGNORED).map((l) => l.slice(0, 200)); // a short preview, never a whole pasted page
  if (!jobs.length) return { mode: urls.length === 1 ? 'one-link' : 'none', ...(urls.length === 1 ? { url: urls[0] } : {}), jobs: [], extra: [], ignored, total: urls.length === 1 ? 1 : 0 };
  return { mode: 'many', jobs: jobs.slice(0, max), extra: jobs.slice(max), ignored, total: jobs.length };
}
