// The weekly backup runs inside the app: due when the local day is 7 days or more after the last good one, or there is
// none. One try a day. A tick every minute, like the morning schedule.
import { dayOf } from '../../../scripts/care/care-state.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export function weeklyDue({ now, on, lastGoodDay, lastTryDay }) {
  const today = dayOf(now);
  if (!on || lastTryDay === today) return false;
  if (!DAY.test(lastGoodDay ?? '') || lastGoodDay > today) return true; // never, or the clock was set back
  return addDays(lastGoodDay, 7) <= today;
}

// The day of the next weekly backup, or null when it is off.
export function weeklyNext({ now, on, lastGoodDay, lastTryDay }) {
  if (!on) return null;
  const today = dayOf(now);
  if (weeklyDue({ now, on, lastGoodDay, lastTryDay })) return today;
  if (!DAY.test(lastGoodDay ?? '') || lastGoodDay > today || addDays(lastGoodDay, 7) <= today) return addDays(today, 1);
  return addDays(lastGoodDay, 7);
}

// begin() starts the minute tick; while tests run only begin(true), and only with a made-up backup place.
export function createWeeklySchedule({ tick, every = 60000 }) {
  let timer = null;
  const safe = () => { Promise.resolve().then(tick).catch(() => { /* the schedule must not stop the server */ }); };
  return {
    begin(force = false) {
      if (timer || (process.env.NODE_TEST_CONTEXT && !(force && process.env.OWNBUDDY_BACKUP_DIR))) return;
      safe();
      timer = setInterval(safe, every);
      timer.unref?.();
    },
    close() { if (timer) clearInterval(timer); timer = null; },
    get running() { return !!timer; },
  };
}
