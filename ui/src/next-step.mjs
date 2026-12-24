// The "Next step" card at the top of each Career page. It only reads data a page already has
// (or the tracker file, read only) and links to an existing page. No script runs and nothing is written.
import { html } from './html.mjs';
import { attempt } from './files.mjs';
import { readTracker } from './data/tracker.mjs';

const APPLY_LINE = 4;
const baseStatus = (st) => String(st ?? '').replace(/\s+\d{4}-\d{2}-\d{2}\s*$/, '').trim().toLowerCase();

// nextStepCard({ title, text, href, label }): safe HTML, or '' when there is no step to show.
export function nextStepCard(step) {
  if (!step) return '';
  return html`<aside class="next-step" aria-label="Next step"><div class="ns-text"><p class="eyebrow">Next step</p><p class="ns-title">${step.title}</p>${step.text ? html`<p class="ns-sub">${step.text}</p>` : ''}</div><a class="btn btn-primary btn-sm" href="${step.href}">${step.label}</a></aside>`;
}

// The highest scored application that is still Evaluated (not applied yet), at or above the apply line.
export function bestUnapplied(rows) {
  const open = (rows ?? []).filter((r) => !r.dup && r.num !== null && r.num !== undefined && baseStatus(r.status) === 'evaluated'
    && typeof r.score === 'number' && r.score >= APPLY_LINE);
  open.sort((a, b) => b.score - a.score || b.num - a.num);
  const r = open[0];
  if (!r) return null;
  return { title: `Decide on ${r.company}, ${r.score.toFixed(1)} out of 5`, text: `${r.role}. The best scored job you have not applied to yet.`, href: `/career/applications/${r.num}`, label: 'Open the application' };
}

// The overdue follow-up that has waited longest (cadence entries, as read by the follow-ups page).
export function oldestOverdue(entries) {
  const late = (entries ?? []).filter((e) => e.urgency === 'overdue');
  late.sort((a, b) => b.daysSinceApplication - a.daysSinceApplication || a.num - b.num);
  const e = late[0];
  if (!e) return null;
  const more = late.length > 1 ? ` ${late.length - 1} more overdue after it.` : '';
  return { title: `Follow up with ${e.company}`, text: `${e.role}. Applied ${e.daysSinceApplication} ${e.daysSinceApplication === 1 ? 'day' : 'days'} ago and the follow-up date has passed.${more}`, href: `/career/applications/${e.num}`, label: 'Open the application' };
}

// For a page that loads nothing useful of its own: read the tracker and suggest the best unapplied job.
export function trackerStep(ctx) {
  const rows = attempt(() => readTracker(ctx.dataDir)).value;
  return nextStepCard(bestUnapplied(rows));
}

// A step that names no company (for pages that list other jobs, so nothing leaks past their filters):
// how many evaluated jobs wait for a decision, linking to them in the Pipeline.
export function waitingStep(ctx) {
  const rows = attempt(() => readTracker(ctx.dataDir)).value;
  const n = (rows ?? []).filter((r) => !r.dup && r.num !== null && baseStatus(r.status) === 'evaluated' && typeof r.score === 'number' && r.score >= APPLY_LINE).length;
  if (n === 0) return '';
  return nextStepCard({ title: n === 1 ? 'One good job is waiting for your decision' : `${n} good jobs are waiting for your decision`, text: 'Scored at or above the apply line and not applied to yet.', href: '/career/applications?status=Evaluated&sort=score&dir=desc', label: 'See them in the Pipeline' });
}
