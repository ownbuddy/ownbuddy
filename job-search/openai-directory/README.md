# job-search

Open-source AI job search that runs locally: scan job portals, evaluate listings into a structured A-H report with a 1-5 score, tailor your CV and track your applications. Your CV, reports and tracker are files on your machine.

This is the job-search plugin for the OpenAI plugin directory, for ChatGPT and Codex. Project home: https://github.com/ownbuddy/ownbuddy

## How it works

The plugin adds one skill, `job-search`. The skill is a router: the modes, scripts and rules it follows live in a job-search folder on your machine.

On first use the skill looks for an existing job-search folder: the one named in `JOB_SEARCH_ROOT`, then `./job-search`, then `~/job-search`. If there is none, the skill points you to the job-search install instructions at https://github.com/ownbuddy/ownbuddy. Once job-search is installed, open Codex in its folder, then paste a job URL or ask for a mode, for example a portal scan or a tailored CV.

job-search needs a local executor: it runs in Codex (the CLI, the IDE extension and the app) and in local threads of the ChatGPT desktop app, which is why the listing says Desktop only. In a chat without local execution the skill can explain job-search, but it cannot run it.

## What it runs, sends and fetches

**The plugin itself** is one Markdown file. It has no hooks, no MCP servers, no apps and no scripts, and it neither runs nor installs anything.

**The install** is a separate step you run yourself, following https://github.com/ownbuddy/ownbuddy:

- It asks the GitHub API for the latest job-search release and downloads it from github.com/ownbuddy/ownbuddy into its own folder.
- It installs the Node packages job-search depends on from the npm registry, and Playwright downloads a Chromium browser.

**Day to day**, job-search runs Node scripts from that folder:

- **Your files stay local.** Your CV, profile, reports and tracker are files in the folder. No account, no telemetry, no backend of ours.
- **The AI model sees what you work on.** The job descriptions and the parts of your CV it evaluates go to the model you use in ChatGPT or Codex, as part of the conversation. A few optional scripts call another AI provider (Google Gemini, OpenAI, OpenRouter or a local Ollama) only if you set up that provider's key yourself.
- **Portal scans read public job listings.** They fetch listings from the job boards you turn on in `portals.yml`: applicant tracking systems such as Greenhouse, Ashby, Lever, Workable and SmartRecruiters, and the regional boards in [`providers/`](https://github.com/ownbuddy/ownbuddy/tree/main/job-search/providers). These requests read listings; they don't send your CV or profile.
- **A browser on your machine.** Playwright opens job pages in a headless Chromium to read listings and to check whether a role is still open, and it renders your CV to PDF locally.

job-search can fill application forms and draft answers. It drafts and fills; it never submits. You press Submit.

## Privacy and license

- What leaves your machine, and where it goes: [What it runs, sends and fetches](#what-it-runs-sends-and-fetches), above.
- The project page on GitHub is covered by GitHub's own privacy policy; project home: https://github.com/ownbuddy/ownbuddy
- License: MIT. See [LICENSE](../../LICENSE).
