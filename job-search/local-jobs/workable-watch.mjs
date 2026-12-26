#!/usr/bin/env node
// Workable job-search watcher (user layer, zero LLM tokens).
//
// Polls the public jobs.workable.com search API (the same data behind
// https://jobs.workable.com/search?location=Berlin%2C+Germany&day_range=1),
// applies portals.yml title_filter, dedups against scan-history, pipeline.md
// and the tracker, appends new matches to data/pipeline.md → ## Pending, and
// records every posting it saw in data/scan-history.tsv.
//
// Note: the web URL's `filterByProfile=true` needs a Workable login; this
// script uses portals.yml title_filter instead.
//
// Usage: node local-jobs/workable-watch.mjs [--location "Berlin, Germany"] [--days 3] [--dry-run] [--json]

import { readFileSync, existsSync } from 'node:fs';
import {
  buildTitleFilter, appendToScanHistory, appendUnrecordedToScanHistory, atomicWriteFile,
  PORTALS_PATH, SCAN_HISTORY_PATH, PIPELINE_PATH, APPLICATIONS_PATH,
} from '../scan.mjs';
import { loadYaml } from '../lib/yaml-document.mjs';
import { localToday } from '../lib/local-today.mjs';
import { beginJob } from '../lib/own-job.mjs';

const args = process.argv.slice(2);
// First thing: mark the run, or stop while the data is held. --dry-run is used by hand and is not a run.
if (!args.includes('--dry-run') && !beginJob('workable-watch')) {
  if (args.includes('--json')) console.log('{"added":[],"held":true}'); // workable-watch.sh reads this
  process.exit(0);
}
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const LOCATION = opt('--location', 'Berlin, Germany');
const DAYS = Number(opt('--days', '3'));
const DRY = args.includes('--dry-run');
const JSON_OUT = args.includes('--json');
const API = 'https://jobs.workable.com/api/v1/jobs';
const today = localToday();
// Posting fields come from the internet and end up in pipeline.md, which the
// agent reads: one line each, no table pipes, bounded length.
const clean = (v, max = 160) => String(v ?? '').replace(/[\r\n\t|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

async function fetchAll() {
  const jobs = [];
  let token = null;
  for (let page = 0; page < 25; page++) {
    const u = new URL(API);
    u.searchParams.set('location', LOCATION);
    u.searchParams.set('day_range', String(DAYS));
    if (token) u.searchParams.set('pageToken', token);
    const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (job-search workable-watch)', Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Workable API ${res.status}`);
    const d = await res.json();
    jobs.push(...(d.jobs || []));
    token = d.nextPageToken;
    if (!token) break;
  }
  return jobs;
}

const norm = s => String(s || '').toLowerCase()
  .replace(/\((?:m|w|f|d|x|all|gn)[^)]*\)/g, ' ')
  .replace(/\(senior\)|senior|sr\.?/g, ' ')
  .replace(/based in .*|remote|hybrid/g, ' ')
  .replace(/[^a-z0-9äöüß]+/g, ' ').trim();

const portals = loadYaml(readFileSync(PORTALS_PATH, 'utf8'));
const titleOk = buildTitleFilter(portals.title_filter || {});
const history = existsSync(SCAN_HISTORY_PATH) ? readFileSync(SCAN_HISTORY_PATH, 'utf8') : '';
const pipeline = readFileSync(PIPELINE_PATH, 'utf8');
const tracker = existsSync(APPLICATIONS_PATH) ? readFileSync(APPLICATIONS_PATH, 'utf8') : '';
const trackerRows = tracker.split('\n').filter(l => /^\|\s*\d+/.test(l)).map(l => {
  const c = l.split('|').map(x => x.trim());
  return { num: c[1], company: norm(c[3]), roles: c.slice(4, 6).map(norm) };
});

const jobs = await fetchAll();
const added = [], skippedTitle = [], seen = [], tracked = [];
for (const j of jobs) {
  const company = j.company?.title || '?';
  const offer = { url: clean(j.url, 500), title: clean(j.title), company: clean(company), location: clean([j.location?.city, j.workplace].filter(Boolean).join(', ')), source: 'workable-search', posted_at: (j.created || '').slice(0, 10) };
  if (history.includes(j.url) || pipeline.includes(j.url)) { seen.push(offer); continue; }
  if (!titleOk(j.title)) { skippedTitle.push(offer); continue; }
  const nc = norm(company), nt = norm(j.title);
  const hit = trackerRows.find(r => r.company === nc && r.roles.some(x => x && (x.includes(nt) || nt.includes(x))));
  if (hit) { tracked.push({ ...offer, tracker: hit.num }); continue; }
  added.push(offer);
}

if (!DRY) {
  if (added.length) {
    const lines = added.map(o => `- [ ] ${o.url} | ${o.company} | ${o.title} | ${o.location} | posted: ${o.posted_at} | via workable-search`).join('\n');
    const text = pipeline.replace(/^## Pending\n/m, m => `${m}${lines}\n`);
    atomicWriteFile(PIPELINE_PATH, text);
    await appendToScanHistory(added, today, 'added');
  }
  if (skippedTitle.length) await appendUnrecordedToScanHistory(skippedTitle, today, 'skipped_title');
  if (tracked.length) await appendUnrecordedToScanHistory(tracked, today, 'skipped_dup');
}

const out = { location: LOCATION, days: DAYS, fetched: jobs.length, added, tracked, skipped_title: skippedTitle.length, already_seen: seen.length, dry_run: DRY };
if (JSON_OUT) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`Workable "${LOCATION}" last ${DAYS}d: ${jobs.length} fetched, ${added.length} new → pipeline, ${tracked.length} already tracked, ${skippedTitle.length} title-filtered, ${seen.length} seen before${DRY ? ' (dry run)' : ''}`);
  for (const o of added) console.log(`  + ${o.company} | ${o.title} | ${o.url}`);
  for (const o of tracked) console.log(`  = #${o.tracker} ${o.company} | ${o.title}`);
}
