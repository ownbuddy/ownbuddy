// Shared list helper: query reading, sorting, paging. Pure functions, no I/O.
// Every list page (Pipeline, Inbox) uses the same query names:
// q (search), sort, dir (asc or desc), page (1 based) and size (25, 50 or 100).

export const PAGE_SIZES = [25, 50, 100];
export const DEFAULT_SIZE = 50;
export const MAX_QUERY = 100;

// Pick the first value when a name is repeated. Accepts a URLSearchParams or a
// plain object.
function get(query, name) {
  if (query && typeof query.get === 'function') return query.get(name);
  const v = query ? query[name] : undefined;
  return Array.isArray(v) ? v[0] : v ?? null;
}

// parseListQuery(query, { sorts, defaultSort, defaultDir })
// sorts is the list of column keys this page allows. Unknown values fall back
// to the defaults and a short plain note is added to notes.
export function parseListQuery(query, { sorts = [], defaultSort = null, defaultDir = 'asc' } = {}) {
  const notes = [];
  let q = get(query, 'q');
  q = q === null ? '' : String(q).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (q.length > MAX_QUERY) { q = q.slice(0, MAX_QUERY); notes.push(`The search was cut to ${MAX_QUERY} characters.`); }

  let sort = defaultSort;
  const rawSort = get(query, 'sort');
  if (rawSort !== null && rawSort !== '') {
    if (sorts.includes(rawSort)) sort = rawSort;
    else notes.push('That sort column is not known, so the default order is shown.');
  }

  let dir = defaultDir;
  const rawDir = get(query, 'dir');
  if (rawDir !== null && rawDir !== '') {
    if (rawDir === 'asc' || rawDir === 'desc') dir = rawDir;
    else notes.push('That sort direction is not known, so the default is used.');
  }

  let size = DEFAULT_SIZE;
  const rawSize = get(query, 'size');
  if (rawSize !== null && rawSize !== '') {
    const n = /^\d{1,6}$/.test(String(rawSize)) ? Number(rawSize) : NaN;
    if (PAGE_SIZES.includes(n)) size = n;
    else notes.push(`The page size must be ${PAGE_SIZES.join(', ')}, so ${DEFAULT_SIZE} is used.`);
  }

  let page = 1;
  const rawPage = get(query, 'page');
  if (rawPage !== null && rawPage !== '') {
    const n = /^\d{1,9}$/.test(String(rawPage)) ? Number(rawPage) : NaN;
    if (n >= 1) page = n;
    else notes.push('That page number is not valid, so the first page is shown.');
  }
  return { q, sort, dir, page, size, notes };
}

// Plain, case insensitive substring match over the given fields.
export function matchesText(q, fields) {
  if (!q) return true;
  const needle = q.toLowerCase();
  return fields.some((f) => f !== null && f !== undefined && String(f).toLowerCase().includes(needle));
}

// sortRows(rows, getValue, dir): returns a new array. Numbers sort as numbers,
// anything else as text (case insensitive, numbers inside text in natural
// order). Empty values (null, undefined, '', NaN) always go last, in both
// directions. The sort is stable.
export function sortRows(rows, getValue, dir = 'asc') {
  const sign = dir === 'desc' ? -1 : 1;
  const isEmpty = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  return rows
    .map((row, i) => ({ row, i, v: getValue(row) }))
    .sort((a, b) => {
      const ae = isEmpty(a.v); const be = isEmpty(b.v);
      if (ae || be) return ae && be ? a.i - b.i : ae ? 1 : -1;
      let c;
      if (typeof a.v === 'number' && typeof b.v === 'number') c = a.v - b.v;
      else c = collator.compare(String(a.v), String(b.v));
      return c !== 0 ? sign * c : a.i - b.i;
    })
    .map((x) => x.row);
}

// paginate(items, page, size): a page past the end becomes the last page and
// "clamped" is true. size must be 25, 50 or 100, else 50. An empty list gives
// page 1 of 1, from 0 to 0.
export function paginate(items, page = 1, size = DEFAULT_SIZE) {
  const s = PAGE_SIZES.includes(size) ? size : DEFAULT_SIZE;
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / s));
  const wanted = Number.isInteger(page) && page >= 1 ? page : 1;
  const p = Math.min(wanted, pages);
  const start = (p - 1) * s;
  const slice = items.slice(start, start + s);
  return {
    items: slice,
    page: p,
    pages,
    size: s,
    total,
    from: total === 0 ? 0 : start + 1,
    to: start + slice.length,
    clamped: p !== wanted,
  };
}

// buildQuery(query, changes): a query string (with a leading "?", or "" when
// empty) from a plain object or URLSearchParams, with changes applied. A change
// of null, undefined or '' removes the name. Array values repeat the name.
// The result is URL encoded; escape it again when it goes into an attribute
// (the html`` helper does that).
export function buildQuery(query = {}, changes = {}) {
  const out = new URLSearchParams();
  const entries = query && typeof query.entries === 'function' && !(query instanceof Map) && typeof query.get === 'function'
    ? [...new Set([...query.keys()])].map((k) => [k, query.getAll(k)])
    : Object.entries(query ?? {});
  for (const [k, v] of entries) {
    if (k in changes) continue;
    for (const x of Array.isArray(v) ? v : [v]) if (x !== null && x !== undefined && x !== '') out.append(k, String(x));
  }
  for (const [k, v] of Object.entries(changes)) {
    for (const x of Array.isArray(v) ? v : [v]) if (x !== null && x !== undefined && x !== '') out.append(k, String(x));
  }
  const s = out.toString();
  return s ? `?${s}` : '';
}
