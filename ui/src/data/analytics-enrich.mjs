// Tracker rows to the rows the analytics numbers read (copy of the old dashboard's analytics-data.ts, types stripped).
// The report text is read by the caller and passed in; no file is read here.

const MONEY = /(?:[$€£¥₹₺₩]|USD|EUR|GBP|PLN|CHF|SGD|AUD|CAD)?\s*(\d[\d,]*(?:\.\d+)?)\s*([KkMmBb])?(?![A-Za-z])(?:\s*[-–]\s*(?:[$€£¥₹₺₩]|USD|EUR|GBP|PLN|CHF|SGD|AUD|CAD)?\s*(\d[\d,]*(?:\.\d+)?)\s*([KkMmBb])?(?![A-Za-z]))?/g;
// Pay is read per currency and never mixed. The sign or code stands in the amount or right after it.
const CURRENCIES = { USD: [/\$|\bUSD\b/i, /^\s*USD\b/i], EUR: [/€|\bEUR\b/i, /^\s*(?:€|EUR\b|euros?\b)/i], GBP: [/£|\bGBP\b/i, /^\s*(?:£|GBP\b)/i] };
const OTHER = /(?:¥|₹|₺|₩|\b(?:PLN|CHF|SGD|AUD|CAD)\b)/i;

// More than this a year is a company's money (sales, funding), not pay.
const MOST_PAY = 2e6;
// Less than this is pay by the hour or the month, a bonus or a fee, not a year's pay.
const LEAST_PAY = 1e4;

function scalar(source, key) {
  const match = source.match(new RegExp(`^${key}:\\s*(.+)$`, 'im'));
  return match ? match[1].trim().replace(/^['"]|['"]$/g, '').replace(/^null$/i, '') : '';
}
function moneyNumber(value, suffix = '') {
  const text = String(value);
  const numeric = Number((suffix ? text : text.replace(/^(\d{1,3})\.(\d{3})$/, '$1$2')).replace(/,/g, '')); // 75.000 is how German jobs write 75,000
  if (!Number.isFinite(numeric)) return 0;
  const s = suffix.toLowerCase();
  return s === 'k' ? numeric * 1e3 : s === 'm' ? numeric * 1e6 : s === 'b' ? numeric * 1e9 : numeric;
}
// The highest pay a year the text names in one currency.
function highestMoney(text, currency) {
  const [inside, behind] = CURRENCIES[currency];
  const others = Object.entries(CURRENCIES).filter(([k]) => k !== currency).map(([, v]) => v[0]);
  let highest = 0;
  let source = '';
  for (const match of text.matchAll(MONEY)) {
    const at = match.index ?? 0;
    const after = text.slice(at + match[0].length, at + match[0].length + 16);
    if (!inside.test(match[0]) && !behind.test(after)) continue;
    if (OTHER.test(match[0]) || OTHER.test(text.slice(Math.max(0, at - 4), at)) || others.some((o) => o.test(match[0]))) continue;
    if (/^\s*(?:valuation|(?:total\s+)?raised|series\s|round\b|floor\b|minimum\b|funding|revenue|turnover|ARR\b|MRR\b|bonus\b)/i.test(after)) continue;
    if (/\b(?:bonus|raised|revenue|funding)(?: of)?:?\s*$/i.test(text.slice(Math.max(0, at - 16), at))) continue;
    const value = Math.max(moneyNumber(match[1], match[2]), moneyNumber(match[3] ?? '0', match[4] ?? ''));
    if (value > MOST_PAY || value < LEAST_PAY) continue;
    if (value > highest) {
      highest = value;
      const context = text.slice(Math.max(0, at - 24), Math.min(text.length, at + match[0].length + 40)).toLowerCase();
      source = /posted/.test(context) ? 'POSTED' : /\best\b|estimate|market/.test(context) ? 'est' : '';
    }
  }
  return { value: highest, source };
}
function normalizeWorkMode(text) {
  const value = text.toLowerCase();
  if (value.includes('hybrid')) return 'Hybrid';
  if (value.includes('remote') && (value.includes('flex') || value.includes('remote-first') || value.includes('remote first'))) return 'RemoteFlex';
  if (value.includes('remote')) return 'Remote';
  if (value.includes('onsite') || value.includes('on-site') || value.includes('in-office')) return 'Full';
  return '';
}
const CITIES = /\b(Porto|Lisbon|London|Berlin|Munich|München|Hamburg|Frankfurt|Cologne|Düsseldorf|Dusseldorf|Stuttgart|Zurich|Zürich|Geneva|Basel|Dublin|Amsterdam|Rotterdam|Utrecht|Paris|Lyon|Madrid|Barcelona|Stockholm|Copenhagen|Oslo|Helsinki|Milan|Rome|Vienna|Brussels|Warsaw|Prague|Budapest|Bucharest|Athens|Bengaluru|Bangalore|Singapore|Sydney|Toronto|Vancouver|Tel Aviv|Kuala Lumpur)\b/i;
function fallbackLocation(text) {
  const cityState = text.match(/\b([A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,2}),\s*(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/);
  if (cityState?.[1] && !(cityState[1].length <= 3 && cityState[1] === cityState[1].toUpperCase())) return cityState[1];
  return text.match(CITIES)?.[1] ?? '';
}
function reportArchetype(content) {
  const machine = content.match(/##\s+Machine Summary[\s\S]*?```(?:yaml)?\s*([\s\S]*?)```/i)?.[1] ?? content;
  const table = content.match(/\*\*(?:Archetype detected|Archetype)\*\*\s*\|\s*([^|\n]+)/i)?.[1]?.replace(/\*+/g, '').trim() ?? '';
  return scalar(machine, 'archetype_primary') || scalar(machine, 'archetype') || table;
}

// One tracker row (from readTracker) plus its report text (or '') in the shape the metrics read.
export function enrichAnalyticsApplication(row, reportContent = '') {
  const notes = row.notes ?? '';
  const pays = Object.fromEntries(Object.keys(CURRENCIES).map((c) => [c, highestMoney(notes, c)]).filter(([, p]) => p.value));
  return {
    n: row.num, status: row.status, score: row.score ?? row.scoreText, date: row.date, role: row.role, company: row.company, notes,
    archetype: reportArchetype(reportContent),
    location: fallbackLocation(notes),
    workMode: normalizeWorkMode(`${row.role} ${notes}`),
    pays,
  };
}
