---
name: reminders
description: The single reminder list for ownbuddy. Use when the founder asks "what's due", "anything today", "remind me to", "what do I have this week", marks something done, or at the start of a new day. Covers letters, bills, birthdays, career follow-ups, interviews and study reviews.
model: haiku
effort: low
---

The list is `{DATA}/reminders.md` (the git-ignored data folder inside the repo). Format is in its header.

## Check what is due

1. Read `{DATA}/reminders.md` and `{DATA}/people/people.md`.
2. Roll birthdays forward: every person with a birthday in the next 14 days
   needs a line (7 days before, and on the day). Add missing ones.
3. Show at most:
   - **Overdue** (red flag)
   - **Today**
   - **Next 7 days**
   Each line: date, what, module. Nothing else unless asked.
4. If the career module may have follow-ups due, run
   `cd job-search && node followup-cadence.mjs` when that script exists, and add
   what it reports.

## Add

"Remind me to X on Y": add a row with status `open`. Convert relative dates
("next Friday") to an absolute date and say which date you used.

## Done or snooze

Mark `done` with today's date, or move the date and add `snoozed` to the note.
Never delete rows; done rows move to the "Done" section at the bottom.

## At the start of a session

If the founder has not checked today, show only overdue and today in at most
three lines, then continue with what they asked.
