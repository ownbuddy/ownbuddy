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

## Start here

Claude Code does the work in Ownbuddy. Claude Code needs a paid Claude plan (Pro, Max, Ultra, Team or Enterprise) or a Console account. The free claude.ai plan does not include it. Without a paid plan you can use every part except Job hunt with Ollama, which is free, or on a Mac with the free plan of GitHub Copilot: see [the other AIs](docs/features.md).

### On Windows: paste one line

You need Windows 10 (version 1809) or newer, and no administrator password.

1. Copy this line:

```powershell
irm https://raw.githubusercontent.com/ownbuddy/ownbuddy/main/site/windows.ps1 | iex
```

2. Press the Windows key, type **PowerShell** and press Enter. A window with text opens.
3. Click inside it, press Ctrl and V to paste, then press Enter.
4. The helper checks four things: Node.js (the program that runs Ownbuddy), git (keeps Ownbuddy up to date), Claude Code (the helper that does the work) and Ownbuddy itself. It installs only what is missing and asks before it installs Claude Code.
5. Ownbuddy opens in your browser. Follow the short "Getting ready" list on the Home page.

**Open it next time.** Double-click Ownbuddy on your Desktop. To stop it, close its window, or choose Stop Ownbuddy in the Start menu. If the set-up stopped in the middle, paste the line again: it carries on.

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

## What it can do

- **Job hunt.** Find jobs, score them against your CV, get a CV and cover letter for each good one, and prepare for interviews.
- **Notes, Documents, Reminders, Study notes, Friends & family and Expenses.** Turn them on in Settings when you want them.

![Home with the Today card](docs/images/home.png)

Everything it does, with pictures, is in [docs/features.md](docs/features.md). That page also covers the other AIs: Codex, GitHub Copilot and Ollama.

## Everything stays on your computer

Your files stay on your computer, in the `data/` folder. When you ask Claude to do something, Claude reads the files it needs for that, under your own Claude account. What it reads is sent to Anthropic, the company that makes Claude, to answer you. If you choose Codex for a part, the text for that part goes to OpenAI instead, under your own ChatGPT account. If you choose GitHub Copilot, the text goes to GitHub, under your own GitHub account. If you choose Ollama, the text goes only to Ollama on your computer. There is no Ownbuddy server and no Ownbuddy account.

On a Mac you can also open Ownbuddy on your iPhone (Beta, off until you turn it on). It uses Tailscale, a free program from another company. Your files stay on the Mac. The Tailscale company learns your sign-in email and the names of your devices, and your Mac's Tailscale name and network name go on a public list of certificates. Details are in `ui/README.md`.

Each person runs their own copy with their own data. It is used every day on a Mac. On Windows and Linux it is checked automatically, but few people have used it there yet, so reports are welcome.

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
