# People

Tell Claude about birthdays, gift ideas and people to keep in touch with, in the
Friends & family tab or with the `people` skill. Both keep the list and add
birthday reminders.

`data/people/people.md` is personal and git-ignored.

## Format

| Id | Name | Relation | Birthday | Keep in touch | Phone | Notes | Gift ideas | Last contact | Snoozed until |
|---|---|---|---|---|---|---|---|---|---|
| example-person | Example Person | Friend | 14 March | every month | | likes hiking | book on Alps; scarf (given 2025-12-20) | 2026-11-30 | |

- Id: lower case letters, digits and hyphens. The app makes it from the name.
- Relation: Friend, Family or Work.
- Birthday: day and month; add the year only when known.
- Keep in touch: none, every 2 weeks, every month or every 3 months. The person
  shows under "Time to reach out" when the last contact is longer ago.
- Gift ideas: separated by `;`. A given idea ends with `(given YYYY-MM-DD)`.
- Snoozed until: a date; until then the person does not show under "Time to reach out".

The older six-column table (Name, Relation, Birthday, Notes, Gift ideas, Last
contact) still reads; the app writes the full table the first time it saves.

## Timeline

Each person can have `data/people/<id>.md` with the contacts, newest first:

```markdown
# Example Person

## Timeline

- 2026-11-30 call: Talked about the trip
```

How is one of call, message, met or note.
