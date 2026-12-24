#!/bin/bash
# Starts Ownbuddy for a beginner. Plain words only; command output goes to data/ui-state/launcher.log.
# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
cd "$ROOT" || exit 1

NODE_PAGE="https://nodejs.org/en/download"
TIMEOUT="${LAUNCHER_TIMEOUT:-60}"
POLL="${LAUNCHER_POLL:-1}"

fail() { # message
  say "Problem: $1"
  say ""
  say "Press Return to close this window."
  read -r _ 2>/dev/null
  exit 1
}

say "Ownbuddy"

# A second double-click: just open the page.
if [ "$(probe)" = "ownbuddy" ]; then
  say "Ownbuddy is already running. Opening it in your browser now."
  open "$URL" >>"$LOG" 2>&1
  say "You can close this window."
  exit 0
fi

say "Starting up. This window stays open while Ownbuddy runs."
say ""

# Step 1: Node.js (22.13 or newer, or 23.4 or newer)
say "Step 1 of 4: Checking Node.js (the program that runs Ownbuddy)"
if ! command -v node >/dev/null 2>&1; then
  open "$NODE_PAGE" >>"$LOG" 2>&1
  fail "Node.js is not installed. I opened the download page in your browser. Install it, then double-click Start Ownbuddy again."
fi
ver=$(node -p "process.versions.node" 2>>"$LOG")
major=${ver%%.*}
rest=${ver#*.}
minor=${rest%%.*}
case "$major$minor" in ''|*[!0-9]*) major=0; minor=0 ;; esac
if [ "$major" -gt 23 ] || { [ "$major" -eq 23 ] && [ "$minor" -ge 4 ]; } || { [ "$major" -eq 22 ] && [ "$minor" -ge 13 ]; }; then
  say "OK Node.js is ready."
else
  open "$NODE_PAGE" >>"$LOG" 2>&1
  fail "Your Node.js is too old. Ownbuddy needs version 22.13 or newer. I opened the download page. Install the new one, then double-click Start Ownbuddy again."
fi

# Step 2: git (on a Mac /usr/bin/git is only a stub until Apple's developer tools are installed)
say "Step 2 of 4: Checking git (the program that keeps Ownbuddy up to date)"
git_ok=1
gitpath=$(command -v git 2>/dev/null)
[ -n "$gitpath" ] || git_ok=0
if [ "$git_ok" = 1 ] && [ "$gitpath" = "/usr/bin/git" ] && command -v xcode-select >/dev/null 2>&1 && ! xcode-select -p >>"$LOG" 2>&1; then git_ok=0; fi
[ "$git_ok" = 1 ] && ! git --version >>"$LOG" 2>&1 && git_ok=0
if [ "$git_ok" = 1 ]; then
  say "OK git is ready."
else
  xcode-select --install >>"$LOG" 2>&1
  fail "git is not installed. Apple will now ask to install its developer tools. Click Install, wait until it finishes, then double-click Start Ownbuddy again."
fi

# Step 3: Claude Code (the same fixed places the app looks in)
say "Step 3 of 4: Checking Claude Code (the helper that does the work)"
have_claude() {
  local p places
  # LAUNCHER_CLAUDE_PLACES (colon separated) replaces the fixed places; the tests use it.
  places="${LAUNCHER_CLAUDE_PLACES:-$HOME/.local/bin/claude:$HOME/.claude/local/claude:/opt/homebrew/bin/claude:/usr/local/bin/claude}"
  while [ -n "$places" ]; do
    p=${places%%:*}
    [ -x "$p" ] && return 0
    case "$places" in *:*) places=${places#*:} ;; *) places="" ;; esac
  done
  command -v claude >/dev/null 2>&1
}
if have_claude; then
  say "OK Claude Code is ready."
else
  say "Claude Code is not installed. It is the helper that does the work inside Ownbuddy. Install it now? Type y for yes or n for no, then press Return."
  ans=""
  read -r ans
  case "$ans" in
    y|Y|yes|Yes|YES)
      say "Installing Claude Code from Anthropic. This takes about a minute."
      if ( set -o pipefail; curl --proto '=https' -fsSL https://claude.ai/install.sh | bash >>"$LOG" 2>&1 ); then
        say "OK Claude Code is ready."
      else
        say "Problem: Claude Code did not install. Check your internet and double-click Start Ownbuddy again. Ownbuddy will still open without it."
      fi ;;
    *) say "Skipped. Ownbuddy will still open. The Getting ready card on the Home page explains how to add it later." ;;
  esac
fi

# Step 4: first-time setup, start, open
say "Step 4 of 4: Opening Ownbuddy in your browser"
if [ ! -d node_modules ] || [ package.json -nt node_modules/.package-lock.json ] || { [ -f job-search/package.json ] && [ ! -d job-search/node_modules ]; }; then
  say "Getting Ownbuddy ready for the first time. This takes a few minutes. You can wait here."
  if npm install >>"$LOG" 2>&1; then
    say "OK Ownbuddy is set up."
  else
    fail "Ownbuddy could not finish its first setup. Check your internet connection and double-click Start Ownbuddy again."
  fi
fi

state=$(probe)
if [ "$state" = "ownbuddy" ]; then
  say "Ownbuddy is already running. Opening it in your browser now."
  open "$URL" >>"$LOG" 2>&1
  say "You can close this window."
  exit 0
fi
if [ "$state" = "other" ]; then
  fail "Another program is using the place Ownbuddy needs. Restart your Mac, then double-click Start Ownbuddy again."
fi

# Own process group (set -m) so stop.sh can stop npm and node together.
set -m
PORT="$PORT" npm run ui >>"$LOG" 2>&1 &
SERVER=$!
set +m
printf '%s\n' "$SERVER" >"$PIDFILE"

cleanup() {
  kill -TERM -- "-$SERVER" 2>/dev/null
  rm -f "$PIDFILE"
}
trap 'cleanup; exit 0' HUP INT TERM
trap cleanup EXIT

waited=0
up=0
while [ "$waited" -lt "$TIMEOUT" ]; do
  if [ "$(probe)" = "ownbuddy" ]; then up=1; break; fi
  if ! kill -0 "$SERVER" 2>/dev/null; then break; fi
  sleep "$POLL"
  waited=$((waited + POLL))
done

if [ "$up" != 1 ]; then
  if ! kill -0 "$SERVER" 2>/dev/null && grep -q "already in use" "$LOG" 2>/dev/null; then
    fail "Another program is using the place Ownbuddy needs. Restart your Mac, then double-click Start Ownbuddy again."
  fi
  fail "Ownbuddy did not start. Close this window and double-click Start Ownbuddy again. If it happens twice, send a photo of this window to the person who gave you Ownbuddy."
fi

open "$URL" >>"$LOG" 2>&1
say "OK Ownbuddy is open at $URL"
say ""
say "Ownbuddy is running. Your browser should show it now."
say "Close this window to stop Ownbuddy."
wait "$SERVER"
