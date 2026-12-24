// Cost estimate for a future run, from the founder's own recent finished runs of that kind.
const MAX_SAMPLES = 10;
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

function median(values) {
  if (values.length === 0) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// runs: run records (meta) with kind, status, cost { tokens, usd }, startedAt, ai. Returns {} when there is no sample.
// Only runs of one AI are counted; a run without a saved AI is from before there was a choice, so it was Claude.
export function estimateRunCost(runs, kind, count = 1, ai = 'claude') {
  const n = Number.isSafeInteger(count) && count > 0 ? count : 1;
  const samples = (Array.isArray(runs) ? runs : [])
    .filter((r) => r?.kind === kind && r?.status === 'done' && (r.ai ?? 'claude') === ai && positive(r?.cost?.tokens))
    .sort((a, b) => String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')))
    .slice(0, MAX_SAMPLES);
  const tokens = median(samples.map((r) => r.cost.tokens));
  const usd = median(samples.map((r) => r.cost.usd).filter(positive));
  if (tokens === undefined) return {};
  return { tokens: Math.round(tokens * n), ...(usd === undefined ? {} : { usd: Number((usd * n).toFixed(2)) }), samples: samples.length };
}

export function formatTokenCount(tokens) {
  if (!positive(tokens)) return '';
  if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(1)}M`;
  if (tokens >= 1e3) return `${Math.round(tokens / 1e3)}k`;
  return String(Math.round(tokens));
}

export function formatRunCostEstimate(estimate, fallback = 'uses your Claude plan') {
  if (!positive(estimate?.tokens)) return fallback;
  const usd = positive(estimate?.usd) ? `, about $${estimate.usd.toFixed(2)}` : '';
  return `about ${formatTokenCount(estimate.tokens)} tokens${usd}`;
}

export const requiresBatchSpendConfirmation = (count) => Number.isFinite(count) && count > 1;

// Estimated US dollars for `count` runs of a kind, from the founder's own finished runs; fallbackUsd when there is no sample.
// The assistant uses this for its "Score N" total instead of a fixed number.
export function estimateUsd(runs, kind, count = 1, fallbackUsd = 0.5, ai = 'claude') {
  const e = estimateRunCost(runs, kind, count, ai);
  return positive(e.usd) ? e.usd : Number((fallbackUsd * (Number.isSafeInteger(count) && count > 0 ? count : 1)).toFixed(2));
}
