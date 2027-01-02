// The Scheduled tab of Find jobs: saved scans that run by themselves when the founder installs the schedule.
// Every new scan is created paused. The page only shows the install command; it never runs it and never calls launchctl.
import { localTime } from '../time.mjs';
import { join } from 'node:path';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { app, html, raw, empty, strip, tabs } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { plural } from '../text.mjs';
import { ATS_SOURCES, ATS_LABEL } from '../data/explore.mjs';
import { readScheduled } from '../data/scan-data.mjs';
import { readRunResults } from '../data/scan-data.mjs';
import { matchesText } from '../list.mjs';
import { scanFields } from './career-scan-fields.mjs';
import { scheduleRefusal } from '../jobs-wiring.mjs';

const PATH = '/career/scan';
const BACK = `${PATH}?tab=scheduled`;
const opt = (value, label, on) => html`<option value="${value}"${on ? raw(' selected') : ''}>${label}</option>`;

const SHOW = [['all', app('All scans')], ['active', 'Active'], ['paused', 'Paused']];
const RUN_WORD = { queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' };
const when = (iso) => (iso ? localTime(String(iso)) : 'never');

function scheduleFields(job, csrf) {
  const f = job?.filters ?? undefined;
  return html`${csrfInput(csrf)}<input type="hidden" name="back" value="${BACK}">${job ? html`<input type="hidden" name="id" value="${job.id}">` : ''}
<div><label for="name${job?.id ?? ''}">Name</label><input type="text" id="name${job?.id ?? ''}" name="name" value="${job?.name ?? ''}" maxlength="80" required></div>
<div><label for="every${job?.id ?? ''}">Every</label><input type="number" id="every${job?.id ?? ''}" name="every" min="1" max="10000" value="${job?.every ?? 1}"></div>
<div><label for="unit${job?.id ?? ''}">Unit</label><select id="unit${job?.id ?? ''}" name="unit">${['minutes', 'hours', 'days'].map((u) => opt(u, u, (job?.unit ?? 'days') === u))}</select></div>
${job ? html`<input type="hidden" name="timezone" value="${job.timezone}">` : ''}
${scanFields(f)}`;
}

// The runs of one scheduled scan started from this page (kind scheduled-run), newest first. Read only.
function historyOf(job, ctx) {
  const stateDir = join(ctx.dataDir, 'ui-state');
  const runs = (ctx.runs?.list() ?? []).filter((r) => r.kind === 'scheduled-run' && r.params?.id === job.id).slice(0, 10);
  if (runs.length === 0) return html`<p class="note">No runs started from this page yet.</p>`;
  return html`<ul class="run-history">${runs.map((r) => {
    const sum = r.status === 'done' ? readRunResults(stateDir, r.id)?.summary : null;
    const found = sum && Number.isFinite(sum.found) ? ` · ${plural(sum.found, 'role')} found` : '';
    return html`<li>${when(r.startedAt || r.createdAt)} <span class="badge badge-neutral">${RUN_WORD[r.status] ?? r.status}</span>${found}${sum?.message ? html` <span class="note">${sum.message}</span>` : ''} <a href="/career/runs/${r.id}">Run page</a></li>`;
  })}</ul>`;
}

function jobCard(job, runsOf, ctx) {
  const csrf = ctx.csrf;
  const last = runsOf[0];
  const paused = job.status !== 'active';
  const one = (action, label, kind = 'secondary') => html`<form method="post" action="/career/do/${action}" class="row-form">${csrfInput(csrf)}<input type="hidden" name="back" value="${BACK}"><input type="hidden" name="id" value="${job.id}"><input type="hidden" name="name" value="${job.name}"><button type="submit" class="btn btn-sm btn-${kind}">${label}</button></form>`;
  const now = html`<form method="post" action="/career/do/run-start" class="row-form">${csrfInput(csrf)}<input type="hidden" name="kind" value="scheduled-run"><input type="hidden" name="id" value="${job.id}"><input type="hidden" name="back" value="${BACK}"><button type="submit" class="btn btn-sm btn-secondary">Run now</button></form>`;
  return html`<section class="card scan-job"><h3>${job.name} <span class="badge ${paused ? 'badge-neutral' : 'badge-good'}">${paused ? 'Paused' : 'Active'}</span></h3>
<p class="note">Every ${job.every} ${job.unit}. Looks back ${plural(job.filters?.sinceDays ?? 7, 'day')} on ${(job.filters?.ats ?? ATS_SOURCES).map((a) => ATS_LABEL[a] ?? a).join(', ')}.
Last run: ${when(job.lastRunAt)}${job.rolesFoundCount != null ? `, ${plural(job.rolesFoundCount, 'role')} found` : ''}. ${paused ? '' : `Next run: ${when(job.nextRunAt)}.`}</p>
${job.lastError ? html`<p class="note">Last problem: ${job.lastError}</p>` : ''}
${last ? html`<p class="note">Latest result: ${last.state}${last.message ? `, ${last.message}` : ''} (${when(last.at)})</p>` : ''}
<div class="scan-actions">${paused ? one('scheduled-resume', 'Resume', 'primary') : one('scheduled-pause', 'Pause')}${now}${one('scheduled-delete', 'Delete', 'danger')}</div>
<details class="fold"><summary>Run history</summary>${historyOf(job, ctx)}</details>
<details class="fold"><summary>Edit</summary><form method="post" action="/career/do/scheduled-edit" class="scan-form">${scheduleFields(job, csrf)}<div class="scan-wide scan-actions"><button type="submit" class="btn btn-secondary">Save changes</button></div></form></details></section>`;
}

// job: the state of the schedule as the computer runs it (data/own-jobs.mjs). When it cannot be read, the saved answer counts.
function schedulerBox(s, csrf, job, refused, phone) {
  const installed = job?.supported && job.on !== null ? job.on : s.installed;
  const button = (what, label, kind) => html`<form method="post" action="/career/do/setup-start" class="row-form">${csrfInput(csrf)}<input type="hidden" name="what" value="${what}"><button type="submit" class="btn btn-sm btn-${kind}">${label}</button></form>`;
  // A phone has no button to turn the schedule on or to run a search now, so it names neither.
  if (phone) {
    return html`<section class="card scan-job"><h3>Schedule on your Mac</h3>
<p>Automatic searches run on your Mac. ${installed ? html`The schedule is installed. The runner last checked in: ${when(s.lastTick)}.` : html`The schedule is <strong>not installed</strong>, so no search runs by itself.`}</p>
<p class="note">Turn the schedule on or off on your Mac.</p></section>`;
  }
  return html`<section class="card scan-job"><h3>Schedule on this computer</h3>
<p>${installed ? html`The schedule is installed. The runner last checked in: ${when(s.lastTick)}.` : html`The schedule is <strong>not installed</strong>, so no scan runs by itself. Run Now still works.`}</p>
<p class="note">The schedule is a small background job that checks every 15 minutes whether a scan is due. You confirm before anything changes.</p>
${refused ? html`<p class="note">${refused}</p>` : installed ? button('schedule-remove', 'Remove the schedule', 'secondary') : button('schedule', 'Turn on the schedule', 'primary')}
<p class="note">Scans that are paused never run. Scans contact public job boards and add new roles to your Inbox.</p></section>`;
}

// Counters over all saved scans and their recorded runs.
function counters(jobs, runs) {
  const done = runs.filter((r) => r.state === 'success').length;
  const failed = runs.filter((r) => r.state === 'failed').length;
  const found = runs.reduce((n, r) => n + (Number(r.rolesFound) || 0), 0);
  return strip([
    [app('Active scans'), jobs.filter((j) => j.status === 'active').length],
    [app('Runs'), runs.length],
    ['Successful runs', done],
    ['Failed runs', failed],
    ['Roles found', found],
    ['Success rate', runs.length === 0 ? 'none yet' : `${Math.round((done / runs.length) * 100)}%`],
  ]);
}

export async function renderScheduled(ctx, query = ctx.query ?? new URLSearchParams()) {
  const [data, jobs] = await Promise.all([readScheduled(ctx), ctx.jobs?.soon()]);
  const job = jobs?.find((j) => j.id === 'scheduled-scan');
  const create = html`<details class="fold"><summary>New scheduled scan (starts paused)</summary><form method="post" action="/career/do/scheduled-create" class="scan-form">${scheduleFields(null, ctx.csrf)}<div class="scan-wide scan-actions"><button type="submit" class="btn btn-primary">Create paused</button></div></form></details>`;
  if (!data.ok) return html`<p class="note">${data.message}</p>${create}`;
  const all = (data.jobs ?? []).filter((j) => j.status !== 'deleted');
  const runs = data.runs ?? [];
  const show = SHOW.some(([k]) => k === query.get('show')) ? query.get('show') : 'all';
  const q = (query.get('q') ?? '').trim().slice(0, 100);
  const count = { all: all.length, active: all.filter((j) => j.status === 'active').length, paused: all.filter((j) => j.status === 'paused').length };
  const link = (k) => `${PATH}?tab=scheduled${k === 'all' ? '' : `&show=${k}`}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  const nav = tabs(SHOW.map(([k, l]) => [k, l, count[k], link(k)]), show);
  const search = html`<form method="get" action="${PATH}" class="toolbar"><input type="hidden" name="tab" value="scheduled">${show === 'all' ? '' : html`<input type="hidden" name="show" value="${show}">`}<label for="sched-q">Search by name or title word</label><input type="search" id="sched-q" name="q" value="${q}" maxlength="100"><button type="submit" class="btn btn-sm btn-secondary">Search</button></form>`;
  const shown = all.filter((j) => (show === 'all' || (show === 'active' ? j.status === 'active' : j.status === 'paused')) && matchesText(q, [j.name, ...(j.filters?.positive ?? [])]));
  const list = all.length === 0 ? empty(app('No scheduled scans yet.')) : shown.length === 0 ? empty('No scheduled scan matches.') : shown.map((j) => jobCard(j, runs.filter((r) => r.jobId === j.id), ctx));
  const due = html`<form method="post" action="/career/do/run-start" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="scheduled-due"><input type="hidden" name="back" value="${BACK}"><button type="submit" class="btn btn-secondary">Check due scans now</button> <span class="note">Runs a scan only if one is due, one per press. You confirm first.</span></form>`;
  return html`${create}${all.length ? html`${due}${counters(all, runs)}${nav}${search}` : ''}${list}${schedulerBox(data.scheduler ?? {}, ctx.csrf, job, scheduleRefusal(ctx.jobs, job), ctx.phone)}`;
}
