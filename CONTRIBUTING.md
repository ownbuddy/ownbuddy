# How to suggest a change

Thank you for helping. Nobody changes `main` directly, not even the owner. Every change goes through a pull request.

1. Fork this repository on GitHub, and clone your fork.
2. Make a new branch: `git switch -c fix-short-name`.
3. Make one small change. Add or update a test when you change how something works.
4. Run the tests of the part you changed: `npm test` in `ui/`, or `node --test tests/<file>` in `job-search/`.
5. Push your branch and open a pull request to `main`. Say what was wrong and how you checked the fix.

The checks run on your pull request. The owner reads it, and it is merged only after the owner approves it.

Never put real personal data in a pull request: no CV, name, email, phone number or letter. Use made-up data such as `alex@example.com`.

Found a bug but do not want to fix it? Open an issue and say what you did, what you expected and what happened.

Have an idea? Open an issue with the **Suggest an idea** form.

By sending a change you agree that it is released under the MIT licence of this project.
