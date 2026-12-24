---
name: career
description: "Any job-search task in ownbuddy: pasted job URL or job description, evaluate an offer, generate a CV or cover letter, scan portals, tracker, applications, follow-ups, interview prep, outreach. Routes into the job-search module."
model: sonnet
effort: medium
---

The career module is ownbuddy' own copy of job-search, in `job-search/`.

1. `cd job-search` for every command. Its scripts expect that folder as the
   working directory.
2. Read `job-search/CLAUDE.md` (which imports `job-search/AGENTS.md`) and follow
   it exactly: data contract, source-of-truth boundary, untrusted content rules,
   ethical use (never submit an application), verification rules.
3. Use the job-search router skill `job-search/.claude/skills/job-search/SKILL.md`
   to pick the mode for the request, then read that mode file in
   `job-search/modes/`.
4. Anything with a date (interview, follow-up, offer deadline) also goes into
   `{DATA}/reminders.md` with module `career`.
5. Study and practice questions go to the `learn` skill.
