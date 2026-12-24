#!/bin/zsh -l
# Runs the Workable watcher: new matches land in the pipeline and the log. No alert;
# they wait in the Inbox. Paths come from this script's own location, so it works wherever the
# repo lives. Personal data is read through the job-search data root
# (JOB_SEARCH_DATA_DIR or the .job-search-data marker).
HERE="${0:A:h}"
cd "$HERE/.." || exit 1
NODE="$(command -v node)" || { echo "$(date) node not found"; exit 1; }
OUT=$("$NODE" local-jobs/workable-watch.mjs --days 3 --json) || { echo "$(date) watcher failed"; exit 1; }
N=$(print -r -- "$OUT" | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).added.length))')
echo "$(date '+%F %T') added=$N"
if [ "$N" -gt 0 ]; then
  print -r -- "$OUT" | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>JSON.parse(s).added.forEach(o=>console.log("  + "+o.company+" | "+o.title+" | "+o.url)))'
fi
