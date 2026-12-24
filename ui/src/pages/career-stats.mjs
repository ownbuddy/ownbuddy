// The counts part of Today (moved unchanged from the old Career page): summary cards, pipeline by status,
// rough progress, recent activity, score spread and latest reports.
import { appStatus } from '../look/words.mjs';
import { app, html, section, strip, table, empty, tooBigNote } from '../html.mjs';
import { plural } from '../text.mjs';
import { addDays } from '../dates.mjs';
import { statusCounts, summary, progress, scoreBuckets, ACTIVE } from '../data/tracker.mjs';
import { latestReports, reportsSince } from '../data/reports.mjs';
import { INTERVIEW_WINDOW_DAYS } from '../data/interviews.mjs';
import { recentActivity, ACTIVITY_DAYS } from '../data/activity.mjs';
import { appLink } from './career.mjs';

const KIND_LABEL = { added: 'Added', 'follow-up': app('Follow-up sent'), report: 'Report written' };

export function activitySection({ ctx, list, fu, fuError }) {
  const reportList = reportsSince(ctx.dataDir, addDays(ctx.today, -ACTIVITY_DAYS) ?? ctx.today);
  const activity = section(`Recent activity (last ${ACTIVITY_DAYS} days)`, () => html`${fuError ? tooBigNote(fuError.file) : ''}${table(
    ['Date', 'What', 'Details'],
    recentActivity(list, fu, reportList, ctx.today).map((a) => [a.date, KIND_LABEL[a.kind], a.kind === 'report' ? a.text : appLink(a.num, a.text)]),
    `No activity in the last ${ACTIVITY_DAYS} days.`,
  )}`);
  return activity;
}

export function reportsSection(ctx, list) {
  const reports = section('Latest reports', () => {
    const byReport = new Map();
    for (const r of list) if (r.reportNum !== null && r.num !== null && !r.dup && !byReport.has(r.reportNum)) byReport.set(r.reportNum, r.num);
    return table(
      ['No.', 'Report', 'Score', 'Date'],
      latestReports(ctx.dataDir).map((r) => [r.num, byReport.has(r.num) ? appLink(byReport.get(r.num), r.title) : r.title, r.score || 'No score', r.date]),
      'No reports yet.',
    );
  });
  return reports;
}

// input: { ctx, rows (null when no tracker), list, fu, fuError, interviews, ivError, dueCount (null when unknown) }
export function statsSections({ ctx, rows, list, fu, fuError, interviews, ivError, dueCount }) {
  const cards = section('Summary', () => {
    const s = summary(list);
    return strip([
      ['Applications', s.total],
      [`Active (${ACTIVE.join(', ')})`, s.active],
      [`Interviews in the next ${INTERVIEW_WINDOW_DAYS} days`, ivError ? 'Unknown' : interviews.length],
      [app('Follow-ups due'), dueCount === null ? 'Unknown' : dueCount],
      ['Average score', s.averageText],
    ]);
  });

  const pipeline = section(app('Pipeline by status'), () => {
    if (rows === null) return empty(app('No applications yet. Score a job on the Today tab and save it, and it shows here.'));
    if (rows.length === 0) return empty(app('The tracker has no applications yet.'));
    return table(['Status', 'Count'], statusCounts(rows).map((c) => [
      c.status === '(no status)' ? c.status : html`<a href="/career/applications?status=${encodeURIComponent(c.status)}">${appStatus(c.status)}</a>`,
      c.count,
    ]), undefined, { stack: false });
  });

  const rough = section('Rough progress', () => {
    const p = progress(list);
    if (p.base === 0) return empty('No applications sent yet.');
    const line = (x) => `${x.count} (${x.percent}%)`;
    return html`<p class="note">Rough, from current status only. Of ${plural(p.base, 'application')} that reached Applied or later:</p>${table(
      ['Step', 'Count'],
      [['Got a reply', line(p.replied)], ['Reached interview', line(p.interviewed)], ['Reached offer', line(p.offered)]],
      undefined, { stack: false },
    )}`;
  });

  const activity = activitySection({ ctx, list, fu, fuError });

  const buckets = section('Score distribution', () => {
    if (list.length === 0) return empty('No applications to score yet.');
    return table(['Score', 'Count', 'Bar'], scoreBuckets(list).map((b) => [
      b.label, b.count, html`<meter min="0" max="${b.max}" value="${b.count}">${b.count}</meter>`,
    ]));
  });

  const reports = reportsSection(ctx, list);

  return html`${cards}${pipeline}${rough}${activity}${buckets}${reports}`;
}
