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
  for pid in $("$LSOF" -nP -t -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null); do
    case "$pid" in ''|*[!0-9]*) continue ;; esac
    cwd=$("$LSOF" -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')
    [ "$cwd" = "$real" ] || continue
    case "$(ps -o command= -p "$pid" 2>/dev/null)" in
      *node*" ui/server.mjs"|*node*" $ROOT/ui/server.mjs"|*node*" $real/ui/server.mjs") APP_PID="$pid"; return 0 ;;
    esac
  done
  return 1
}
