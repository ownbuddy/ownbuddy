// Run kind "scan-free": the free scan of public job boards (no AI, no tokens). A node run of scan-ats-full with --dry-run --json.
// The checked flags are --since, --ats and --limit. The word filters are applied to the result in finalize.
// build(params, env) -> { error } or { program: 'node', key, args, label, contacts }. finalize(output, meta) -> { artifacts } (pure).
import { searchedFor } from '../../data/searched-for.mjs';
import { DEFAULT_FILTERS, ATS_LABEL, parseExplorePatch, scannerArgs, readScanOutput } from '../../data/explore.mjs';

const PICK = ['positive', 'negative', 'allow', 'block', 'blockHard', 'alwaysAllow', 'since', 'ats', 'limit'];

export function filtersOf(params = {}) {
  const raw = {};
  for (const k of PICK) if (params[k] !== undefined && params[k] !== '') raw[k] = params[k];
  return parseExplorePatch(raw, DEFAULT_FILTERS);
}

export const runKind = {
  name: 'scan-free',
  lane: 'scan',
  timeoutMs: 4800000,
  build(params = {}) {
    const f = filtersOf(params);
    return {
      program: 'node',
      key: 'scanAtsFull',
      args: scannerArgs({ ats: f.ats, sinceDays: f.sinceDays, limitPerAts: f.limitPerAts }),
      label: `Free scan, last ${f.sinceDays === 1 ? 'day' : `${f.sinceDays} days`}`,
      contacts: f.ats.map((a) => `${ATS_LABEL[a]} job boards`),
    };
  },
  finalize(output, meta = {}) {
    const f = filtersOf(meta.params);
    const r = readScanOutput(output, f);
    if (!r) return { error: 'The scanner returned no readable result.' };
    Object.assign(r.summary, searchedFor(meta.dataDir, f));
    return { artifacts: { 'results.json': JSON.stringify({ kind: 'scan-free', filters: f, ...r }) }, proposal: null };
  },
};
