#!/bin/bash
# Start, stop and "whose server is this" for the Mac app. bash 3.2 compatible.
#   app.sh state              none | ours <pid> | coming <pid> | copy <folder name> | other
#   app.sh start [again]      node <path>, packages, then started <pid> | ours <pid> | fail <code>
#                             (again: the app has just lost a server, so look twice before starting)
#   app.sh stop <pid>         stopped | not-ours (the pid of this folder's server, listening or still coming)
# One line per fact on standard output. An older app may read these answers: only add to them.
# The app gives: PORT, OWNBUDDY_DATA_DIR (if saved), OWNBUDDY_APP_TOKEN, and OWNBUDDY_APP_NODE (the saved node path).
export LANG=en_US.UTF-8 # lsof writes a folder name with an accent as codes without it, and the folder is then not known
unset LC_ALL LC_CTYPE
PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"
# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
cd "$ROOT" || exit 1
REAL=$(pwd -P)

CHILD="" # the process group to take along when the app stops this script
quit() {
  local i=0
  if [ -n "$CHILD" ]; then
    kill -TERM -- "-$CHILD" 2>/dev/null
    while kill -0 -- "-$CHILD" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.25; i=$((i + 1)); done
    kill -KILL -- "-$CHILD" 2>/dev/null
  fi
  exit 1
}
trap quit HUP INT TERM

cwd_of() { "$LSOF" -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'; }
is_server() { # node running ui/server.mjs, in any folder; not the shell npm starts it through
  case "$(ps -o command= -p "$1" 2>/dev/null)" in
    *" -c "*) return 1 ;;
    *node*" ui/server.mjs"|*node*" "*"/ui/server.mjs") return 0 ;;
  esac
  return 1
}

# Who holds the port, when app_pid has just found no server of ours there. Sets ANSWER, or returns 1 when the port is free.
port_holder() {
  local pid cwd name held=0
  for pid in $LISTENERS; do
    cwd=$(cwd_of "$pid")
    [ -n "$cwd" ] || continue # it has just ended
    held=1
    if [ "$cwd" != "$REAL" ] && is_server "$pid"; then
      name=$(printf '%s' "${cwd##*/}" | tr -d '[:cntrl:]')
      ANSWER="copy $name"
      return 0
    fi
  done
  # lsof does not show the programs of another person on this Mac, so also try to connect
  [ "$held" = 1 ] || (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null || return 1
  ANSWER=other
  app_pid && ANSWER="ours $APP_PID" # our own server took the port while we were looking
  return 0
}

# True when the pid is this folder's server that has not opened a port yet ("coming"). Sets LISTENS when it has one.
is_coming() {
  LISTENS=0
  [ "$(cwd_of "$1")" = "$REAL" ] && is_server "$1" || return 1
  [ -z "$("$LSOF" -nP -a -p "$1" -iTCP -sTCP:LISTEN -t 2>/dev/null)" ] || { LISTENS=1; return 1; }
}

# Stops a coming server (quit right after a start): TERM, and KILL only while it is still this folder's server.
stop_coming() {
  local i=0
  kill -TERM "$1" 2>/dev/null
  while kill -0 "$1" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.25; i=$((i + 1)); done
  if is_coming "$1" || { app_pid && [ "$APP_PID" = "$1" ]; }; then kill -KILL "$1" 2>/dev/null; fi
}

look() { # sets ANSWER
  local pid late=0
  if app_pid; then ANSWER="ours $APP_PID"; return; fi
  port_holder && return
  for pid in $(pgrep -f 'ui/server\.mjs' 2>/dev/null); do
    # one that listens serves another port, or it has opened ours since the first look
    is_coming "$pid" || { [ "$LISTENS" = 0 ] || late=1; continue; }
    ANSWER="coming $pid"
    return
  done
  [ "$late" = 1 ] && app_pid && { ANSWER="ours $APP_PID"; return; }
  ANSWER=none
}

try_node() { # path: sets NODE when it is new enough, NODE_OLD when it is a node but too old
  local ver
  case "$1" in /*) ;; *) return 1 ;; esac
  [ -f "$1" ] && [ -x "$1" ] || return 1
  ver=$("$1" -p process.versions.node 2>>"$LOG" </dev/null)
  [ -n "$ver" ] || return 1
  if node_new_enough "$ver"; then NODE="$1"; return 0; fi
  NODE_OLD=1
  return 1
}
newest_nvm() {
  local v
  v=$(ls "$HOME/.nvm/versions/node" 2>/dev/null | sed -n 's/^v\([0-9][0-9.]*\)$/\1/p' | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)
  [ -n "$v" ] && printf '%s\n' "$HOME/.nvm/versions/node/v$v/bin/node"
}
# Asks the person's own shell, for a node set up in a way not listed above. Sets FOUND.
shell_node() {
  local sh="${SHELL:-/bin/zsh}" out="$STATE/launcher.shell.$$" i=0 most=$((${LAUNCHER_SHELL_SECONDS:-5} * 10))
  FOUND=""
  [ -x "$sh" ] || return 1
  set -m
  "$sh" -lic 'echo OWNBUDDY_NODE_IS; command -v node' </dev/null >"$out" 2>/dev/null &
  CHILD=$!
  set +m
  while kill -0 "$CHILD" 2>/dev/null && [ "$i" -lt "$most" ]; do sleep 0.1; i=$((i + 1)); done
  kill -KILL -- "-$CHILD" 2>/dev/null
  CHILD=""
  FOUND=$(sed -n '/^OWNBUDDY_NODE_IS$/{n;p;}' "$out" 2>/dev/null)
  rm -f "$out"
}
find_node() {
  local p places
  NODE=""
  NODE_OLD=0
  try_node "${OWNBUDDY_APP_NODE:-}" && return 0
  # LAUNCHER_NODE_PLACES (colon separated) replaces the fixed places; the tests use it.
  places="${LAUNCHER_NODE_PLACES:-/opt/homebrew/bin/node:/usr/local/bin/node}"
  while [ -n "$places" ]; do
    p=${places%%:*}
    try_node "$p" && return 0
    case "$places" in *:*) places=${places#*:} ;; *) places="" ;; esac
  done
  try_node "$(newest_nvm)" && return 0
  try_node "$HOME/.volta/bin/node" && return 0
  shell_node
  try_node "$FOUND"
}

answer_unless_none() { # ends the script when there is nothing to start
  case "$ANSWER" in
    none) return ;;
    ours\ *) say "$ANSWER" ;;
    coming\ *) say "ours ${ANSWER#coming }" ;; # it is on its way: join it
    *) say "fail $ANSWER"; exit 1 ;;
  esac
  exit 0
}

start() { # "again" or nothing
  local server_path status
  look
  answer_unless_none
  if [ "$1" = again ]; then
    sleep 2
    look
    answer_unless_none
  fi
  if ! find_node; then
    if [ "$NODE_OLD" = 1 ]; then say "fail node-old"; else say "fail node-missing"; fi
    exit 1
  fi
  say "node $NODE"
  server_path="${NODE%/*}:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  unset OWNBUDDY_APP_NODE
  if needs_packages; then
    set -m
    PATH="$server_path" install_packages </dev/null >>"$LOG" 2>&1 &
    CHILD=$!
    set +m
    say packages # only now: whoever stops this script after reading it also stops the install
    wait "$CHILD"
    status=$?
    CHILD=""
    [ "$status" = 0 ] || { say "fail packages"; exit 1; }
    look # the set-up takes minutes: someone else may have started it meanwhile
    answer_unless_none
  fi
  # Its own process group, and nothing of ours left open, so it goes on when this script ends.
  set -m
  PATH="$server_path" PORT="$PORT" "$NODE" ui/server.mjs </dev/null >>"$LOG" 2>&1 &
  say "started $!"
  set +m
}

case "$1" in
  state) look; say "$ANSWER" ;;
  start) start "$2" ;;
  stop)
    case "$2" in ''|*[!0-9]*) say not-ours; exit 0 ;; esac
    if app_pid && [ "$APP_PID" = "$2" ]; then stop_app; say stopped
    elif is_coming "$2"; then stop_coming "$2"; say stopped
    elif app_pid && [ "$APP_PID" = "$2" ]; then stop_app; say stopped # it opened the port while we were looking
    else say not-ours; fi ;;
  *) echo "usage: app.sh state | start [again] | stop <pid>" >&2; exit 2 ;;
esac
