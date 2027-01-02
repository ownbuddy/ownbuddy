// A pasted list of jobs (route /career/paste/<id>): one page that shows the view for the list's status.
// reading -> Reading, review -> Review (or Raise a score with ?raise=<job number>), applying and done -> Applying.
// It only reads; every change goes through the paste actions. It refreshes by itself while Claude is working.
import { html } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { groupOf } from '../run/paste-run.mjs';
import { hero, journey } from './paste-parts.mjs';
import { readingView, reviewView, groupsOf, openQuestions } from './paste-review.mjs';
import { raiseView } from './paste-raise.mjs';
import { named } from '../data/paste-names.mjs';
import { queueView } from './paste-queue.mjs';

export const PASTE_ROUTE = /^\/career\/paste\/(\d{8}-\d{6}-[0-9a-f]{8})$/;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const notFound = () => ({ status: 404, title: 'Not found', body: html`<h1>Page not found</h1><p class="empty">This list of jobs is not known. It may have been removed.</p>` });

// The view, the four step states, the status line and the chips of a list.
function summary(list, rows) {
  const n = list.items.length;
  const g = groupsOf(list.items);
  if (list.status === 'reading') {
    const done = list.items.filter((it) => groupOf(it) !== 'reading').length;
    return { states: ['done', 'work', 'wait', 'wait'], line: `Reading your list. ${done} of ${plural(n, 'job', 'jobs')} finished so far.`, chips: [plural(n, 'job found', 'jobs found'), `${g.have.length} skipped`] };
  }
  if (list.status === 'review') {
    const open = openQuestions(list.items);
    return { states: ['done', 'done', 'need', 'wait'], line: `${plural(n, 'job', 'jobs')} read, ${g.good.length} ready to apply.`,
      chips: [`${g.good.length} ready to apply`, ...(g.low.length ? [`${g.low.length} below 4.0`] : []), ...(open.jobs.length ? [`${open.jobs.length} can be raised`] : []), ...(g.link.length ? [`${plural(g.link.length, 'job needs', 'jobs need')} a link`] : [])] };
  }
  const submit = rows.filter((r) => r.parts?.submit).length;
  const signIn = rows.filter((r) => r.parts?.signIn).length;
  const check = rows.filter((r) => r.parts?.check).length;
  const ended = rows.filter((r) => ['stopped', 'skipped'].includes(r.parts?.status) || (!r.parts && r.apply?.status !== 'done')).length;
  const running = rows.filter((r) => r.parts && !r.parts.submit && !r.parts.signIn && !r.parts.check && !['done', 'stopped'].includes(r.parts.status)).length;
  if (list.status === 'done') return { states: ['done', 'done', 'done', 'done'], line: ended ? `The queue has ended. ${ended} of ${plural(rows.length, 'job', 'jobs')} ${ended === 1 ? 'was' : 'were'} not finished.` : 'Every job in the queue is finished.', chips: [plural(rows.length, 'job', 'jobs')] };
  return { states: ['done', 'done', 'done', submit || signIn || check ? 'need' : 'work'], line: `${plural(rows.length, 'job', 'jobs')} in the queue.${submit ? ` ${submit} waiting for your Submit.` : ''}${check ? ` ${check} waiting for your check.` : ''}${signIn ? ` ${signIn} ${signIn === 1 ? 'needs' : 'need'} a sign in.` : ''}`,
    chips: [...(submit ? [`${submit} ready to submit`] : []), ...(check ? [`${check} to check`] : []), ...(signIn ? [`${signIn} ${signIn === 1 ? 'needs' : 'need'} a sign in`] : []), ...(running ? [`${running} in progress`] : [])] };
}

// A scoring that Ownbuddy started but that still waits for a free place ("1 at a time" in the Settings).
function inLine(it, runs) {
  if (it.score !== 'running') return false;
  try { return (runs.list().find((r) => r.params?.postingRun === it.scoreRun) ?? runs.get(it.scoreRun))?.status === 'queued'; } catch { return false; }
}

export function render(ctx) {
  const id = ctx.params?.id;
  let list = null;
  try { list = RUN_ID_RE.test(id ?? '') ? ctx.paste?.run?.get(id) ?? null : null; } catch { list = null; }
  if (!list) return notFound();
  list = { ...list, items: list.items.map((it) => ({ ...named(it, ctx.runs), inLine: inLine(it, ctx.runs) })) };
  let rows = [];
  if (['applying', 'done'].includes(list.status)) { try { rows = ctx.paste.apply.progress(id) ?? []; } catch { rows = []; } }
  const s = summary(list, rows);
  const i = /^\d{1,3}$/.test(ctx.query?.get?.('raise') ?? '') ? Number(ctx.query.get('raise')) : null;
  const it = i === null ? null : list.items.find((x) => x.i === i);
  const raising = list.status === 'review' && it && it.score === 'done' && it.breakdown?.questions?.length;
  const body = list.status === 'reading' ? readingView(list)
    : list.status === 'review' ? (raising ? raiseView(list, it, ctx) : reviewView(list, ctx)) : queueView(list, rows, ctx);
  const refresh = list.status === 'reading' ? 3 : list.status === 'applying' ? 5 : 0;
  return careerPage('/career/one-click', {
    title: 'Your pasted jobs',
    path: `/career/paste/${id}`,
    header: hero({ title: 'Your pasted jobs', line: s.line, chips: s.chips, tasks: ctx.tasksCount ?? 0 }),
    body: html`${refresh ? html`<meta http-equiv="refresh" content="${refresh}">` : ''}<div class="pp">${journey(s.states)}${body}</div>`,
  });
}

// The route record for the app: { render, params } or null.
export function route(path) {
  const m = PASTE_ROUTE.exec(path);
  return m ? { render, params: { id: m[1] } } : null;
}
