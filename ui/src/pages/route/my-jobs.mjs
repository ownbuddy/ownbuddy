// My jobs (new look), route /career/applications: an actions row, the Journey line, one sentence of filters, the jobs grouped
// by what happens next, and a preview at wide widths. Same address words as the classic Pipeline (q, status, min, sort, dir,
// page, size), plus stage, view, select, show and the "show more" counts. Every change is a small POST form that goes to the
// confirmation page. No JavaScript is needed.
import { html, name, raw, icon, empty, pager } from '../../html.mjs';
import { careerPage } from '../../shell.mjs';
import { pageHeader, scoreBadge } from '../../components.mjs';
import { attempt } from '../../files.mjs';
import { plural } from '../../text.mjs';
import { paginate, buildQuery } from '../../list.mjs';
import { csrfInput } from '../../http.mjs';
import { readTracker, statusList, numberWarnings, STATUS_ORDER } from '../../data/tracker.mjs';
import { readInbox } from '../../data/inbox.mjs';
import { readPipelineQuery, pipelineRows, defaultDir } from '../../data/csv-export.mjs';
import { postingUrl } from '../../data/posting-url.mjs';
import { pdfsForRow, hasAnyPdf } from '../../data/pdfs.mjs';
import { journey, stageOf, readyNums, STOPS, OTHER } from '../../data/journey.mjs';
import { statusWord, STATE_WORDS } from '../../look/words.mjs';
import { warningNotes, readDue } from '../career.mjs';
import { waitingCount } from '../career-inbox.mjs';
import { quickEvaluateForm, oneClickForm } from '../career-ai-forms.mjs';

const PATH = '/career/applications';
const MIN_CHOICES = ['3.0', '3.5', '4.0', '4.5'];
const STEP = 20;
const FIRST = { mine: 5, coming: 3, theirs: 3, done: 3, other: 3 };
const GROUPS = [['mine', 'Your move'], ['coming', 'Coming up'], ['theirs', 'Waiting on them'], ['done', 'Finished'], ['other', 'Other status']];

const STOP_LABEL = {
  decide: statusWord('Evaluated'), ready: STATE_WORDS.ready, applied: statusWord('Applied'), replied: `${statusWord('Responded')} and tests`,
  interview: statusWord('Interview'), offer: `${statusWord('Offer')} and hired`, ended: 'Ended', [OTHER]: 'Other status',
};
// The groups of the "Show" box that are not one stored status.
const STAGE_OPTION = {
  due: 'check-ins due', ready: 'ready to send', decide: 'jobs to decide', applied: 'jobs applied or pitched', replied: 'replies and tests',
  interview: 'jobs at interview', offer: 'offers and hires', ended: 'ended jobs', [OTHER]: 'jobs with another status',
};

const lower = (s) => String(s ?? '').toLowerCase();
const option = (value, label, on) => html`<option value="${value}"${on ? raw(' selected') : ''}>${label}</option>`;
const hidden = (n, v) => html`<input type="hidden" name="${n}" value="${v}">`;
const canChange = (r) => r.num !== null && !r.dup;

function groupKey(r, stage, due) {
  const status = lower(r.status);
  if (stage === 'ended' || status === 'hired') return 'done';
  if (stage === 'decide' || stage === 'ready' || status === 'responded' || status === 'offer' || (canChange(r) && due.has(r.num))) return 'mine';
  if (status === 'interview' || status === 'assessment') return 'coming';
  if (stage === 'applied') return 'theirs';
  return 'other';
}
function rank(r, stage, due) {
  if (lower(r.status) === 'offer') return 0;
  if (lower(r.status) === 'responded') return 1;
  if (stage === 'ready') return 2;
  return canChange(r) && due.has(r.num) ? 3 : 4;
}

// What the row's marker says, and how it looks.
function marker(r, stage, due) {
  const isDue = canChange(r) && due.has(r.num) && lower(r.status) === 'applied';
  const text = stage === 'ready' ? STATE_WORDS.ready : isDue ? STATE_WORDS.checkin : statusWord(r.status) || 'No status';
  const cls = stage === 'ended' ? ' over' : isDue || stage === 'ready' || lower(r.status) === 'responded' || lower(r.status) === 'offer' ? ' you' : '';
  return html`<span class="mj-stop${cls}">${text}</span>`;
}

const match = (r) => (r.score === null ? html`<span class="mj-nomatch"><span aria-hidden="true">-</span><span class="sr-only">No match yet</span></span>` : scoreBadge(r.scoreText));

function statusForm(r, ctx) {
  const known = STATUS_ORDER.map((s) => option(s, statusWord(s), lower(s) === lower(r.status)));
  return html`<form method="post" action="/career/do/status" class="row-form mj-form">${csrfInput(ctx.csrf)}${hidden('n', r.num)}${hidden('back', PATH)}
<label class="sr-only" for="st-${r.num}">New status for application ${r.num}</label><select id="st-${r.num}" name="status">${known}</select><button type="submit" class="btn btn-sm btn-secondary">Change</button></form>`;
}

// The links and files of one row, as the classic Pipeline showed them in its columns.
function facts(r, ctx, rows) {
  const pdfs = pdfsForRow(ctx.dataDir, r, rows);
  const url = postingUrl(ctx.dataDir, r);
  return html`<p class="mj-facts">${r.date ? html`<span>Added ${r.date}</span>` : ''}${r.reportNum === null ? '' : html`<span>Report ${r.reportNum}</span>`}<span>${pdfs.cv || pdfs.cover ? 'PDF made' : 'No PDF yet'}</span>${url ? html`<a href="${url}" target="_blank" rel="noopener noreferrer">Posting</a>` : html`<span>No link saved</span>`}</p>`;
}

function rowView(r, v) {
  const stage = stageOf(r, v.ready);
  const open = canChange(r);
  const title = html`${match(r)}<span class="mj-grow"><b>${name(r.company)}</b><span>${name(r.role)}${r.num === null ? html` <span class="mj-nonum">no number</span>` : r.dup ? html` <span class="mj-nonum">number ${r.num} used twice</span>` : ''}</span></span>`;
  const pick = open ? html`<a class="mj-pick" href="${PATH}/${r.num}">${title}</a>` : html`<span class="mj-pick">${title}</span>`;
  const box = v.selecting && open ? html`<label class="mj-check"><input type="checkbox" class="pick" name="n" value="${r.num}"><span class="sr-only">Select ${r.company}, application ${r.num}</span></label>` : '';
  const end = v.selecting || !open ? html`<span class="mj-plain">${marker(r, stage, v.due)}</span>`
    : html`<details class="mj-stage"><summary>${marker(r, stage, v.due)}<span class="sr-only">, change status or open links for ${r.company}, application ${r.num}</span></summary>
<div class="mj-more">${statusForm(r, v.ctx)}${facts(r, v.ctx, v.rows)}<p class="mj-peeklink"><a href="${PATH}${buildQuery(v.link, { show: r.num })}">Show beside the list</a></p></div></details>`;
  return html`<li class="mj-row${v.chosen === r ? ' is-chosen' : ''}">${box}${pick}${end}</li>`;
}

// The five stops of one job, for the preview.
const LINE = ['Evaluated', 'Applied', 'Responded', 'Interview', 'Offer'];
const AT = { evaluated: 0, speculative: 1, applied: 1, responded: 2, assessment: 2, interview: 3, offer: 4, hired: 4 };
const ENDED = new Set(['rejected', 'discarded', 'skip']); // any other unknown status is shown as written, not as ended
function routeLine(status) {
  const at = Object.hasOwn(AT, lower(status)) ? AT[lower(status)] : -1;
  return html`<ol class="mj-route${ENDED.has(lower(status)) ? ' ended' : ''}" aria-label="Where this job stands: ${statusWord(status)}">${LINE.map((s, i) => html`<li class="${i < at ? 'past' : i === at ? 'here' : ''}">${statusWord(i === at ? status : s)}</li>`)}</ol>${at < 0 ? html`<p class="mj-ended">${statusWord(status) || 'No status'}.</p>` : ''}`;
}

function preview(r, v) {
  if (!r) return '';
  const stage = stageOf(r, v.ready);
  const job = stage === 'ready' ? v.jobs.find((j) => j.status === 'filled' && Number(j.n) === r.num) : null;
  const move = !canChange(r) ? ''
    : job ? html`<a class="btn btn-primary" href="/career/one-click/${job.id}">Check and send</a>`
      : stage === 'decide' ? html`<a class="btn btn-primary" href="${PATH}/${r.num}/apply">Prepare to apply</a>` : '';
  const url = postingUrl(v.ctx.dataDir, r);
  return html`<aside class="mj-peek rp-sheet" aria-label="Preview"><h2 class="private">${name(r.company)}</h2><p class="mj-sub">${name(r.role)}</p>${routeLine(r.status)}
<p>${r.score === null ? 'No match yet.' : `Match ${r.score.toFixed(1)} of 5.`}${canChange(r) && v.due.has(r.num) ? ' A check-in is due.' : ''}${url ? html` <a href="${url}" target="_blank" rel="noopener noreferrer">Their job page</a>` : ''}</p>
<p class="mj-actions">${move}${canChange(r) ? html`<a class="btn btn-secondary" href="${PATH}/${r.num}">Open job</a>` : html`<span class="note">This row has no page of its own.</span>`}</p></aside>`;
}

export function journeyLine(line, stage, link, cls = 'mj-journey') {
  const keys = line.counts[OTHER] ? [...STOPS, OTHER] : STOPS;
  const href = (k) => `${PATH}${buildQuery({ sort: link.sort, dir: link.dir }, { stage: k })}`;
  return html`<nav class="${cls}" aria-label="Stages"><ol>${keys.map((k) => html`<li><a href="${href(k)}"${k === stage ? raw(' aria-current="page"') : ''}><b>${line.counts[k]}</b><span>${STOP_LABEL[k]}</span></a></li>`)}</ol></nav>`;
}

// The filters as one sentence. A normal GET form; the "Show" button applies it.
function sentence(v) {
  const { query, stage, statuses, line, dueCount, total, sortKey, link } = v;
  const count = (s) => v.rows.filter((r) => lower(r.status) === lower(s)).length;
  const groupCount = (k) => (k === 'due' ? dueCount : line.counts[k]);
  const stages = Object.keys(STAGE_OPTION).filter((k) => k !== OTHER || line.counts[OTHER] || stage === OTHER);
  const sorts = [['', 'best match'], ['num', 'number'], ['date', 'date added'], ['company', 'company'], ['role', 'role'],
    ['score', query.sort === 'score' && query.dir === 'desc' ? 'highest match' : 'lowest match'], ['status', 'stage'], ['pdf', 'has a PDF'], ['report', 'report number']];
  return html`<form method="get" action="${PATH}" class="mj-sentence" role="search">
<span class="mj-words"><span>Show</span>
<label><span class="sr-only">Which jobs</span><select name="status">${option('', `all jobs (${total})`, !stage && !query.status)}${stages.map((k) => option(`stage:${k}`, `${STAGE_OPTION[k]}${groupCount(k) === null ? '' : ` (${groupCount(k)})`}`, stage === k))}
<optgroup label="One status">${statuses.map((s) => option(s, `"${statusWord(s)}" (${count(s)})`, !stage && query.status === s))}</optgroup></select></label>
<span>with</span>
<label><span class="sr-only">Lowest match</span><select name="min">${option('', 'any match', query.min === null)}${MIN_CHOICES.map((m) => option(m, `a match of ${m} or more`, query.min?.toFixed(1) === m))}</select></label>
<span>sorted by</span>
<label><span class="sr-only">Sort by</span><select name="sort">${sorts.map(([k, l]) => option(k, l, sortKey === k))}</select></label></span>
<span class="mj-go"><span class="mj-search">${icon('search')}<label class="sr-only" for="q">Search</label><input type="search" id="q" name="q" value="${query.q}" maxlength="100" placeholder="Company or role"></span>
${hidden('dir', link.dir)}${hidden('size', link.size)}${hidden('select', link.select)}
<button type="submit" class="btn btn-secondary">Show</button></span></form>`;
}

function actions(v) {
  const { ctx, link, selecting } = v;
  let job = null;
  try { job = ctx.oneClick?.active?.() ?? null; } catch { job = null; }
  const csv = `${PATH}.csv${buildQuery(link, { size: null, stage: null, view: null, select: null })}`;
  return html`<div class="mj-tools"><a class="btn btn-primary" href="/career/one-click">Fill forms for me</a>
<a class="btn btn-secondary" href="/career/follow-ups">Check-ins</a>
<a class="btn btn-secondary" href="${PATH}${buildQuery(link, { select: selecting ? null : '1' })}">${selecting ? 'Stop selecting' : 'Select and compare'}</a>
<a class="btn btn-secondary" href="${csv}">${icon('download')} Export</a>
<details class="mj-email" id="paste-email"><summary class="btn btn-secondary">Paste their email</summary>${oneClickForm({ csrf: ctx.csrf, back: PATH, job, id: 'mj-email', heading: 'Paste their email' })}</details></div>`;
}

export async function render(ctx) {
  const rows = readTracker(ctx.dataDir);
  if (rows === null) {
    return careerPage(PATH, {
      title: 'My jobs', header: pageHeader({ title: 'My jobs' }),
      body: html`${empty('No jobs yet. Paste a job link and it shows here.')}<p><a class="btn btn-primary" href="/career?paste=1#one-click-text">Paste a job</a> <a class="btn btn-secondary" href="/career/inbox">Find jobs</a></p>`,
    });
  }
  const params = new URLSearchParams(ctx.query ?? '');
  const notes = [];
  // "stage" comes from the Journey line; the sentence sends it as status=stage:<key>.
  let stage = (params.get('stage') ?? '').trim();
  const wanted = (params.get('status') ?? '').trim();
  if (wanted.startsWith('stage:')) { stage = wanted.slice(6); params.delete('status'); }
  else if (wanted) stage = '';
  if (stage && !Object.hasOwn(STAGE_OPTION, stage)) { notes.push('Unknown stage, showing all jobs.'); stage = ''; }

  const query = readPipelineQuery(params, rows);
  notes.push(...query.notes);
  const explicit = (params.get('sort') ?? '').trim() || ((params.get('dir') ?? '').trim() ? 'num' : '');

  let jobs = [];
  try { jobs = ctx.oneClick?.list?.() ?? []; } catch { jobs = []; }
  const ready = readyNums(jobs);
  const cad = await readDue(ctx, rows);
  const due = new Set(cad.due.map((e) => e.num));
  const line = journey(rows, ready);
  const dueCount = cad.note ? null : rows.filter((r) => canChange(r) && due.has(r.num)).length;

  const order = explicit ? query : { ...query, sort: 'score', dir: 'desc' };
  const hasPdf = (r) => hasAnyPdf(ctx.dataDir, r, rows);
  let found = pipelineRows(rows, order, { hasPdf: order.sort === 'pdf' ? hasPdf : undefined });
  if (stage) found = found.filter((r) => (stage === 'due' ? canChange(r) && due.has(r.num) : stageOf(r, ready) === stage));

  const min = query.min === null ? '' : query.min.toFixed(1);
  const selecting = params.get('select') === '1';
  const paged = params.get('view') === 'list' || Boolean(params.get('page')) || Boolean(params.get('size'));
  const link = {
    q: query.q, status: stage ? '' : query.status, stage, min,
    sort: explicit ? query.sort : '', dir: explicit && query.dir !== defaultDir(query.sort) ? query.dir : '',
    size: query.size === 50 ? '' : query.size, view: paged ? 'list' : '', select: selecting ? '1' : '',
  };
  const filtered = Boolean(stage || query.status || query.q || min);

  let info = null;
  if (paged) {
    info = paginate(found, query.page, query.size);
    if (info.clamped) notes.push('That page is past the end, so the last page is shown.');
  }
  const groups = GROUPS.map(([key, title]) => {
    let list = (info?.items ?? found).filter((r) => groupKey(r, stageOf(r, ready), due) === key);
    if (key === 'mine' && !explicit) list = [...list].sort((a, b) => rank(a, stageOf(a, ready), due) - rank(b, stageOf(b, ready), due));
    const asked = Math.min(10000, Number.parseInt(params.get(`more_${key}`) ?? '', 10) || 0);
    const limit = info ? list.length : Math.max(filtered ? STEP : FIRST[key], asked);
    return { key, title, list, limit, shown: list.slice(0, limit), asked };
  }).filter((g) => g.list.length > 0);
  const wantedRow = Number(params.get('show'));
  const chosen = (wantedRow ? found.find((r) => r.num === wantedRow && !r.dup) : null) ?? groups[0]?.shown[0] ?? null;
  const v = {
    ctx, rows, query, stage, ready, jobs, due, dueCount, line, link, selecting, chosen,
    total: rows.length, sortKey: explicit ? query.sort : '',
    statuses: [...STATUS_ORDER, ...statusList(rows).filter((s) => !STATUS_ORDER.includes(s))],
  };

  const more = { ...link };
  for (const g of groups) if (g.asked) more[`more_${g.key}`] = g.asked;
  const list = groups.map((g) => html`<section class="mj-group" aria-labelledby="g-${g.key}"><div class="mj-ghead"><h2 id="g-${g.key}">${g.title} <span class="mj-count">${g.list.length}</span></h2>
${g.list.length > g.limit ? html`<a class="mj-showmore" href="${PATH}${buildQuery(more, { [`more_${g.key}`]: g.limit + STEP })}">Show ${Math.min(STEP, g.list.length - g.limit)} more<span class="sr-only"> in ${g.title}</span></a>` : ''}</div>
<ul class="mj-list">${g.shown.map((r) => rowView(r, v))}</ul></section>`);

  const jobsView = found.length === 0
    ? html`<div class="empty-state"><p class="empty-title">No job fits that sentence.</p><p class="empty-text">Change a word in it, or start over.</p><a class="btn btn-secondary" href="${PATH}">Show all jobs</a></div>`
    : selecting ? html`<form method="get" action="/career/compare" class="compare-form">${list}
<div class="mj-selbar"><span id="tray-count" aria-live="polite">Nothing selected yet</span><label class="mj-all"><input type="checkbox" class="select-all" hidden><span>All shown</span></label><button type="submit" class="btn btn-primary">Compare</button><button type="submit" class="btn btn-secondary" formaction="/career/selection">Change status</button><span class="mj-hint">Compare needs 2 or 3 jobs. Changing status takes up to 50.</span></div></form>`
      : html`${list}`;

  const inbox = attempt(() => readInbox(ctx.dataDir, ctx.today));
  const inboxCount = inbox.error ? null : waitingCount(inbox.value.items);
  const flip = explicit ? html` <a href="${PATH}${buildQuery(link, { sort: query.sort, dir: query.dir === 'asc' ? 'desc' : 'asc', page: null })}">Reverse the order</a>` : '';
  const body = html`${actions(v)}${cad.note ? html`<p class="note">${cad.note}</p>` : ''}
${journeyLine(line, stage, link)}
<div class="rp-two"><div class="mj-main">${sentence(v)}
<div class="mj-warn">${warningNotes(numberWarnings(rows))}</div>
${notes.map((n) => html`<p class="notice notice-info">${n}</p>`)}
<p class="mj-summary" role="status">${found.length} of ${plural(rows.length, 'job')}.${flip}${filtered ? html` <a href="${PATH}">Show all jobs</a>` : ''}${paged ? '' : html` <a href="${PATH}${buildQuery(link, { view: 'list' })}">Show in pages</a>`}${stage ? ' Export holds every job the search and match find, not only this stage.' : ''}</p>
${jobsView}
${info ? pager(info, link, PATH) : ''}
<details class="rp-fold"><summary>Only get the match</summary>${quickEvaluateForm({ csrf: ctx.csrf, back: PATH, id: 'mj-eval' })}</details></div>
${preview(chosen, v)}</div>`;

  const sub = html`<a href="/career/inbox">${inboxCount ?? 'Unknown'} new in Fresh for you</a> · ${rows.length} kept`;
  return careerPage(PATH, { title: 'My jobs', header: pageHeader({ title: 'My jobs', sub }), body });
}
