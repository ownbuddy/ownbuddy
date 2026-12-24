# Letters

Paste a letter (or give a PDF or photo path) and say "I got a letter". The
`letters` skill stores it, explains it in simple English, and adds reminders.

Everything under `data/` is personal and git-ignored.

## Files

- `data/letters/originals/YYYY-MM-DD-sender.md` (or the original PDF or image): the letter as received
- `data/letters/summaries/<id>.md`: the plain English explanation (shown on the letter's page in the app)
- `data/letters/register.md`: one row per letter, then a `## History` list the app keeps

The app's Documents tab (`/letters`) reads and writes the same files: upload or paste a letter there and
Claude explains it in the background, or add one by hand. The web server never serves the originals.

## Register format

| Id | Received | Sender | Subject | Ref no. | Action | Deadline | Status | File | Summary |
|---|---|---|---|---|---|---|---|---|---|
| 2026-12-09-example-finanzamt | 2026-12-09 | Example Finanzamt | Tax notice | 12/345 | Pay 120 EUR | 2027-01-08 | open | originals/2026-12-09-finanzamt.md | summaries/2026-12-09-example-finanzamt.md |

Status: `open`, `done`, `no action`. Id: `<received>-<sender>` in lower case with hyphens, unique (add -2, -3).
Deadline: one date `YYYY-MM-DD` when there is one. A register without the Id and Summary columns still reads;
the app adds them on its first write. A reminder made for a letter has `/letters/<id>` in its Link column.
