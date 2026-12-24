#!/usr/bin/env bash
# Usage: scripts/push.sh   (run from the ownbuddy repo root, on a work branch, tree clean)
# Never pushes main: a change reaches main only through a pull request the founder approves.
# Pushes the current branch to GitHub from a throw-away clone, so the pre-push hook cannot touch
# this repo, then deletes the clone. Retries (3 tries, 60 s apart) only when the
# hook failed on a timeout or a timing test. Never prints the token.
# The remote is this repo's "origin" (git remote get-url origin). It never force-pushes.
# Test-only overrides: PUSH_REMOTE (a different origin, no GitHub login used) and
# PUSH_RETRY_WAIT (seconds between tries).
set -u

WAIT="${PUSH_RETRY_WAIT:-60}"
TRIES=3
die() { echo "push.sh: $*" >&2; exit 1; }

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || die "this is not a git repository."
REMOTE="${PUSH_REMOTE:-$(git remote get-url origin 2>/dev/null)}"
[ -n "$REMOTE" ] || die "this repo has no remote named origin (git remote add origin <address>). Nothing was pushed."
[ "$(pwd -P)" = "$(cd "$ROOT" && pwd -P)" ] || die "run this from the repo root: $ROOT"
[ "$(git rev-parse --git-dir)" = "$(git rev-parse --git-common-dir)" ] \
  || die "this is a linked git worktree; push from the main checkout of the repo."
BRANCH="$(git symbolic-ref --short -q HEAD)" || die "no branch is checked out. Nothing was pushed."
case "$BRANCH" in
  main) die "main is protected. Make a branch (git switch -c my-change), push that, then open a pull request. Nothing was pushed." ;;
  old-main|before-squash) die "$BRANCH is an old local backup and is never pushed. Nothing was pushed." ;;
esac
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  # --committed: push the committed work only, even while helpers have edits in progress.
  [ "${1:-}" = "--committed" ] \
    || die "tracked files have uncommitted changes. Commit them, or run: bash scripts/push.sh --committed (pushes only what is committed). Nothing was pushed."
  echo "push.sh: uncommitted edits stay local; pushing only the committed work."
fi
[ -z "$(git status --porcelain --untracked-files=normal | grep '^??')" ] \
  || echo "push.sh: warning: untracked files exist; they are not pushed."

snapshot() { git -C "$ROOT" for-each-ref --format='%(refname) %(objectname)'; echo "core.bare=$(git -C "$ROOT" config --get core.bare || echo unset)"; }
BEFORE="$(snapshot)"
LOCAL_HEAD="$(git rev-parse HEAD)"

# The clone must sit outside the system temp folder: the UI tests prove the real
# repo is never inside it, so a clone there would fail them.
CLONE_BASE="${PUSH_CLONE_BASE:-$HOME/Library/Caches/ownbuddy-push}"
mkdir -p "$CLONE_BASE" || die "could not make $CLONE_BASE."
TMP="$(mktemp -d "$CLONE_BASE/ownbuddy-push.XXXXXX")" || die "could not make a clone folder."
cleanup() { case "$TMP" in */ownbuddy-push.*) rm -rf "$TMP" ;; esac; }
trap cleanup EXIT

CLONE="$TMP/repo"
git clone -q "$ROOT" "$CLONE" || die "clone failed."
git -C "$CLONE" remote set-url origin "$REMOTE"
git -C "$CLONE" config core.hooksPath .githooks
[ -d "$ROOT/job-search/node_modules" ] && ln -s "$ROOT/job-search/node_modules" "$CLONE/job-search/node_modules"
[ -d "$ROOT/ui/node_modules" ] && ln -s "$ROOT/ui/node_modules" "$CLONE/ui/node_modules"
export OWNBUDDY_DATA_DIR="${OWNBUDDY_DATA_DIR:-${LIFE_OPS_DATA_DIR:-$ROOT/data}}"

GIT_AUTH=()
if [ -z "${PUSH_REMOTE:-}" ]; then
  GH_TOKEN="$(gh auth token -u shamoh19 2>/dev/null)" || true
  [ -n "${GH_TOKEN:-}" ] || die "no GitHub login for shamoh19 (gh auth token failed). Nothing was pushed."
  export GH_TOKEN
  GIT_AUTH=(-c credential.helper= -c 'credential.helper=!gh auth git-credential')
fi

# The clone's refs/remotes/origin/* are the local repo's branches, not GitHub's.
# The pre-push hook scans "commits not on any remote", so stale refs there hide
# commits (on 2026-12-12 the first push to the fresh repo scanned nothing).
# Drop them and fetch what GitHub really has.
git -C "$CLONE" for-each-ref --format='%(refname)' refs/remotes | while read -r ref; do git -C "$CLONE" update-ref -d "$ref"; done
git -C "$CLONE" ${GIT_AUTH[@]+"${GIT_AUTH[@]}"} fetch -q origin || die "could not read the remote. Nothing was pushed."

if git -C "$CLONE" ${GIT_AUTH[@]+"${GIT_AUTH[@]}"} ls-remote --exit-code --heads origin >/dev/null 2>&1; then :; else
  [ "$?" -eq 2 ] && echo "push.sh: first push: every check runs, this takes several minutes"
fi

OUT="$TMP/push.log"
status=1
for try in $(seq 1 "$TRIES"); do
  echo "push.sh: push try $try of $TRIES..."
  (cd "$CLONE" && git ${GIT_AUTH[@]+"${GIT_AUTH[@]}"} push origin "refs/heads/$BRANCH:refs/heads/$BRANCH") 2>&1 | tee "$OUT"
  status="${PIPESTATUS[0]}"
  [ "$status" -eq 0 ] && break
  if grep -Eqi '\[(remote )?rejected\]|non-fast-forward|fetch first' "$OUT"; then
    echo "push.sh: the remote rejected the push (its branch has commits this repo does not have). push.sh never force-pushes. Nothing was changed there. Not retrying."; break
  fi
  if grep -Eqi 'holds personal data or a secret|personal data or a secret found|gitleaks (found|could not)' "$OUT"; then
    echo "push.sh: the check found personal data or a secret. Not retrying."; break
  fi
  if ! grep -Eqi 'timed out|stays under|took .* ms' "$OUT"; then
    echo "push.sh: the push failed, and not because of timing. Not retrying."; break
  fi
  [ "$try" -lt "$TRIES" ] && { echo "push.sh: looks like a timing failure; waiting ${WAIT} s."; sleep "$WAIT"; }
done

AFTER="$(snapshot)"
if [ "$BEFORE" = "$AFTER" ]; then echo "push.sh: real repo untouched"; else echo "push.sh: WARNING the real repo's refs or core.bare changed:"; diff <(echo "$BEFORE") <(echo "$AFTER"); fi

REMOTE_HEAD="$(cd "$CLONE" && git ${GIT_AUTH[@]+"${GIT_AUTH[@]}"} ls-remote origin "refs/heads/$BRANCH" 2>/dev/null | cut -f1)"
echo "push.sh: GitHub $BRANCH: ${REMOTE_HEAD:-unknown}"
echo "push.sh: local HEAD:  $LOCAL_HEAD"
if [ "$status" -eq 0 ] && [ "$REMOTE_HEAD" = "$LOCAL_HEAD" ]; then echo "push.sh: pushed, they match."; else echo "push.sh: NOT pushed (or they differ)."; [ "$status" -ne 0 ] || status=1; fi
exit "$status"
