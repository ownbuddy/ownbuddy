// When the morning task runs by itself: at the chosen hour, and as a catch-up the next time the app starts or the Mac
// wakes, if today's card is missing. One try a day: a run that already started today (even a failed one) is not
// started again; the founder can press Try again on Home. A tick every minute; it never throws.
import { localToday } from '../dates.mjs';
import { KIND, hasCard, readMorning } from './today.mjs';
import { readCare } from '../../../scripts/care/care-state.mjs';

export const startedToday = (runs, day) => runs.filter((r) => r.kind === KIND && r.createdAt && localToday(new Date(r.createdAt)) === day);

export function morningDue({ dataDir, runs, now = new Date() }) {
  const m = readMorning(dataDir);
  if (!m.on || now.getHours() < m.hour) return false;
  const day = localToday(now);
  if (readCare(dataDir).restoredOn === day) return false; // nothing starts by itself on the day files were put back
  return !hasCard(dataDir, day) && startedToday(runs.list(), day).length === 0;
}

// createMorningSchedule({ dataDir, getRuns }). begin() starts the minute tick; tests start it only with begin(true).
export function createMorningSchedule({ dataDir, getRuns, every = 60000 }) {
  let timer = null;
  const tick = (now = new Date()) => {
    try {
      const runs = getRuns();
      if (runs && morningDue({ dataDir, runs, now })) runs.start(KIND, {});
    } catch { /* the schedule must not stop the server */ }
  };
  return {
    tick,
    begin(force = false) {
      if (timer || (process.env.NODE_TEST_CONTEXT && !force)) return;
      tick();
      timer = setInterval(tick, every);
      timer.unref?.();
    },
    close() { if (timer) clearInterval(timer); timer = null; },
  };
}
