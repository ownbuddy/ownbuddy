#!/bin/bash
# Stops the Ownbuddy that start.sh started from this folder. Never touches any other program.
# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

stopped=0
if our_pid; then
  kill -TERM -- "-$OUR_PID" 2>/dev/null
  i=0
  while kill -0 "$OUR_PID" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.25; i=$((i + 1)); done
  kill -0 "$OUR_PID" 2>/dev/null && kill -KILL -- "-$OUR_PID" 2>/dev/null
  stopped=1
fi
# The app that restarted itself after an update: that one process only, never its group.
if app_pid; then
  first="$APP_PID"
  kill -TERM "$first" 2>/dev/null
  i=0
  while kill -0 "$first" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.25; i=$((i + 1)); done
  app_pid && [ "$APP_PID" = "$first" ] && kill -KILL "$first" 2>/dev/null
  stopped=1
fi
rm -f "$PIDFILE"
if [ "$stopped" = 1 ]; then
  say "Ownbuddy is stopped. You can close this window."
else
  say "Ownbuddy was not running. Nothing to stop."
fi
