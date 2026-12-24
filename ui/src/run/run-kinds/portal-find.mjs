// Run kind "portal-find": look for the job board of one company (verify-portals.mjs --add <name>). A node run, no Claude.
// When a board answers, the result is a proposal for the confirmed change portalsSetUrl; nothing is written before the founder confirms.
// params: { name } (a company that is in portals.yml). The suggested address is built from the vendor and slug the script printed.
import { textOf } from './shared.mjs';
import { cleanText } from '../kinds/common.mjs';

// The addresses are only proposed as text for portals.yml and shown to the founder. Nothing here opens them.
const HOSTS = { greenhouse: 'job-boards.greenhouse.io', ashby: 'jobs.ashbyhq.com', lever: 'jobs.lever.co' };
const board = (ats, slug) => ['https:', '', HOSTS[ats], slug].join('/');
const SUGGESTED = /^Suggested: careers_url for (greenhouse|ashby|lever) → slug '([a-z0-9][a-z0-9-]{0,80})'/m;

// Pure: { url } for a suggestion in the script output, or null.
export function parseSuggestion(text) {
  const m = SUGGESTED.exec(String(text ?? ''));
  return m ? { ats: m[1], slug: m[2], url: board(m[1], m[2]) } : null;
}

export const runKind = {
  name: 'portal-find',
  lane: 'scan',
  timeoutMs: 180000,
  build(params) {
    const name = cleanText(params?.name, 120);
    if (!name) return { error: 'Name the company first' };
    if (name.startsWith('-')) return { error: 'The company name may not start with a dash' };
    return { program: 'node', key: 'verifyPortals', args: ['--add', { value: name }], label: `Look for the job board of ${name}`, contacts: ['boards-api.greenhouse.io', 'api.ashbyhq.com', 'api.lever.co'] };
  },
  finalize(output, meta = {}) {
    const found = parseSuggestion(textOf(output));
    const name = cleanText(meta.params?.name, 120);
    if (!found || !name) return { artifacts: { 'found.json': JSON.stringify({ found: false }) }, proposal: null, message: 'No job board was found for this name.' };
    return {
      artifacts: { 'found.json': JSON.stringify({ found: true, ...found }) },
      proposal: {
        title: `Use ${found.url} for ${name}`,
        sentence: `Change the careers address of ${name} to ${found.url}. A copy of the old job boards list is kept.`,
        steps: [{ kind: 'portalsSetUrl', params: { name, url: found.url } }],
      },
    };
  },
};
