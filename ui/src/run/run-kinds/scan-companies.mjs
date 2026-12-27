// Run kind "scan-companies": the free search of the companies on the person's own list (no AI, no tokens). A node run of
// scan.mjs with fixed flags: --dry-run writes nothing, so a job is added only by an Add button. Nothing comes from the request.
import { readScanOutput, parseScanJsonStdout } from '../../data/explore.mjs';
import { searchedFor } from '../../data/searched-for.mjs';
import { careerFile } from '../../files.mjs';

// scan.mjs also starts the person's own scripts ("parser:" in the list) and the add-ons they switched on, which --dry-run
// does not hold back. A text check that rather says it once too often; a file that cannot be read counts as yes.
const live = (text) => String(text ?? '').split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
function startsMore(dataDir) {
  try {
    return /(^|[\s{,"'])parser["']?\s*:/m.test(live(careerFile(dataDir, 'portals.yml')))
      || /enabled["']?\s*:\s*[^\s#]*true/i.test(live(careerFile(dataDir, 'config/plugins.yml')));
  } catch { return true; }
}
const MORE = ' Your list also starts your own scripts or add-ons. They can contact other sites, write files or cost money.';

export const runKind = {
  name: 'scan-companies',
  lane: 'scan',
  timeoutMs: 1200000,
  // scan.mjs answers 2 when even one company could not be read, which is normal with a long list.
  okCodes: [0, 2],
  failMessage: () => 'The search stopped with an error. Check your job boards list.',
  build(params = {}, env = {}) {
    if (!careerFile(env.dataDir, 'portals.yml')) return { error: 'Make your job boards list first, on Find jobs.' };
    return {
      program: 'node',
      key: 'scanCompanies',
      args: ['--dry-run', '--json'],
      label: 'Search your companies',
      contacts: ['the job pages of the companies on your list (their own sites and job sites such as Greenhouse, Ashby and Lever)'],
      writes: `No AI is used. Nothing is added until you press Add.${startsMore(env.dataDir) ? MORE : ''}`,
    };
  },
  finalize(output, meta = {}) {
    const j = parseScanJsonStdout(output);
    if (j?.version !== 'jobsearch.scan.receipt@1') return { error: 'The search returned no readable result.' };
    const r = readScanOutput(JSON.stringify({ offers: (j.offers ?? []).map((o) => ({ ...o, source: String(o?.source ?? '').replace(/-api$/, '') })) }));
    // A company whose own script failed but was read another way was reached.
    const failed = new Set((j.errors ?? []).filter((e) => !String(e?.error).includes('used API fallback')).map((e) => e?.company)).size;
    const companies = Number(j.scanned) || 0;
    if (failed && failed >= companies && !j.found && !r.offers.length) return { error: 'None of the companies on your list could be reached. Check your internet connection and try again.' };
    const summary = { found: r.offers.length, shown: r.offers.length, companies, unreachable: failed, skipped: Number(j.skipped) || 0, ...(Number(j.offers_total) > r.offers.length ? { total: Number(j.offers_total) } : {}), ...searchedFor(meta.dataDir) };
    return { artifacts: { 'results.json': JSON.stringify({ kind: 'scan-companies', offers: r.offers, summary }) }, proposal: null };
  },
};
