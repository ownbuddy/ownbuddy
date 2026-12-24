# Codex Guide

> Ownbuddy is built for Claude Code and tested only with it. What this page says about other AI tools comes from the project this folder is based on and has not been tried here.

Job-Search supports Codex through the same shared router used by the other CLI integrations.

## How Codex maps to job-search

- `AGENTS.md` is the shared instruction source.
- Root `CODEX.md` is the thin Codex wrapper that imports `AGENTS.md`.
- This file is the human-facing guide for running job-search workflows from Codex.

## Interactive Codex

Start Codex in the repository root:

```bash
cd job-search
codex
```

Codex may not expose a native `/job-search` slash command. When it does not, ask for the same workflow in plain language:

```text
Evaluate this JD with job-search auto-pipeline: https://company.com/jobs/123
Run the job-search scan mode and summarize new matches.
Run the job-search pipeline mode for data/pipeline.md.
Run the job-search pdf mode for the latest evaluated role.
Run the job-search email mode for the latest evaluated role. Draft only; never sends, submits, or clicks.
Run the job-search tracker mode and summarize the current statuses.
```

## One-shot workers

For single commands or batch workers, use `codex exec`:

```bash
codex exec "Evaluate this JD with job-search auto-pipeline: https://company.com/jobs/123"
codex exec "Run job-search scan mode in this repo and summarize new matches."
codex exec "Run job-search pipeline mode for data/pipeline.md."
codex exec "Run job-search pdf mode for the latest evaluated role."
codex exec "Run job-search email mode for the latest evaluated role. Draft only; do not send, submit, or click anything."
codex exec "Run job-search tracker mode and summarize the current statuses."
```

## Notes

- If your Codex environment exposes slash commands, the shared `/job-search` router semantics still apply.
- If it does not, use the same mode names through prompts or `codex exec`.
- Browser-heavy flows such as `scan`, `pipeline`, and `apply` still depend on Playwright browser tools being available in the active agent setup.
