// The stops of the Journey line in My jobs. Every tracker row sits at exactly one stop, so the counts add up to all rows.
// Read only. "ready" is the set of row numbers whose one click job has filled the form and waits for the person's Submit.
export const STOPS = Object.freeze(['decide', 'ready', 'applied', 'replied', 'interview', 'offer', 'ended']);
export const OTHER = 'other'; // a status the app does not know

const STOP_OF = {
  evaluated: 'decide', speculative: 'applied', applied: 'applied', responded: 'replied', assessment: 'replied',
  interview: 'interview', offer: 'offer', hired: 'offer', rejected: 'ended', discarded: 'ended', skip: 'ended',
};
const keyOf = (status) => String(status ?? '').trim().toLowerCase();
const numbered = (r) => r.num !== null && r.num !== undefined;

export function stageOf(row, ready = new Set()) {
  const stop = Object.hasOwn(STOP_OF, keyOf(row.status)) ? STOP_OF[keyOf(row.status)] : OTHER;
  return stop === 'decide' && numbered(row) && !row.dup && ready.has(row.num) ? 'ready' : stop;
}

// The numbers of the rows that are ready to send, from the one click jobs.
export const readyNums = (jobs) => new Set((jobs ?? []).filter((j) => j?.status === 'filled').map((j) => Number(j.n)).filter((n) => Number.isInteger(n) && n > 0));

// { counts: { <stop>: n, other: n }, total, unnumbered }
export function journey(rows, ready = new Set()) {
  const counts = Object.fromEntries([...STOPS, OTHER].map((k) => [k, 0]));
  let unnumbered = 0;
  for (const r of rows) {
    counts[stageOf(r, ready)] += 1;
    if (!numbered(r)) unnumbered += 1;
  }
  return { counts, total: rows.length, unnumbered };
}
