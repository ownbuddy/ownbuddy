#!/usr/bin/env bash
# Usage: scripts/merge.sh <pull request number>
# Merges a pull request the founder has approved. It refuses unless:
#   1. every GitHub check on its newest commit passed, and
#   2. all tests passed on this computer for that same commit (npm run test:full).
# It merges exactly that commit. The founder's approval itself is asked for in chat.
# Test-only overrides: MERGE_REPO (no GitHub login used then).
set -u
die() { echo "merge.sh: $*" >&2; exit 1; }
N="${1:-}"
case "$N" in ''|*[!0-9]*) die "give the pull request number. Nothing was merged." ;; esac
REPO="${MERGE_REPO:-ownbuddy/ownbuddy}"
if [ -z "${MERGE_REPO:-}" ]; then
  GH_TOKEN="$(gh auth token -u shamoh19 2>/dev/null)" || true
  [ -n "${GH_TOKEN:-}" ] || die "no GitHub login for shamoh19. Nothing was merged."
  export GH_TOKEN
fi
SHA="$(gh pr view "$N" --repo "$REPO" --json headRefOid --jq .headRefOid)" || die "could not read the pull request. Nothing was merged."
[ -n "$SHA" ] || die "could not read the newest commit. Nothing was merged."
# An unfinished check has an empty conclusion, so its status is looked at first.
JQ='.statusCheckRollup[] | if .status and .status != "COMPLETED" then .status elif (.conclusion // "") != "" then .conclusion else (.state // "unknown") end'
CHECKS="$(gh pr view "$N" --repo "$REPO" --json statusCheckRollup --jq "$JQ")" || die "could not read the checks. Nothing was merged."
[ -n "$CHECKS" ] || die "GitHub shows no checks yet. Nothing was merged."
BAD="$(printf '%s\n' "$CHECKS" | grep -vx SUCCESS || true)"
[ -z "$BAD" ] || die "a GitHub check is not green: $(printf '%s' "$BAD" | tr '\n' ' '). Nothing was merged."
NOTE="$(cat "$(git rev-parse --absolute-git-dir)/ownbuddy-full-check" 2>/dev/null || true)"
[ "$NOTE" = "$SHA" ] || die "all tests have not passed here for ${SHA:0:7}. Run: npm run test:full. Nothing was merged."
gh pr merge "$N" --repo "$REPO" --merge --match-head-commit "$SHA" || die "GitHub refused the merge."
echo "merge.sh: pull request $N merged at ${SHA:0:7}."
