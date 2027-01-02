// Run kind "morning-brief": writes today's Today card for Home from local files only (ui/tools/morning-brief.mjs).
// No network and no Claude. Started by the morning schedule, its catch-up, or Refresh now on Home.
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const runKind = {
  name: 'morning-brief',
  lane: 'render',
  timeoutMs: 60000,
  build(_params, env) {
    const day = String(env?.today ?? '');
    if (!DAY.test(day)) return { error: 'Today is not known, so the card could not be written.' };
    return {
      program: 'node', key: 'morningBrief', args: ['--today', day], label: "Write today's card",
      writes: "It writes today's card into the today folder of your data. It reads only files on this computer.",
      contacts: ['none'],
    };
  },
  finalize(output) {
    let r = null;
    for (const line of String(output ?? '').split(/\r?\n/)) {
      try { const j = JSON.parse(line); if (j && typeof j === 'object') r = j; } catch { /* not the answer line */ }
    }
    if (!r || r.ok !== true) return { error: 'The card was not written.' };
    return { message: `Today's card is written. ${String(r.summary ?? '').slice(0, 300)}`.trim() };
  },
};
