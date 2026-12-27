#!/bin/zsh
# Installs the two local background jobs for this checkout:
#   io.ownbuddy.workable-watch       every 2 hours: new Workable Berlin jobs into the pipeline
#   io.ownbuddy.interview-reminder   09:00 and 18:00: notification for interviews tomorrow
# Paths are worked out from this script's location; logs go to the data folder.
# Usage: install-launchd.sh --dry-run   print the job files, change nothing
#        install-launchd.sh             write them to ~/Library/LaunchAgents and load them
#        install-launchd.sh --remove    unload and remove them
# One more word (workable-watch or interview-reminder) does the same for that job only.
set -euo pipefail
CO="${0:A:h:h}"                                   # .../ownbuddy/job-search
DATA="${JOB_SEARCH_DATA_DIR:-$(head -1 "$CO/.job-search-data" 2>/dev/null || true)}"
[[ -z "$DATA" || "$DATA" == /* ]] || DATA="$CO/$DATA"   # a relative marker (../data/career) is read from the module folder
[[ -z "$DATA" ]] || DATA="${DATA:A}"                     # absolute, normalised: this is what goes into the plists
# A new person has no career folder yet. Turning a job on makes it when only it is missing: the data folder itself (the set
# one, else data beside this module) must be there. The data folder is never made, and nothing is made through a link that
# leads nowhere (a disk that is not plugged in).
NEW_PERSON=""
for base in "${OWNBUDDY_DATA_DIR:-}" "${CO:h}/data"; do
  [[ -n "$base" && -d "$base" && ! -e "$DATA" && ! -L "$base/career" && "$DATA" == "${base:A}/career" ]] && NEW_PERSON=1
done
# Turning off needs neither the data folder nor node: it only takes jobs out.
[[ "${1:-}" == --remove ]] || [[ -n "$DATA" && ( -d "$DATA" || -n "$NEW_PERSON" ) ]] || { echo "Data folder not found: set JOB_SEARCH_DATA_DIR or job-search/.job-search-data"; exit 1; }
NODE="$(zsh -lc 'command -v node' || true)"
[[ "${1:-}" == --remove || -x "$NODE" ]] || { echo "node not found in a login shell"; exit 1; }
JOB_PATH="${NODE:h}:/usr/bin:/bin:/usr/sbin:/sbin"
AGENTS="$HOME/Library/LaunchAgents"
xml() { local v="${1//&/&amp;}"; v="${v//</&lt;}"; print -r -- "${v//>/&gt;}"; }
CO_X="$(xml "$CO")"; DATA_X="$(xml "$DATA")"; NODE_X="$(xml "$NODE")"; PATH_X="$(xml "$JOB_PATH")"
MODE="${1:-}"; ONLY=""; EXTRA=""
case "$MODE" in
  workable-watch|interview-reminder) ONLY="$MODE"; MODE=""; EXTRA="${2:-}" ;;
  --dry-run|--remove) ONLY="${2:-}"; EXTRA="${3:-}" ;;
  "") EXTRA="${2:-}" ;;
esac
case "$ONLY" in ""|workable-watch|interview-reminder) ;; *) echo "unknown option $ONLY"; exit 1 ;; esac
[[ -z "$EXTRA" ]] || { echo "unknown option $EXTRA"; exit 1; }

plist() { # label program-args-xml schedule-xml log
  cat <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key> <string>$1</string>
  <key>ProgramArguments</key>
  <array>$2</array>
  <key>WorkingDirectory</key> <string>$CO_X</string>
  <key>EnvironmentVariables</key>
  <dict><key>JOB_SEARCH_DATA_DIR</key> <string>$DATA_X</string><key>PATH</key> <string>$PATH_X</string></dict>
  $3
  <key>RunAtLoad</key> <true/>
  <key>StandardOutPath</key> <string>$4</string>
  <key>StandardErrorPath</key> <string>$4</string>
</dict>
</plist>
XML
}

# The same job under the name before Ownbuddy, so that nothing runs twice.
drop_earlier() {
  local old="io.life-ops.${1#io.ownbuddy.}"
  [[ -f "$AGENTS/$old.plist" ]] || return 0
  release "$old"
  rm -f "$AGENTS/$old.plist"; echo "removed $old"
}

W_LABEL=io.ownbuddy.workable-watch
R_LABEL=io.ownbuddy.interview-reminder
W=$(plist $W_LABEL "<string>/bin/zsh</string><string>-l</string><string>$CO_X/local-jobs/workable-watch.sh</string>" \
  "<key>StartInterval</key> <integer>7200</integer>" "$DATA_X/data/workable-watch.log")
R=$(plist $R_LABEL "<string>$NODE_X</string><string>$CO_X/local-jobs/interview-reminder.mjs</string>" \
  "<key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
    <dict><key>Hour</key><integer>18</integer><key>Minute</key><integer>0</integer></dict>
  </array>" "$DATA_X/data/interview-reminder.log")

LABELS=($W_LABEL $R_LABEL)
[[ -z "$ONLY" ]] || LABELS=(io.ownbuddy.$ONLY)

# bootout can return before launchd drops the old job, so retry bootstrap briefly.
load() { # plist
  local attempt
  for attempt in 1 2 3 4 5; do
    launchctl bootstrap "gui/$(id -u)" "$1" && return 0
    (( attempt == 5 )) || sleep 1
  done
  return 1
}

# Takes a job out of launchd before its file goes. When one job is turned off, this goes on only once launchd has let go
# (bootout can return before that), so a refused turn off keeps the file and the switch.
release() { # label
  local attempt
  launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
  [[ "$MODE" == --remove && -n "$ONLY" ]] || return 0
  for attempt in 1 2 3 4 5; do
    launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1 || return 0
    (( attempt == 5 )) || sleep 1
  done
  echo "$1 is still running and was not removed" >&2
  exit 1
}

case "$MODE" in
  --dry-run)
    case "$ONLY" in
      workable-watch) print -r -- "$W" ;;
      interview-reminder) print -r -- "$R" ;;
      *) print -r -- "$W"; echo; print -r -- "$R" ;;
    esac ;;
  --remove)
    for l in $LABELS; do
      release "$l"
      rm -f "$AGENTS/$l.plist"; echo "removed $l"
      drop_earlier "$l"
    done ;;
  "")
    mkdir -p "$AGENTS" "$DATA/data"   # the second: where the logs go
    TMP="$(mktemp -d)"
    print -r -- "$W" > "$TMP/$W_LABEL.plist"; print -r -- "$R" > "$TMP/$R_LABEL.plist"
    for l in $LABELS; do plutil -lint "$TMP/$l.plist" >/dev/null; done   # check both before touching anything
    if [[ -z "$ONLY" ]]; then
      for l in $LABELS; do
        mv "$TMP/$l.plist" "$AGENTS/$l.plist"
        launchctl bootout "gui/$(id -u)/$l" 2>/dev/null || true
        launchctl bootstrap "gui/$(id -u)" "$AGENTS/$l.plist"; echo "loaded $l"
        drop_earlier "$l"
      done
    else
      l=$LABELS[1]; PLIST="$AGENTS/$l.plist"; OLD=""
      if [[ -f "$PLIST" ]]; then OLD="$TMP/old.plist"; cp "$PLIST" "$OLD"; fi
      # Until the new job is loaded, any exit (failure, INT, TERM, HUP) puts the old one back.
      rollback() {
        if [[ -n "$OLD" ]]; then mv "$OLD" "$PLIST"; load "$PLIST" >/dev/null 2>&1 || true
        else rm -f "$PLIST"; fi
      }
      trap rollback EXIT
      trap 'exit 1' INT TERM HUP
      mv "$TMP/$l.plist" "$PLIST"
      launchctl bootout "gui/$(id -u)/$l" 2>/dev/null || true
      load "$PLIST" || { echo "launchctl bootstrap failed; a logged-in GUI session is required" >&2; exit 1; }
      trap - EXIT
      echo "loaded $l"
      drop_earlier "$l"
    fi ;;
  *) echo "unknown option $MODE"; exit 1 ;;
esac
