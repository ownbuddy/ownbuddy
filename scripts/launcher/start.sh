#!/bin/bash
# Starts Ownbuddy for a beginner. Plain words only; command output goes to data/ui-state/launcher.log.
# shellcheck source=common.sh
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd) # before the cd below
. "$HERE/common.sh"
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
if node_new_enough "$ver"; then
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
  say "Claude Code is not installed. It is the helper that does the work inside Ownbuddy, and it needs a paid Claude plan. Without one, type n: every part except Job hunt also works with Ollama, which is free. Install it now? Type y for yes or n for no, then press Return."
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
set_up() {
  needs_packages || return 0
  say "Getting Ownbuddy ready for the first time. This takes a few minutes. You can wait here."
  if install_packages; then
    say "OK Ownbuddy is set up."
  else
    fail "Ownbuddy could not finish its first setup. Check your internet connection and double-click Start Ownbuddy again."
  fi
}

# A brand new person on a Mac: no packages yet (or a first set-up that was cut off) and nothing in the data folder except
# the launcher's own files. Asked before anything is installed.
new_person() {
  case "$OSTYPE" in darwin*) ;; *) return 1 ;; esac
  [ -e "$INSTALLING" ] || { [ ! -d node_modules ] && [ ! -d job-search/node_modules ]; } || return 1
  [ -z "$(ls -A "$DATA" 2>/dev/null | grep -v -x -e ui-state -e .DS_Store)" ] &&
    [ -z "$(ls -A "$STATE" 2>/dev/null | grep -v -e '^launcher\.' -e '^\.DS_Store$')" ]
}

# Makes the Mac app, opens it and waits until it has started Ownbuddy. When it returns 1, WHY is the line to show.
open_in_app() {
  local made=0 waited=0
  WHY="The app could not be made this time."
  PORT="$PORT" node "$HERE/../mac-app/make.mjs" make --first-setup --json >>"$LOG" 2>&1 && made=1
  # A new person never gets the line about the app on Home. Written the way the pages write it: other keys stay.
  node --input-type=module -e 'const { pathToFileURL } = await import("node:url");
const { writeSettings } = await import(pathToFileURL(process.argv[1]).href);
writeSettings(process.argv[2], { macAppNotice: true });' "$HERE/../../ui/src/run/claude.mjs" "$STATE" >>"$LOG" 2>&1
  [ "$made" = 1 ] || return 1
  say "OK The app is made."
  say "Opening Ownbuddy in its own window."
  WHY="The app did not open."
  PORT="$PORT" node "$HERE/../mac-app/make.mjs" open --json >>"$LOG" 2>&1 || return 1
  while :; do
    case "$(PORT="$PORT" bash "$HERE/app.sh" state 2>>"$LOG")" in ours\ *) return 0 ;; esac
    [ "$waited" -lt "$TIMEOUT" ] || break # that was one more look after the last wait
    sleep "$POLL"
    waited=$((waited + POLL))
  done
  log "The app was opened, but no Ownbuddy answered in $TIMEOUT seconds."
  return 1
}

if new_person; then
  set_up
  say "Step 4 of 4: Making your Ownbuddy app"
  say "This takes less than a minute. You can wait here."
  if open_in_app; then
    say ""
    say "OK Ownbuddy is open."
    say "Next time, open Ownbuddy from the Applications folder inside your home folder."
    say "You can also find it with Spotlight, the magnifying glass at the top right of your screen."
    say "You can close this window."
    exit 0
  fi
  say "$WHY"
  say "That is fine. Ownbuddy will open in your browser."
  say "You can try again later in Settings, under Mac app."
fi

say "Step 4 of 4: Opening Ownbuddy in your browser"
set_up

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
