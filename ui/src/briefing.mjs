// The one line daily briefing on Home and Today, built only from numbers the page already has.
// Example: "2 follow-ups due, 1 interview on Saturday, no reminder overdue."
import { daysBetween, weekdayName } from './dates.mjs';
import { plural } from './text.mjs';

// When an interview happens, in words: today, tomorrow, a weekday within the week, otherwise the date.
function whenWords(date, today) {
  const n = daysBetween(today, date);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n !== null && n > 1 && n < 7) return `on ${weekdayName(date)}`;
  return `on ${date}`;
}

// input: { today, overdue (reminders, null when not known), dueToday (reminders), followUps (null when unknown),
// interviews ([{ date }], soonest first), decisions (applications waiting for you, null when not shown) }
export function briefing({ today, overdue = null, dueToday = 0, followUps = null, interviews = [], decisions = null } = {}) {
  const parts = [];
  if (followUps) parts.push(`${plural(followUps, 'follow-up')} due`);
  if (interviews.length === 1) parts.push(`1 interview ${whenWords(interviews[0].date, today)}`);
  else if (interviews.length > 1) parts.push(`${interviews.length} interviews, the next ${whenWords(interviews[0].date, today)}`);
  if (decisions) parts.push(`${plural(decisions, 'application')} waiting for your decision`);
  if (dueToday) parts.push(`${plural(dueToday, 'reminder')} due today`);
  if (overdue) parts.unshift(`${plural(overdue, 'reminder')} overdue`); // the most pressing thing first
  else if (overdue === 0 && parts.length > 0) parts.push(followUps ? 'no reminder overdue' : 'nothing overdue'); // "nothing" would deny the late check-ins
  if (parts.length === 0) return 'Nothing needs you today.';
  const line = parts.join(', ');
  return `${line[0].toUpperCase()}${line.slice(1)}.`;
}
