# ownbuddy UI

A small web page view of ownbuddy. UI means user interface, the screen you look at.
It shows your reminders, career, learning, letters, expenses and people in a
browser, so you do not have to open the files one by one.

The app has no packages of its own. It needs Node, and `npm install` in the ownbuddy folder installs what the job search part uses.

## Start

From the ownbuddy folder:

```bash
npm run ui
```

Then open http://localhost:3100 in your browser.

To use another port, set PORT:

```bash
PORT=3200 npm run ui
```

Then open http://localhost:3200 instead. A port is just a number that
tells the browser which program to talk to.

The default port is 3100.

## Stop

Press Ctrl+C in the terminal where it runs.

## On your iPhone (Beta, Mac only)

You can open your Ownbuddy on your iPhone. It is off until you turn it on in
Settings, under "Ownbuddy on your iPhone". Your files stay on the Mac. The
iPhone only shows them, so the Mac must be on and awake.

- It uses Tailscale, a free program from another company. You install it on
  the Mac and on the iPhone and sign in on both with the same account.
  Ownbuddy does not install it for you.
- The Tailscale company learns your sign-in email and the names of your
  devices.
- Your Mac's Tailscale name and your network's name go on a public list of
  certificates and cannot be taken off again. If the Mac's name holds your own
  name, change it in Tailscale first. Ownbuddy shows you the address and asks
  before it goes on.
- Ownbuddy never opens it to the whole internet. A phone gets in only after
  you say yes on the Mac.
- A lost phone: remove it in Settings on the Mac.
- The connection stays on when Ownbuddy is closed. If other people have an
  account on this Mac, or before you delete Ownbuddy, turn phone access off
  first.

## Safe by design

- **Changes only when you press a button.** Opening a page changes no file of
  yours. What Claude suggests is saved only after you say so, and changes to
  your job tracker and profile are shown on a confirmation page first.
- **This computer only, unless you connect your iPhone.** It listens on
  127.0.0.1, which means only this computer. Other devices on your network
  cannot reach it. It also answers only to the names `localhost` and
  `127.0.0.1`. Any other name gets "403 Forbidden". The one exception is
  phone access, below, which is off until you turn it on.
- **Your files stay here.** There is no Ownbuddy server or login, and the pages
  load no outside fonts or scripts. Some things do use the internet: Claude
  (what it reads is sent to Anthropic), the other AI you choose (below), job boards and job pages, exchange
  rates, the check for a new version, and one-time downloads of tools.
- **Light by default.** The toggle in the page switches to dark. The browser
  remembers your choice.
- **Big files are skipped.** A file over 5 MB is not shown. The page says
  "This file is too big to show (over 5 MB)" and names the file. The rest of
  the page still works. This holds for `follow-ups.md` and
  `active-interviews.md` too: the Career pages show the note in the parts that
  use them and draw the rest. A coding fault (not a big file) gives a plain
  error page with status 500.
- **Interviews.** Two entries for the same company and day are one interview
  unless their application numbers differ. Then both are shown.

### Security headers

Every answer carries headers, which are small instructions to the browser.
In plain words they say:

- Load only things that come from this same page. No outside scripts, styles,
  images or fonts (Content-Security-Policy).
- A form may send only back to this page, and no other page may frame this
  one (form-action, frame-ancestors, X-Frame-Options).
- Trust the file type the server states (X-Content-Type-Options).
- Do not tell other sites where you came from (Referrer-Policy).
- Do not keep a copy of the page in the cache (Cache-Control: no-store).
- Share nothing with pages from other origins
  (Cross-Origin-Resource-Policy and Cross-Origin-Opener-Policy).

## Other AIs

Claude does every task unless you choose another AI in Settings, AI. Another AI gets text only and does the tasks of six parts:
Notes, Documents, Reminders, Study notes, Friends & family and Expenses. Job hunt always uses Claude.

- **Codex, Beta** (Mac only). The text goes to OpenAI.
- **GitHub Copilot, Beta** (Mac only; elsewhere the row says "Mac only"). The text goes to GitHub. It runs inside the macOS
  block, without tools, and everything it writes is removed after each run. Its sign in is an unencrypted file,
  `~/Library/Application Support/Ownbuddy/copilot/config.json`, and it allows much more than Copilot: read the page before
  the sign in. The lock tests, run by hand without an account: `node ui/test/tools/copilot-locks.mjs`.
- **Ollama, Beta.** The text stays on this computer.
- Gemini is under development.

## Phone layout

On a narrow screen the menu wraps onto lines and tables turn into cards. Each
row becomes one card, with the column name beside each value. Nothing needs
sideways scrolling.

## Where the data comes from

`{DATA}` is the data folder. It is `OWNBUDDY_DATA_DIR` if you set that,
otherwise the `data/` folder inside this repo (git-ignored). Files that do not exist yet
show a friendly "nothing here yet" message. Nothing breaks.

| Page | Reads |
|---|---|
| Home | `{DATA}/reminders.md`, plus `project/founder-inbox.md`, `project/status.md` and `project/PROJECT-MAP.md` in the repo |
| Career | `{DATA}/career/` (see below) |
| Study notes | `{DATA}/learning/` (see below) |
| Documents | `{DATA}/letters/register.md` |
| Reminders | `{DATA}/reminders.md` |
| Expenses | `{DATA}/expenses/transactions.csv` and `recurring.md` |
| Friends & family | `{DATA}/people/people.md` |
| Project | Repo files (see below) |

More detail:

- **Career.** Reads only the career folder inside the data folder. It
  reads `applications.md`, `active-interviews.md` and `follow-ups.md`, each in
  `career/data/` or else in `career/`, and the files in `career/reports/`.
  The UI works out almost everything itself. Buttons that change something or
  ask Claude start the career scripts or Claude.
- **Learn.** Reads `learning/index.md` and lists the files in
  `learning/topics/` and `learning/questions/`.
- **Project.** Reads `project/status.md`, `project/founder-inbox.md`, `project/decisions.md`,
  `project/PROJECT-MAP.md` and the files in `project/team-log/`. The `project/` folder is the
  founder's private notes repo and is git-ignored. If it is missing, the Project tab is hidden,
  `/project` is not found and Home shows no project sections. `OWNBUDDY_PROJECT_DIR` moves the folder.

## Two looks

The app has a new look (the default) and the classic look. The choice is saved as `look` in
`{DATA}/ui-state/settings.json`: only a saved `classic` keeps the classic look. To go back, open
Settings, "New look", and press "Go back to the classic look". Addresses are the same in both looks.

- In tests, `startApp({ look })` picks the look: left out means `classic`, `'route'` asks for the new
  look, and `null` lets the saved choice count.
- The new look gives some words new names. `src/look/theirs.mjs` keeps that away from what a person
  or Claude wrote: every plain value in a page is left exactly as written. A word of the app itself
  that is passed as a value needs `app()` (from `src/html.mjs`), or it keeps the classic name.

## Career pages

The names below are those of the new look, with the classic name in brackets. The details describe
the classic pages; the new look arranges the same data differently.

- **Next up** (Today) (`/career`). Counts of applications, active ones, interviews
  in the next 14 days, follow-ups due and the average score. Then the
  pipeline by status, rough progress (replies, interviews, offers, worked out
  from the current status only), interviews, follow-ups due, recent activity
  from the last 30 days (at most 15 rows), a score spread and the latest
  reports (the newest 10 by the date in the file name). Only the report files
  that are needed are opened. Warning lines can show above the summary (see
  "Warning lines" below).
- **My jobs** (Pipeline) (`/career/applications`). The list of every application you
  track. "My jobs" is the name of the page; the address stays
  `/career/applications`. It has:
  - **Tabs.** One tab per status (Applied, Interview and so on), each with a
    count, and an "All" tab. Statuses that differ only by case are one tab.
  - **Filters** in the address and in the form above the table:
    - `q`: text to find in company, role, via, notes and status. It is cut at
      100 characters and is plain text, not a pattern.
    - `status`: one status only. An unknown status shows all, with a note.
    - `min`: a minimum score, one of 3, 3.5, 4 or 4.5. An unknown value shows
      every score, with a note.
  - **Sort.** Click a column heading to sort by it, click again to flip the
    order. In the address: `sort` is `num` (default), `date`, `company`,
    `role`, `score`, `status`, `pdf` or `report`, and `dir` is `asc` or `desc`.
  - **Paging.** `size` rows per page (25, 50 or 100, default 50) and `page`
    for the page number. The pager under the table has Previous and Next. A page number
    that is too big shows the last page.
  - **Compare.** Tick 2 or 3 rows and press "Compare selected". The Compare
    page (`/career/compare?n=1&n=2`) shows the applications side by side:
    number, role, score, status, date, posting link, archetype and the CV and
    cover letter links. Numbers that do not exist are named in a note.
  - **CSV.** "Download CSV" (`/career/applications.csv`) gives the same rows
    as the list, for the same filters and sort, all pages, as a file your
    spreadsheet opens. The columns are Number, Date, Company, Role, Posting
    link, Score, Status, PDF and Report. CSV means comma separated values, a
    plain table in text. A cell that starts with `=`, `+`, `-` or `@` gets a
    leading apostrophe, so a spreadsheet never runs it as a formula.
  A note is cut at 120 characters in the list; the full note is on the
  application's own page.
- **Fresh for you** (Inbox) (`/career/inbox`). The jobs the scanner found and has not turned
  into applications yet: the Pending lines of `pipeline.md`, with the first
  seen dates from `scan-history.tsv`. It has:
  - **Tabs.** Open (lines still to look at), **Needs your help** (lines the
    scanner could not open, for example a login wall, so you must paste the
    text or open the page yourself), Skipped (lines already ticked off) and
    All. Each shows its count.
  - **Filters.** Freshness (seen in the last 1, 3, 7, 14 or 30 days), source
    (the site the link comes from), seniority (guessed from the title),
    a location text and a search box. Unknown values are ignored with a note.
  - **Sort and paging** work like My jobs.
  Repeated links are marked as repeats. Batch summary lines are counted, not
  listed.
- **One application** (`/career/applications/<number>`). The address never
  names a file. The report is found from the number in the Report column.
  The page shows:
  - **Verdict.** The one line verdict of the report, with the score,
    archetype, legitimacy and decision when the report has them.
  - **What holds the score down.** What is missing, what is close, what to
    verify and the strengths, read from the report's machine summary.
  - **Sections.** The report split into its numbered sections (for example
    "A) Role Summary"), each in a fold you can open, plus a "Technical"
    group. The full report text is below.
  - **Interview prep.** Likely screening questions, built from the
    requirements the report marks as strong, partial or missing.
  - **Keyword coverage and company evidence.** Two read only scripts
    answer these (next part).
  - **The row, follow-ups and interviews**, as before.
  - **PDFs.** Links to the CV and the cover letter when a PDF exists. See
    "PDF viewing".

### The two read only scripts

Opening a job page runs two career scripts that only read and print:

- `keyword-match.mjs`: counts how many of the job's keywords appear in your
  CV. The page shows "N of M keywords found" and the share.
- `company-history.mjs`: looks up what is known about the company, shown as
  "Company evidence".

How it stays safe:

- The list of allowed scripts is fixed in `src/run/scripts.mjs`. Nothing from
  a web address or a file is ever used as a script name or path.
- Each run has a 20 second limit and a limit on how much it may print. The
  answer is kept for 60 seconds, so reloading the page does not run it again.
- Values passed to a script are checked first. A value that starts with a dash
  or holds a control character is refused.
- If a script fails, is slow or prints something unreadable, the page says in
  one line that the part is not available right now and still draws the rest.
- Only a few files in `src/run/` may start a program. A test checks this.

### Add to calendar

- **Add to calendar.** `/career/applications/<number>/calendar?what=interview&on=<code>`, the same with
  `?what=checkin`, and `/reminders/<id>/calendar` show what goes into a calendar file (.ics). Saving goes to
  `.../calendar/saved`, which starts the download from `.../calendar/file`. The made file stays in memory for one hour.
  What was saved, and the meeting link or place of an interview, are in `{DATA}/ui-state/calendar.json`
  (git-ignored). A broken list is never overwritten. Nothing is sent anywhere.

### Say it in one sentence

- The box is on Next up (`/career`), at the top of a job page's Interviews card, and on Reminders (the Ask box).
  The two Job hunt boxes are drawn only when Claude is set up.
- The box posts to `/tasks/ask`. The check page is `/tasks/confirm/<run id>`, and the press goes to
  `/tasks/apply/<run id>`. The AI only writes a draft; the app works out the day and finds the job itself.
- Sent to the AI: the sentence and typed answers, with web links taken out first. Interviews go to Claude, reminders
  to the chosen AI (the reminder prompt also holds the date). The job list is not sent. The links stay in the run's
  own folder under `{DATA}/ui-state/`.
- Speak records in the browser and sends the recording to this app only. Whisper turns it into English text on this
  Mac (`scripts/transcribe.sh`). Only the first use downloads the voice tool, about 3 GB.
- An interview is saved by the same action as the form on the job page. A reminder's time and alert are kept in
  `{DATA}/ui-state/calendar.json`, not in `reminders.md`.

### PDF viewing

- `/career/applications/<number>/pdf/cv` and `.../pdf/cover` show a PDF in
  the browser. The address never names a file. The PDF is found from the
  report number, first in `career/data/pdf-index.tsv`, else by name among
  `career/output`. Only plain `.pdf` files that really sit inside the output
  folder are served, and the file must start with `%PDF-`.
- It answers 404 when there is none. A PDF over 25 MB is not served.
- The PDF answer has its own stricter security header. If a browser will not
  show it inline, the fix is to send it as a download instead.

### Warning lines

The dashboard and the list show a line when the data has a problem:

- `2 rows share number 1: only the first opens on its own page.` The
  second row has no link, and follow-ups for that number belong to the first
  row only. Its own page says "Another row also uses this number."
- `N rows have no valid number, so they have no own page and no follow-up.`
- On the dashboard: `N follow-up log rows have an unreadable date and were
  skipped.`

### The follow-up rule

The career script (`job-search/followup-cadence.mjs`) decides the dates, with the
settings in your profile. The job page, Check-ins, Next up, Insights, the morning
card and the calendar file all use its answer. When it cannot answer, the job
page says the date is not available and shows no date.

- A pinned date wins. A line like `- next #12 2026-12-20 (set 2026-12-09)` in
  `follow-ups.md` replaces the usual date until a follow-up is logged after the
  set date (a follow-up on the same day keeps the pin). The last pin line in
  the file for an application is the one used, as in the career scripts. A pin
  with no `(set ...)` uses its own pinned date as its set date. A pin whose set
  date does not exist (such as 2026-02-30) is skipped and counted in a warning
  line on the Career dashboard ("N pin lines have an impossible set date and
  were skipped."). A reason after the date, such as ` — waiting for a reply`,
  is allowed.
- On an application page, a pin is shown as "not used" (with the reason) when
  the application was cleared, its status is not active or is Offer, follow-ups
  are turned off, or a follow-up was logged after the set date.
- A line like `- cleared #12 2026-12-09` takes the application off the due
  list (and out of the "gone quiet" count) until a follow-up is logged after
  that date. Cleared lines apply only to that application number.

Module statuses (built or in progress) and the roadmap come from
`project/PROJECT-MAP.md`. The page reads it each time you open it, so an edit shows
up after a refresh. There is nothing to rebuild.

## Changing data

Most tabs have forms and an Ask Claude box. In the job search, for example, you
can change the status of an application, mark a PDF ready, delete a row, and
skip or restore a job in Fresh for you.

- These job search changes go through the career scripts.
- You see a confirmation page first. It says in plain words what will
  change. Nothing happens until you press "Yes, do it". Cancel changes nothing.
- The log is in What changed (History), in Job hunt. Each entry says what was done and
  whether it worked.
- Right after a status change or a skip, the result page has an Undo button.
  A status Undo works once, and only while the row still shows the status that
  change set. If the row was changed again, the button is gone.
- Delete removes one row. It is switched off for a row whose number another row
  also uses, because the script would remove both. A copy of the tracker from
  before the delete is kept as `applications.md.bak` (only the last copy). The
  other rows keep their numbers.
- Skip and Restore in Fresh for you only appear on a line that is exactly a web
  address and that is listed once in the file.
- If you choose the status a row already has, the page says "Nothing to change"
  and offers no confirm button.
- The log never keeps note text, only its length. If the log cannot be written,
  the result page says the change was made but not logged.
- A bulk change stops at the first failure and names the failed row, the rows
  that were changed and the rows that were not run.
- The app never applies to a job, sends an email or contacts anyone.

To change several rows, tick them on My jobs and press "Change status of
selected" (up to 50 rows). Compare still works with the same tick boxes.

## Settings

The Settings page (the gear icon) chooses which parts of ownbuddy show in the
menus and on Home. Only Job hunt is on by default. Turning a part off only hides
it: nothing is deleted, and the chat skills keep working. The choice is saved in
`{DATA}/ui-state/settings.json`, which is git-ignored. If that file cannot be
read, a change is refused and the file is left as it is.

"Runs by itself" (`/settings/jobs`) lists the jobs that work while Ownbuddy is closed: the interview reminder, the
saved job searches and, where it is set up, new Berlin jobs from Workable. Each row shows what the computer really runs
and has its own switch; turning one off keeps every file. The Scan page's schedule box reads the same state. A copy
started with `OWNBUDDY_JOBS=0` shows the rows without switches. On Linux only the saved searches can run this way.

## Getting ready

New copies start with a short checklist on Home, and the full list is at `/getting-ready` (a link is in Settings).
It checks that Claude Code is installed and signed in, that your CV and profile exist, and it has one small form for each group of
answers that job applications ask for: contact details, work rights, availability, pay, where you work, languages and target roles.
Optional groups sit under "Optional, helps fill more forms".

- The "Check Claude" button runs the smallest Claude call: it sends the one word question "Reply with the single word: ready",
  reads no file and uses no tool. It never runs by itself when a page loads. The result is remembered in `{DATA}/ui-state/settings.json`.
- Work rights, sponsorship and moving are never assumed. A value that is still the template's sample text does not count, and it is
  never used in a form answer until you save your own.
- Every save goes through the normal "Review the change" page. Claude Code needs a paid Claude plan (Pro, Max, Ultra, Team or
  Enterprise) or a Console account.
- When all required steps are done, Home says "You are ready" once and the card goes away. Settings can show it again.

## Your rules

Job hunt Settings has a "Your rules" box. It holds your own house rules (the file `modes/_custom.md` in your data folder), such as
"keep every cover letter under 250 words". Claude follows them every time it scores a job, writes a CV or cover letter, or answers a
form. You see what is added and removed before anything is saved, and the old file is kept as `_custom.md.bak`. The box is
hidden in mask mode. The Getting ready list has an optional "Your rules" item that is done when you have at least one rule.

## Run the tests

```bash
cd ui && npm test
```

The tests use temporary folders and need no network.

## Files

- `server.mjs`: starts the server
- `src/app.mjs`: the routes and the safety headers
- `src/config.mjs`: the port and folder settings
- `src/pages/`: one file per page
- `src/data/`: readers for each data file (including the inbox, the report
  sections, the CSV and the PDF lookup)
- `src/run/`: the code that starts programs (the career scripts, Claude, the updater)
- `static/`: the style sheet and the theme toggle
- `test/`: the tests
