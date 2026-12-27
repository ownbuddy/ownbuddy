# Shared by start.sh and stop.sh (sourced). bash 3.2 compatible.
ROOT="${LAUNCHER_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
DATA="${OWNBUDDY_DATA_DIR:-${LIFE_OPS_DATA_DIR:-$ROOT/data}}" # the second is the earlier name
STATE="$DATA/ui-state"
PIDFILE="$STATE/launcher.pid"
LOG="$STATE/launcher.log"
PORT="${PORT:-3100}"
URL="http://localhost:$PORT"
mkdir -p "$STATE" 2>/dev/null

say() { printf '%s\n' "$*"; }
log() { printf '%s\n' "$*" >>"$LOG" 2>/dev/null; }

# Prints ownbuddy, other (something else answers) or none (nothing answers).
probe() {
  local body
  # ?probe=1 tells the app this is not a person, so a note that shows once is not used up here
  body=$(curl -fsS --max-time 3 "$URL/?probe=1" 2>>"$LOG") || { echo none; return; }
  case "$body" in
    *"- Ownbuddy</title>"*|*"- LifeOps</title>"*|*"- life-ops</title>"*) echo ownbuddy ;; # the others are earlier names, so a copy that is still open is found
    *) echo other ;;
  esac
}

# True when the pid file holds a live npm run ui that leads its own process group (the one we started).
our_pid() {
  local pid pgid
  [ -f "$PIDFILE" ] || return 1
  pid=$(cat "$PIDFILE" 2>/dev/null)
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$pid" 2>/dev/null || return 1
  pgid=$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')
  [ "$pgid" = "$pid" ] || return 1
  # A pid left behind by a crash can be reused by another program: only accept the npm run ui we started.
  case "$(ps -o command= -p "$pid" 2>/dev/null)" in *"npm"*" run ui"*) ;; *) return 1 ;; esac
  OUR_PID="$pid"
}

LSOF="$(command -v lsof 2>/dev/null || echo /usr/sbin/lsof)"

# True when what listens on PORT is the app of THIS folder. After Update now the app restarts itself, so it is no longer
# the process in the pid file. All three must fit: it listens on PORT, it runs in this very folder (not a folder inside
# it), and it is node running this folder's ui/server.mjs. Anything else is never touched.
app_pid() {
  local pid cwd real
  real=$(cd "$ROOT" 2>/dev/null && pwd -P) || return 1
  LISTENERS=$("$LSOF" -nP -t -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null) # app.sh reads this too
  for pid in $LISTENERS; do
    case "$pid" in ''|*[!0-9]*) continue ;; esac
    cwd=$("$LSOF" -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')
    [ "$cwd" = "$real" ] || continue
    case "$(ps -o command= -p "$pid" 2>/dev/null)" in
      *node*" ui/server.mjs"|*node*" $ROOT/ui/server.mjs"|*node*" $real/ui/server.mjs") APP_PID="$pid"; return 0 ;;
    esac
  done
  return 1
}

# True when Node.js version $1 is new enough: 22.13 or newer, or 23.4 or newer.
node_new_enough() {
  local major minor rest
  major=${1%%.*}
  rest=${1#*.}
  minor=${rest%%.*}
  case "$major$minor" in ''|*[!0-9]*) return 1 ;; esac
  [ "$major" -gt 23 ] || { [ "$major" -eq 23 ] && [ "$minor" -ge 4 ]; } || { [ "$major" -eq 22 ] && [ "$minor" -ge 13 ]; }
}

# The mark stays when npm was cut off or failed, so a half done set-up is done again.
INSTALLING="$STATE/launcher.installing"
# What npm really writes: the root package.json has no packages, so it never gets a node_modules of its own. Everything
# is in job-search, and npm writes this file there when an install ends.
INSTALLED=job-search/node_modules/.package-lock.json

# Both are called from inside ROOT.
needs_packages() {
  [ -e "$INSTALLING" ] || [ ! -f "$INSTALLED" ] || [ package.json -nt "$INSTALLED" ] || [ job-search/package.json -nt "$INSTALLED" ]
}
install_packages() {
  : >"$INSTALLING"
  npm install >>"$LOG" 2>&1 || return 1
  [ -f "$INSTALLED" ] && touch "$INSTALLED" # also when npm had nothing to change, so the next start asks nothing
  rm -f "$INSTALLING"
}

# Stops the server app_pid has just found (APP_PID): that one process only, never its group.
stop_app() {
  local first="$APP_PID" i=0
  kill -TERM "$first" 2>/dev/null
  while kill -0 "$first" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.25; i=$((i + 1)); done
  app_pid && [ "$APP_PID" = "$first" ] && kill -KILL "$first" 2>/dev/null
}
