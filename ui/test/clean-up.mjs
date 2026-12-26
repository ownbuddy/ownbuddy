// Runs every cleanup step of a test file, in the given order, also when one fails. A stopped run may still write a file
// while its folder is removed: then the step waits a moment and tries again. Before this, one such failure skipped the
// other steps, and the servers left open kept the test program alive until GitHub stopped it after 10 minutes.
const BUSY = new Set(['ENOTEMPTY', 'EBUSY', 'EPERM']);

export async function cleanUp(steps, { tries = 40, waitMs = 50 } = {}) {
  const failed = [];
  for (const step of steps) {
    for (let n = 1; ; n += 1) {
      try { await step(); break; } catch (e) {
        if (!BUSY.has(e?.code) || n >= tries) { failed.push(e); break; }
        await new Promise((ok) => setTimeout(ok, waitMs));
      }
    }
  }
  if (failed.length) throw failed[0];
}
