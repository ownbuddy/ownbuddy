// Runs page: every long job, in tabs (Running, Queued, Done, Failed), newest first, paged.
import { app } from '../html.mjs';
import { appLine } from '../look/words.mjs';
import { titleOf } from '../data/asks.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { html, raw, tabs, pager, table, badge } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep, nextStepCard } from '../next-step.mjs';
import { pageHeader } from '../components.mjs';
import { paginate, buildQuery } from '../list.mjs';
import { formatRunCostEstimate } from '../run/cost.mjs';
import { localTime } from '../time.mjs';
import { aiOfRun, betaBadge } from '../ai-words.mjs';

const PATH = '/career/runs';
const TABS = [['running', 'Running'], ['queued', 'Queued'], ['done', 'Done'], ['failed', 'Failed']];
const MATCH = { running: ['running'], queued: ['queued'], done: ['done'], failed: ['failed', 'cancelled', 'interrupted'] };
export const STATUS_WORDS = { queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' };
export const statusBadge = (s) => badge(STATUS_WORDS[s] ?? s, s === 'done' ? 'good' : s === 'running' || s === 'queued' ? 'neutral' : s === 'failed' ? 'bad' : 'warn');

const when = (iso) => localTime(iso);

// The newest failed run, linked, as the Next step; otherwise the usual tracker suggestion.
function failedStep(all) {
  const f = all.find((r) => r.status === 'failed' && r.lane !== 'care'); // a backup is not a step of the job hunt
  return f ? nextStepCard({ title: appLine(`Look at the failed run: ${plainFiles(titleOf(f))}`), text: 'Open it to see what went wrong, then start it again if you want.', href: `/career/runs/${f.id}`, label: 'Open the run' }) : null;
}

export async function render(ctx) {
  const all = ctx.runs ? ctx.runs.list() : [];
  const q = ctx.query;
  const tab = TABS.some(([k]) => k === q?.get('tab')) ? q.get('tab') : (all.some((r) => r.status === 'running') ? 'running' : 'done');
  const counts = Object.fromEntries(TABS.map(([k]) => [k, all.filter((r) => MATCH[k].includes(r.status)).length]));
  const rows = all.filter((r) => MATCH[tab].includes(r.status));
  const size = [25, 50, 100].includes(Number(q?.get('size'))) ? Number(q.get('size')) : 50;
  const page = paginate(rows, /^\d{1,6}$/.test(q?.get('page') ?? '') ? Number(q.get('page')) : 1, size);
  const query = { tab, ...(size !== 50 ? { size } : {}) };
  const body = table(['Run', 'What', 'Status', 'Started', 'Cost'], page.items.map((r) => [
    html`<a href="/career/runs/${r.id}">${r.id}</a>`,
    html`${appLine(plainFiles(titleOf(r)))}${aiOfRun(r).beta ? html` <span class="note">${aiOfRun(r).name}</span>${betaBadge(aiOfRun(r))}` : ''}`,
    html`${statusBadge(r.status)}${r.status === 'queued' && r.position ? html` <span class="note">position ${r.position}</span>` : ''}`,
    when(r.startedAt || r.createdAt),
    r.cost ? formatRunCostEstimate(r.cost, '') : '',
  ]), tab === 'running' ? 'Nothing is running.' : tab === 'queued' ? 'Nothing is waiting.' : 'No runs here yet.');
  return careerPage(PATH, {
    title: app('Runs'),
    next: failedStep(all) ?? trackerStep(ctx),
    header: pageHeader({ title: app('Runs'), sub: 'Long jobs started from this app. Each one was confirmed before it began.' }),
    body: html`${tabs(TABS.map(([k, label]) => [k, label, counts[k], `${PATH}${buildQuery({}, { tab: k })}`]), tab)}
${tab === 'running' || tab === 'queued' ? raw('<meta http-equiv="refresh" content="5">') : ''}
${body}
${page.pages > 1 || page.total > 25 ? pager(page, query, PATH) : ''}`,
  });
}
