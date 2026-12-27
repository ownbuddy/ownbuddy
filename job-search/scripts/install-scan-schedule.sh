#!/bin/sh
# Adapted from the job-search web dashboard.
# Install the 15-minute scheduled-scan worker for the current user.
# macOS: launchd LaunchAgent. Linux: one marked crontab line. With the word remove, it takes the schedule away.
set -eu

LABEL=io.ownbuddy.scheduled-scan
MARKER='# ownbuddy recurring scan'
# The names before Ownbuddy: a schedule turned on then is replaced or removed too, so no search runs twice.
EARLIER_LABEL=io.life-ops.scheduled-scan
EARLIER_MARKER='# life-ops recurring scan'
# bootout can return before launchd drops the job, so look a few times. A job it keeps stays with its file.
wait_gone() {
  for ATTEMPT in 1 2 3 4 5; do
    launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1 || return 0
    if [ "$ATTEMPT" -eq 5 ]; then
      echo "the schedule is still running and was not removed" >&2
      exit 1
    fi
    sleep 1
  done
}
REMOVING=
drop_earlier_agent() {
  [ -f "$HOME/Library/LaunchAgents/$EARLIER_LABEL.plist" ] || return 0
  launchctl bootout "gui/$(id -u)/$EARLIER_LABEL" >/dev/null 2>&1 || true
  [ -z "$REMOVING" ] || wait_gone "$EARLIER_LABEL"
  rm -f "$HOME/Library/LaunchAgents/$EARLIER_LABEL.plist"
}

if [ "$(id -u)" -eq 0 ]; then
  echo "must not run as root: the scan schedule belongs to the current user" >&2
  exit 1
fi

OS=$(uname -s)
case "$OS" in
  Darwin | Linux) ;;
  *) echo "unsupported OS: $OS" >&2; exit 1 ;;
esac

# Puts the current crontab in $TMP. Only "no crontab" counts as an empty one; any other failure stops here.
read_crontab() {
  HAD_CRONTAB=1
  if ! crontab -l >"$TMP" 2>"$ERR"; then
    if grep -q 'no crontab' "$ERR"; then
      : >"$TMP"
      HAD_CRONTAB=0
    else
      cat "$ERR" >&2
      exit 1
    fi
  fi
}
# Writes $TMP without our line to $NEW. grep exits 1 when no line remains; any higher code is a failure, and
# then the crontab must not be written.
drop_our_line() {
  CODE=0
  grep -v -F -e "$MARKER" -e "$EARLIER_MARKER" "$TMP" >"$NEW" || CODE=$?
  if [ "$CODE" -gt 1 ]; then
    echo "could not read the current crontab; nothing was changed" >&2
    exit 1
  fi
}

# "remove" takes the schedule away again; saved scans are kept.
if [ "${1:-}" = remove ]; then
  if [ "$OS" = Darwin ]; then
    launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
    wait_gone "$LABEL"
    REMOVING=yes
    rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
    drop_earlier_agent
  else
    TMP=$(mktemp)
    ERR=$(mktemp)
    NEW=$(mktemp)
    trap 'rm -f "$TMP" "$ERR" "$NEW"' EXIT
    read_crontab
    if [ "$HAD_CRONTAB" -eq 1 ]; then
      drop_our_line
      crontab - <"$NEW"
    fi
  fi
  echo "Removed $LABEL."
  exit 0
fi

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUNNER="$ROOT/scheduled-scans-runner.mjs"
if [ ! -f "$RUNNER" ]; then
  echo "runner not found: $RUNNER" >&2
  exit 1
fi

NODE=$(command -v node || true)
if [ -z "$NODE" ]; then
  echo "node not found on PATH" >&2
  exit 1
fi

# Pin the real binary: version-manager shims and fnm per-shell paths do not survive reboot,
# and the runner already spawns scans with process.execPath.
NODE=$("$NODE" -e 'process.stdout.write(process.execPath)')

# Keep the runner on the same store as the web app: schedulers start with a minimal
# environment, so bake in the path overrides that are set now.
ENV_PREFIX=""
: "${OWNBUDDY_DATA_DIR:=${LIFE_OPS_DATA_DIR:-}}" # the second is the earlier name
for VAR in JOB_SEARCH_ROOT JOB_SEARCH_DATA_DIR OWNBUDDY_DATA_DIR JOB_SEARCH_SCHEDULED_JOBS_PATH; do
  eval "VALUE=\${$VAR:-}"
  [ -n "$VALUE" ] || continue
  case "$VALUE" in
    *"'"*) echo "$VAR must not contain a single quote" >&2; exit 1 ;;
  esac
  ENV_PREFIX="$ENV_PREFIX$VAR='$VALUE' "
done

# The web app and the runner share this store path; the tick file and log live beside it.
STORE=$("$NODE" --input-type=module -e '
import { pathToFileURL } from "node:url";
const root = process.argv[1];
const { getJobSearchRoot } = await import(pathToFileURL(root + "/path-resolver.mjs"));
const { scheduledStorePath } = await import(pathToFileURL(root + "/lib/scheduled/jobs.mjs"));
console.log(scheduledStorePath(getJobSearchRoot()));
' "$ROOT")
if [ -z "$STORE" ]; then
  echo "could not resolve the scheduled jobs store path" >&2
  exit 1
fi

# The command quotes paths with single quotes, so a quote in a path cannot be escaped.
case "$ROOT$NODE$STORE" in
  *"'"*) echo "paths containing a single quote are not supported" >&2; exit 1 ;;
esac

mkdir -p "$(dirname "$STORE")"

# The tick file records the last check time for the status banner.
TICK="touch '$STORE.tick'"
RUN="$ENV_PREFIX'$NODE' 'scheduled-scans-runner.mjs' >/dev/null 2>>'$(dirname "$STORE")/scheduled-jobs.log'"
CMD="cd '$ROOT' && $TICK && $RUN"

xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

if [ "$OS" = Darwin ]; then
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  mkdir -p "$(dirname "$PLIST")"
  BACKUP=
  if [ -f "$PLIST" ]; then
    BACKUP=$(mktemp)
    cp "$PLIST" "$BACKUP"
  fi
  # Until bootstrap succeeds, any exit (failure, INT, TERM, HUP) restores the previous schedule.
  rollback() {
    if [ -n "$BACKUP" ]; then
      mv "$BACKUP" "$PLIST"
      launchctl bootstrap "gui/$(id -u)" "$PLIST" >/dev/null 2>&1 || true
    else
      rm -f "$PLIST"
    fi
  }
  trap rollback EXIT
  trap 'exit 1' INT TERM HUP
  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>$(xml_escape "$CMD")</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$(xml_escape "$ROOT")</string>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Minute</key><integer>0</integer></dict>
    <dict><key>Minute</key><integer>15</integer></dict>
    <dict><key>Minute</key><integer>30</integer></dict>
    <dict><key>Minute</key><integer>45</integer></dict>
  </array>
</dict>
</plist>
EOF
  launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  # bootout can return before launchd drops the old job, so retry bootstrap briefly.
  BOOTSTRAPPED=0
  for ATTEMPT in 1 2 3 4 5; do
    if launchctl bootstrap "gui/$(id -u)" "$PLIST"; then
      BOOTSTRAPPED=1
      break
    fi
    [ "$ATTEMPT" -lt 5 ] && sleep 1
  done
  if [ "$BOOTSTRAPPED" -ne 1 ]; then
    echo "launchctl bootstrap failed; a logged-in GUI session is required" >&2
    exit 1
  fi
  trap - EXIT
  rm -f "$BACKUP"
  drop_earlier_agent
  echo "Installed $LABEL (launchd, every 15 minutes)."
else
  TMP=$(mktemp)
  ERR=$(mktemp)
  NEW=$(mktemp)
  trap 'rm -f "$TMP" "$ERR" "$NEW"' EXIT

  read_crontab
  drop_our_line
  # cron treats an unescaped % as a newline.
  CRON_CMD=$(printf '%s' "$CMD" | sed 's/%/\\%/g')
  printf '*/15 * * * * %s %s\n' "$CRON_CMD" "$MARKER" >>"$NEW"
  crontab - <"$NEW"
  echo "Installed $MARKER (cron, every 15 minutes)."
fi
