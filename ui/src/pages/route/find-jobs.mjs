// Find jobs (new look), route /career/inbox ("Fresh for you"): the paste box and "Only get the match" at the top, then the
// jobs that wait for you, and beside them the other ways to find work. Same tabs, filters, sort, pages and forms as the
// classic Inbox page; the button that was "Skip" is "Hide". Read only: every change goes to the confirmation page.
import { plural } from '../../text.mjs';
import { app, html, name, section, tabs, sortHeader, pager, empty, tooBigNote, mapHtml, raw } from '../../html.mjs';
import { careerPage } from '../../shell.mjs';
import { pageHeader } from '../../components.mjs';
import { buildQuery, parseListQuery, sortRows, paginate } from '../../list.mjs';
import { csrfInput } from '../../http.mjs';
import { readInbox } from '../../data/inbox.mjs';
import { readShortlist } from '../../data/shortlist.mjs';
import { shortlistPanel, shortlistAddForm } from '../career-inbox-shortlist.mjs';
import { SORT_VALUE, readFilters, apply, form, ageText, actionForm, waitingCount } from '../career-inbox.mjs';
import { oneClickForm, pasteNote, formHelperLink, quickEvaluateForm, evaluateButtonForm } from '../career-ai-forms.mjs';
import { foundBlock } from './found.mjs';

const PATH = '/career/inbox';
const SORTS = ['company', 'role', 'location', 'age', 'source', 'note'];
const TABS = [['open', 'Open'], ['blocked', 'Needs your help'], ['skipped', 'Hidden'], ['all', 'All']];
const SORT_LABEL = [['Age', 'age'], ['Company', 'company'], ['Role', 'role'], ['Place', 'location'], ['Source', 'source'], ['Note', 'note']];

// The classic buttons say Skip and Restore. Only the app's own word inside the button changes.
const hideWords = (f) => (f ? mapHtml(f, (s) => s.replace('>Skip</button>', '>Hide</button>').replace('>Restore</button>', '>Show again</button>')) : f);

function paste(ctx) {
  let job = null;
  let lists = [];
  try { job = ctx.oneClick?.active?.() ?? null; } catch { job = null; }
  try { lists = ctx.paste?.run?.list?.() ?? []; } catch { lists = []; }
  const match = mapHtml(quickEvaluateForm({ csrf: ctx.csrf, back: PATH, id: 'find-eval' }), (s) => s.replace('<h2>Only score a job</h2>', ''));
  // The long explanation and the form helper go in one line under the box, so the jobs sit high.
  const box = oneClickForm({ csrf: ctx.csrf, back: PATH, job, lists, id: 'find-paste', heading: 'Add a job', note: '', helper: '' });
  return html`<div class="fj-top" id="paste">${box}
<div class="fj-line"><details class="rp-fold"><summary>What can I paste?</summary>${pasteNote()}</details>
<details class="rp-fold fj-match"><summary>Only get the match</summary>${match}</details>${formHelperLink(app('Form helper'))}</div></div>`;
}

function row(i, ctx, listed) {
  const company = i.company || 'No company';
  const badges = html`${i.tag ? html` <span class="badge badge-neutral">${i.tag}</span>` : ''}${i.skipped ? html` <span class="badge badge-neutral">Hidden</span>` : i.blocked ? html` <span class="badge badge-warn">Needs your help</span>` : ''}`;
  const meta = [i.location, ageText(i), i.source].filter(Boolean).join(' · ');
  const title = html`<b>${name(company)}</b>${badges}<span class="fj-role">${name(i.role)}</span>${meta ? html`<span class="fj-meta">${meta}</span>` : ''}${i.note ? html`<span class="fj-meta">${i.note}</span>` : ''}`;
  const get = i.link && !i.skipped ? evaluateButtonForm({ csrf: ctx.csrf, back: PATH, url: i.link, label: 'Get match' }) : '';
  return html`<li class="fj-row"><div class="fj-what">${title}</div><div class="fj-acts">${get}${hideWords(actionForm(i, ctx.csrf))}${shortlistAddForm(i, ctx.csrf, listed.has(i.url))}${i.link ? html`<a class="btn btn-sm btn-quiet" href="${i.link}" target="_blank" rel="noopener noreferrer">Open posting</a>` : ''}</div></li>`;
}

function waiting(ctx, inbox) {
  const query = ctx.query ?? new URLSearchParams();
  const listed = new Set(readShortlist(ctx.state).map((x) => x.url));
  return section('Fresh for you', () => {
    if (inbox.state === 'too-big') return tooBigNote('pipeline.md');
    if (inbox.state === 'missing') return empty(html`No new jobs yet. Paste a link above, or <a href="/career/scan">search for jobs</a>.`);
    const items = inbox.items;
    const sources = [...new Set(items.map((i) => i.source ?? 'other'))].sort();
    const parsed = parseListQuery(query, { sorts: SORTS, defaultSort: 'age', defaultDir: 'asc' });
    const notes = [...parsed.notes];
    const f = readFilters(query, sources, notes);
    const counts = { open: 0, blocked: 0, skipped: 0, all: items.length };
    for (const i of items) counts[i.skipped ? 'skipped' : i.blocked ? 'blocked' : 'open']++;
    const tabItems = TABS.map(([t, label]) => [t, label, counts[t], `${PATH}${buildQuery(query, { tab: t === 'open' ? null : t, page: null })}`]);
    const found = apply(items, f, parsed.q);
    const pg = paginate(sortRows(found, SORT_VALUE[parsed.sort], parsed.dir), parsed.page, parsed.size);
    const state = { sort: parsed.sort, dir: parsed.dir };
    const filtering = Boolean(query.get('sort') || parsed.q || f.fresh || f.source || f.seniority || f.loc);
    const hiddenHere = f.tab === 'all' || f.tab === 'skipped' ? 0 : counts.skipped;
    const emptyMsg = items.length === 0 ? html`No new jobs. Paste a link above, or <a href="/career/scan">search for jobs</a>.` : 'No jobs match. Try another tab or clear the filters.';
    return html`${tabs(tabItems, f.tab)}
<details class="rp-fold"${filtering ? raw(' open') : ''}><summary>Search and filter</summary>${form(query, f, parsed, sources)}
<p class="fj-sort"><span>Sort by</span>${SORT_LABEL.map(([label, key]) => sortHeader(label, key, state, query, PATH))}</p></details>
${notes.map((n) => html`<p class="note">${n}</p>`)}
<p class="note">${found.length} of ${plural(items.length, 'job')} shown.${hiddenHere > 0 ? html` <a href="${PATH}?tab=skipped">Show hidden jobs again</a> (${hiddenHere})` : ''}</p>
${inbox.summaries > 0 ? html`<p class="note">${plural(inbox.summaries, 'summary line')} in the file ${inbox.summaries === 1 ? 'was' : 'were'} skipped, because ${inbox.summaries === 1 ? 'it is' : 'they are'} not a job.</p>` : ''}
${inbox.historyTooBig ? html`<p class="note">The scan history file is too big to show (over 5 MB), so first seen dates are missing.</p>` : ''}
${pg.total === 0 ? empty(emptyMsg) : html`<ul class="fj-list">${pg.items.map((i) => row(i, ctx, listed))}</ul>`}
${pager(pg, query, PATH)}`;
  });
}

// The other ways to find work, each one press away.
const way = (title, text, links) => html`<section class="rp-sheet"><h2>${title}</h2><p class="fj-meta">${text}</p><p class="fj-acts">${links.map(([href, label]) => html`<a class="btn btn-sm btn-secondary" href="${href}">${label}</a>`)}</p></section>`;
const aside = () => html`<aside class="fj-ways" aria-label="More ways to find jobs">
${way('Search', 'The companies on your list, an AI search of the web, or what earlier searches found.', [['/career/scan', 'Your companies'], ['/career/scan?tab=ai', 'AI search'], ['/career/scan?tab=fresh', 'Earlier finds']])}
${way('More like your best', 'Companies similar to the ones you match well.', [['/career/scan?tab=companies', 'Find companies']])}
</aside>`;

export async function render(ctx) {
  const inbox = readInbox(ctx.dataDir, ctx.today);
  // Roles that earlier searches found and that have no match yet (the same block as on Next up).
  const found = foundBlock(ctx, { here: true });
  const sub = inbox.state === 'ok' ? `${plural(waitingCount(inbox.items), 'job')} waiting` : '';
  const body = html`<div class="rp-two"><div class="fj-main">${paste(ctx)}${waiting(ctx, inbox)}${found}${shortlistPanel(ctx)}</div>${aside()}</div>`;
  return careerPage(PATH, { title: 'Find jobs', header: pageHeader({ title: 'Find jobs', sub }), body });
}
