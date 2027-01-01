# How to suggest a change

Thank you for helping. Nobody changes `main` directly, not even the owner. Every change goes through a pull request.

1. Fork this repository on GitHub, and clone your fork.
2. Make a new branch: `git switch -c fix-short-name`.
3. Make one small change. Add or update a test when you change how something works.
4. Run the tests of the part you changed: `npm test` in `ui/`, or `node --test tests/<file>` in `job-search/`.
5. Push your branch and open a pull request to `main`. Say what was wrong and how you checked the fix.

The checks run on your pull request. The owner reads it, and it is merged only after the owner approves it.

## When a new version comes out

People are asked to update only when a version is published, never for each merged pull request.

- At most one version a week, usually on Sunday, and none in a week with nothing worth it. Merged changes wait for it together.
- A serious bug (lost or exposed data, the app does not open, a main feature is broken) gets its own version as soon as the fix is merged.
- On the planned day the owner starts the **Release** workflow on GitHub (Actions, Release, Run workflow, or `gh workflow run release.yml`). A robot then opens one pull request, called "release ownbuddy" with the next number. Merging it publishes the version. If something else is merged first, run the workflow again, so the list of changes is complete. Nothing opens when no `feat:` or `fix:` was merged since the last version.
- The robot picks the number: the middle one goes up when there is something new (0.4.0 to 0.5.0), the last one when there are only fixes (0.5.0 to 0.5.1).
- Start a title with `feat:` or `fix:` only when people will notice the change. These titles become the "What is new" list. Use `chore:`, `test:` or `docs:` for the rest.

Never put real personal data in a pull request: no CV, name, email, phone number or letter. Use made-up data such as `alex@example.com`.

Found a bug but do not want to fix it? Open an issue and say what you did, what you expected and what happened.

Have an idea? Open an issue with the **Suggest an idea** form.

By sending a change you agree that it is released under the MIT licence of this project.
