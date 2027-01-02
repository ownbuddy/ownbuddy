<h1>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="job-search/docs/wordmark-dark.svg">
  <img alt="Ownbuddy" src="job-search/docs/wordmark-light.svg" width="306">
</picture>
</h1>

**A job hunt helper that runs on your own computer, with Claude doing the work.**

Do your whole job hunt in the app: find jobs, tailor your CV, fill in forms and prepare for interviews. Claude works in the background, so you never have to type commands to use it. On a Mac, you can install it with a double-click. Job hunt needs a paid Claude plan. The other parts also work with Ollama, which is free, and on a Mac with GitHub Copilot (Beta), which has a free plan with limited use.

Paste a job link. Ownbuddy reads the job, scores how well it fits you, and for a good fit writes a CV and a cover letter for it. It can fill in the application form, but **you press Submit**. Ownbuddy never submits for you.

Around the job hunt it also keeps your notes, letters, reminders, birthdays and expenses.

## Everything stays on your computer

Your files stay on your computer, in the `data/` folder. When you ask Claude to do something, Claude reads the files it needs for that, under your own Claude account. What it reads is sent to Anthropic, the company that makes Claude, to answer you. If you choose Codex for a part, the text for that part goes to OpenAI instead, under your own ChatGPT account. If you choose GitHub Copilot, the text goes to GitHub, under your own GitHub account. If you choose Ollama, the text goes only to Ollama on your computer. There is no Ownbuddy server and no Ownbuddy account.

On a Mac you can also open Ownbuddy on your iPhone (Beta, off until you turn it on). It uses Tailscale, a free program from another company. Your files stay on the Mac. The Tailscale company learns your sign-in email and the names of your devices, and your Mac's Tailscale name and network name go on a public list of certificates. Details are in `ui/README.md`.

Each person runs their own copy with their own data. It has only been tested on a Mac so far. Reports from Windows and Linux are welcome.

The companies, people and letters in the pictures below are made up.

## Job hunt

Job hunt has five places in the side menu: Next up, Find jobs, My jobs, My CV and Insights. The classic look is one press away in Settings, New look.

**My jobs.** Every job in one list, with its score out of 5 and its status. Find new jobs (they arrive in Fresh for you, from your Job sites), follow up on time with Check-ins, and see in Insights how your search is going. "What should I change?" asks Claude what is working and what to try next. "More like your best", on Find jobs, suggests companies like your best matches.

![The My jobs page](docs/images/pipeline.png)

**Paste many jobs.** Copy a whole LinkedIn search page or a job alert email into the Ask box. Claude reads every job, skips the ones you already have, finds each job on the employer's own site and scores it. Jobs below 4.0 show why the score is low and ask a few short questions, such as whether you know Django, so you can raise the score before any CV is made. Then Fill forms for me goes through the ticked jobs, highest score first, or in the order you ask for ("Quillbrook first", "only remote", "top 5 only"). Each job shows its CV, cover letter, form and any sign in it needs. You always press Submit yourself.

![Pasted jobs: read, scored and grouped, with questions to raise low scores](docs/images/paste-jobs.png)

**Claude helps with each application.** Prepare for an interview, write a message to someone at the company, or paste an offer and get it explained. Nothing is sent or saved until you say so. Longer jobs run in the background and show under Tasks, the button at the top of every page.

![Claude can help with this application](docs/images/claude-help.png)

**Earlier questions.** What you asked Claude, and what it answered, stays. Each tab, and each job, letter, note topic or person, lists its earlier questions so you can open one again.

![The earlier questions about one job](docs/images/earlier-questions.png)

**CV designs.** Pick how your CV looks, in My CV, Look. Standard, in navy, is the default.

![The CV designs page](docs/images/cv-designs.png)

## Also in Ownbuddy

**Speak to Claude.** Every box that talks to Claude has a Speak button: the Ask boxes, the AI job search, interview and offer notes, cover letter questions, CV rewrites, course checks and more. Say it in any language: your voice is turned into English text on your own computer (for a reminder or an interview, German and its neighbours stay as you said them, so the time is right), then sent to Claude (or left in the box for you to fix first). Speaking needs a Mac with an Apple chip, and the first time Ownbuddy downloads its voice tool, about 3 GB. When something is missing, Claude asks back with a short question and answers you can tap. The Add forms also have a small Ask box: say the details and Claude fills in the form and marks what it filled. Nothing is saved until you press Save.

![Claude filled the Add a letter form from what was said](docs/images/speak.png)

**Today card.** Home tells you each morning what needs you: follow ups and reminders that are due.

![Home with the Today card](docs/images/home.png)

**Add to calendar.** Interviews, check-ins and reminders have an "Add to calendar" button. You see what goes in, save a calendar file (.ics) and open it in Apple Calendar, Google Calendar or Outlook. Ownbuddy sends nothing: the file is made on your computer. If a date moves later, Ownbuddy offers an updated file. "Keep it private" shows only "Appointment".

**Say it in one sentence.** Say or type "Interview with Example Co on Tuesday at 3, second round" on Job hunt, or just "Tuesday at 3" on the job's own page. You can also say "remind me to call the bank on Friday at 10" in the Reminders box. You then check the date, the time and the job, and press one button: it is saved, and you can get the calendar file in the same press. If the day or the job is not clear, Ownbuddy asks first. Nothing is saved until you press Save.

What leaves your computer: your sentence, and any answer you type to such a question, goes to the AI to be read. Interviews always go to Claude (Anthropic). Reminders go to the AI you chose. Web links such as `https://...` are taken out before it is sent and put back on your computer. Everything else you say is sent as it is, so do not say a passcode in words. The AI does not get your job list: Ownbuddy finds the job itself.

If you speak, the recording is turned into English text on your own computer, and the sound is not sent to anyone. With "Send when I stop recording" ticked, which it is at first, that text goes to the AI straight away. Untick it to read the text first.

**Notes.** One page per topic: where it stands, open points, decisions and calls. Ask Claude about a topic, or let it summarise one. Recordings are turned into text on your computer.

![A Notes topic](docs/images/notes.png)

**Documents.** Upload or paste a letter. Claude explains it in plain words and finds what you must do and by when.

![The Documents page](docs/images/documents.png)

**Reminders.** One list for everything with a date. Add, tick off, snooze, or ask Claude to add one from your words.

![The Reminders page](docs/images/reminders.png)

**Study notes.** Keep what you learn and remember it. Ask Claude a study question: it answers in plain words and offers to save the answer under a topic, with review questions. Review one card at a time and say how well you remembered it (Again, Hard, Good, Easy); each answer sets the next review date. Add a question by hand or just say it.

![The Study notes page](docs/images/study-notes.png)

**Friends & family.** Birthdays coming up, people you have not talked to for a while, and gift ideas for each person. Log a call with one tap, or just say "I called Aunt Rosa today" and Claude saves it after you check. Ask Claude for gift ideas and tick the ones to keep. Birthdays get a yearly reminder.

![The Friends & family page](docs/images/people.png)

**Expenses.** Say what you spent, take a photo of a receipt, or import your bank's CSV file. Claude picks the category (groceries, rent, phone, internet and so on), splits a mixed receipt into one row per category, and offers to add a bill that repeats as a recurring bill. You check every row before it is saved. Pick your home currency: a purchase in another currency keeps what you paid and is converted with the European Central Bank (ECB) reference rate of that day, shown on the row, and you can type what your bank really charged. Rows already saved are skipped on import, rows without a category wait in a short review, and each category can have a monthly budget. Ask questions like "how much on eating out this year?".

**Money owed** (inside Expenses). Say "I lent Sam 20 euros" or "Ann paid the taxi, 18 euros, split it", or use the I lent or borrowed form, and a new name is added to Friends & family. Split a bill equally, by exact amounts or by percentages: the shares always add up, and only your own share is saved as an expense. Each person has a balance page with the history, where you record a part payment or settle up (bank, cash, PayPal or UPI), add a reminder to ask them, or let Claude draft a friendly message to copy. Every debt keeps its own currency; the net tile shows the total in your home currency with the rate used. Balances are worked out from the saved events, never stored. The person's page in Friends & family and the Home Expenses card show what is open.

![The Expenses page](docs/images/expenses.png)

**Codex, Beta** (on a Mac). If you have ChatGPT Plus or higher, you can let Codex, an AI from OpenAI, answer in Notes, Documents, Reminders, Study notes, Friends & family and Expenses. Set it up in Settings, AI. Claude stays the AI for everything until you choose Codex yourself, and Job hunt always uses Claude. Codex answers from text only: it cannot open photos, PDFs or web pages. Installing Codex needs a command in Terminal, which the app shows you. Signing out of it needs one too, which the app shows on the page that says you are signed in. It was tested with Codex 0.178.0 from Homebrew; other versions may be refused. It was not yet tried with a real ChatGPT account.

**GitHub Copilot, Beta** (on a Mac). If you have GitHub Copilot, also the free plan, you can let it answer in the same six parts as Codex. Set it up in Settings, AI. Claude stays the AI for everything until you choose Copilot yourself, and Job hunt always uses Claude. Copilot answers from text only: it cannot open photos, PDFs or web pages. Installing it needs one command in Terminal, which the app shows you. GitHub may use what you send to train AI models on its Free, Pro, Pro+ and Max plans; you can turn that off at github.com/settings/copilot/features. Read this before you sign in: GitHub asks you to allow much more than Copilot, also reading and changing all your repositories, private ones too. The sign in is kept in an unencrypted file on your Mac, so any program that runs as you could use it. Do not use an account with work or important code. It was tried with Copilot 1.0.128 without a GitHub account: it was not yet tried with a real one.

**Ollama, Beta** (Mac, Windows and Linux). No paid AI plan? Ollama is a free program that runs an AI model on your own computer, with no account. It can answer in the same six parts as Codex: Notes, Documents, Reminders, Study notes, Friends & family and Expenses. Open Settings, AI, Set up Ollama: the page helps you get it, suggests a model that fits your computer's memory (a download of 4 to 23 GB) and tests it with a small made-up bill. It is slower than Claude and makes more mistakes, so check amounts and dates. It cannot open photos, PDFs or web pages, and Job hunt always uses Claude.

Only Job hunt is on at first. Turn on Notes, Documents, Reminders and the other parts in Settings.

## Start here

Claude Code does the work in Ownbuddy. Claude Code needs a paid Claude plan (Pro, Max, Ultra, Team or Enterprise) or a Console account. The free claude.ai plan does not include it. Without a paid plan you can use every part except Job hunt with Ollama, which is free, or on a Mac with the free plan of GitHub Copilot: see both above.

### On a Mac: double-click to start

You do not need a terminal.

1. Get the Ownbuddy folder. On the GitHub page, click the green **Code** button, then **Download ZIP**, and double-click the ZIP to unpack it. Move the folder somewhere you keep things, such as Documents.
2. Open the folder and double-click `Start Ownbuddy.command`.
3. The first time, your Mac may say it cannot check the file for harmful software. This is normal for files downloaded from the internet. Ownbuddy is not signed by Apple because that costs money. To allow it, do one of these:
   - Right-click (or hold Control and click) `Start Ownbuddy.command`, choose **Open**, then click **Open** again in the box.
   - If there is no Open button (newer macOS): click **Done** on the warning, open the Apple menu, choose **System Settings**, then **Privacy & Security**. Scroll down to the message about `Start Ownbuddy.command`, click **Open Anyway**, type your Mac password if asked, and click **Open Anyway** again.

   You only do this once. After that, a normal double-click works.
4. A window opens and goes through four steps: Node.js (the program that runs Ownbuddy), git (keeps Ownbuddy up to date), Claude Code (the helper that does the work) and then Ownbuddy itself. If something is missing, it tells you in one sentence what to do, then you double-click Start Ownbuddy again. For Claude Code it asks whether to install it for you. The first start takes a few minutes.
5. The first time, Ownbuddy makes its own Mac app and opens in its own window. If the app cannot be made, Ownbuddy opens in your browser instead. The Home page shows a short "Getting ready" list for what is left, such as signing in to Claude once (press **Sign in to Claude**) and adding your CV.

![Getting ready, the first time you open Ownbuddy](docs/images/getting-ready.png)

**Open it next time.** Open Ownbuddy from the Applications folder inside your home folder, or find it with Spotlight, the magnifying glass at the top right of your screen. To stop it, quit the app. Closing its window leaves Ownbuddy running.

**In the browser.** `Start Ownbuddy.command` still works. It opens Ownbuddy in your browser and keeps a Terminal window open. To stop it, close that window or double-click `Stop Ownbuddy.command`.

**Already use Ownbuddy in the browser?** Nothing changes unless you want it to. To get the app, open Settings, find "Ownbuddy as a Mac app" and press **Make the app**.

**About the app.** It needs macOS 13 or newer and Apple's developer tools. It is made on your Mac, so nothing extra is downloaded. When an update brings a newer app, Settings offers to make it. After a new app is made, macOS may ask you again about the microphone and your folders. A permission you give to Ownbuddy (microphone, folders) also counts for the programs it starts.

A ZIP copy can update itself too: in Ownbuddy, open Settings and press **Turn on updates** once.

### In a terminal (Mac, Linux, Windows)

1. Install Claude Code. In a terminal on macOS, Linux or WSL (Windows Subsystem for Linux), paste:

```bash
curl --proto '=https' -fsSL https://claude.ai/install.sh | bash
```

   In Windows PowerShell, paste:

```powershell
irm https://claude.ai/install.ps1 | iex
```

2. Open a new terminal, type `claude` and follow the sign in in your browser. You do this once.
3. Install [Node.js](https://nodejs.org) (version 22.13 or newer) and git, then download Ownbuddy and install its packages. This also installs the job search packages and a browser for making PDF files, so it can take a few minutes:

```bash
git clone https://github.com/ownbuddy/ownbuddy
cd ownbuddy
npm install
```

4. Start the app and open the page it prints:

```bash
npm run ui
```

The Home page shows the same "Getting ready" list, one step at a time.

You can also talk to Ownbuddy in the terminal. Run `claude` in the Ownbuddy folder (or open the folder in the Claude desktop app).

## What to say

| You want to... | Say |
|---|---|
| Job search | Paste a job link, or "update my tracker", "prep for my interview at X" |
| Learn | Ask any question, "teach me LangGraph", "quiz me" |
| Handle a letter | Paste it, or "I got a letter: ~/Downloads/scan.pdf" |
| Reminders | "What's due?", "remind me to call the bank on Friday" |
| Expenses | "Spent 23 euro at Rewe", a receipt photo, "how much did I spend in November?", "I lent Sam 20 euros" |
| Birthdays | "Anna's birthday is 14 March", "who has a birthday soon?" |

## Good to know

- Ownbuddy runs on your computer only. In the browser its address is http://localhost:3100. If you started it with `Start Ownbuddy.command`, keep that window open while you use it. In a terminal, press Ctrl+C to stop it. For another port: `PORT=3200 npm run ui`.
- Claude's answers can be wrong. Read every CV, letter and form answer before you send it.
- Follow the rules of the job sites you use.
- More about the app is in `ui/README.md`, and about the job search in `job-search/README.md`. `CLAUDE.md` holds the rules Claude follows here.

## Staying up to date

New versions come out about once a week at most, sooner only for an important fix, so you are not asked to update all the time. Ownbuddy checks for one when the app starts and every hour. When one is ready, Home shows a line, the Settings icon gets a dot, and Claude tells you at the start of a session.

- In the app: Settings, Updates, then **Update now**. A ZIP copy shows **Turn on updates** there first; press it once. The app restarts by itself. **Undo update** works for 7 days.
- In Claude: say "update".
- In a terminal: `npm run update` (or `npm run update:check` to only look).

Only the Ownbuddy code changes: your `data/` folder is never touched. An update waits while Claude tasks run, and stops if you changed code files by hand. Automatic updates are off.

## Where your data lives

Personal data lives in the `data/` folder inside this repo (or wherever
`OWNBUDDY_DATA_DIR` points), with `career/`, `learning/`, `letters/`, `expenses/`,
`people/` and `reminders.md` inside. The folder is git-ignored and the commit and
push checks block it, so it never goes to GitHub. job-search finds its part
through `JOB_SEARCH_DATA_DIR` or the local `job-search/.job-search-data` marker
file, which holds the relative path `../data/career`.

## Help improve it

Something not working? In Ownbuddy open Settings and press **Report a problem**: it prepares the text, and you read it and submit it on GitHub yourself (reports there are public, so leave out anything personal).

If something in the app doesn't work, you can ask Claude directly in the meantime: open a terminal in your Ownbuddy folder, run `claude`, and say what you need. Please also report the problem, so we can fix it in the app.

Have an idea? [Suggest it on GitHub](https://github.com/ownbuddy/ownbuddy/issues/new?template=idea.yml). Ideas are public too.

Found a bug or want to fix something? See `CONTRIBUTING.md`. Every change is a pull request that the owner approves.

## Licence

MIT, see `LICENSE`. The job search part is based on open-source work by Santiago Fernández de Valderrama. The notice is in `THIRD-PARTY-NOTICES.md`.

Created by [Shabeer](https://github.com/shamoh19)
