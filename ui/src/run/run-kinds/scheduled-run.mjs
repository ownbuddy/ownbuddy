// Run kind "scheduled-run": run one scheduled scan now (Run now). The runner scans the public job boards and adds new roles to the Pending list.
// build(params, env) -> { error } or { program: 'node', key: 'scheduledRunner', args, label, contacts }. finalize(output) -> { artifacts }.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const runKind = {
  name: 'scheduled-run',
  lane: 'scan',
  timeoutMs: 4800000,
  // params: { id } (the id of a scheduled scan)
  build(params = {}) {
    const id = String(params.id ?? '');
    if (!UUID.test(id)) return { error: 'That scheduled scan is not known' };
    return {
      program: 'node', key: 'scheduledRunner', args: ['--job', id], label: 'Scheduled scan, run now',
      writes: 'It adds the new roles it finds to your Inbox, and saves the time of this run on the scheduled scan.',
      contacts: ['Greenhouse, Lever, Ashby and Workday job boards'],
    };
  },
  finalize(output) {
    let result = null;
    for (const line of String(output ?? '').split(/\r?\n/)) {
      try { const j = JSON.parse(line); if (j && typeof j === 'object') result = j; } catch { /* not the answer line */ }
    }
    if (!result) return { error: 'The runner printed no readable result.' };
    return { artifacts: { 'results.json': JSON.stringify({ kind: 'scheduled-run', offers: [], summary: { status: String(result.status ?? ''), found: Number(result.rolesFound) || 0, message: String(result.message ?? '').slice(0, 300) } }) }, proposal: null };
  },
};
