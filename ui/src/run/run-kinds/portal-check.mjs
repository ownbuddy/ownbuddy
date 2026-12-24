// Run kind "portal-check": the health check of portals.yml (verify-portals.mjs, no flags). A node run, no Claude.
// It asks each company's job board whether it answers. The result is a list saved as health.json; it proposes nothing.
// build(params, env) -> { program: 'node', key, args, label }. finalize(output, meta) -> { artifacts, proposal } (pure).
import { textOf } from './shared.mjs';

const STATUS = { '✅': 'live', '🟡': 'empty', '❌': 'broken', '➖': 'skipped' };
const LINE = /^\s*(✅|🟡|❌|➖)\s+(.+?)\s+—\s+(.*)$/;

// Pure: the output text to [{ name, status, detail }].
export function parseHealth(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const m = LINE.exec(line);
    if (m) out.push({ name: m[2].trim().slice(0, 120), status: STATUS[m[1]], detail: m[3].trim().slice(0, 300) });
  }
  return out;
}

export const runKind = {
  name: 'portal-check',
  lane: 'scan',
  timeoutMs: 600000,
  build() {
    return { program: 'node', key: 'verifyPortals', args: [], label: 'Check that every job board in your list answers', contacts: ['the public job board of each company in your list'] };
  },
  finalize(output) {
    const companies = parseHealth(textOf(output));
    return { artifacts: { 'health.json': JSON.stringify({ companies }) }, proposal: null };
  },
};
