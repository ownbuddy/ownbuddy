// History page: every status change (this app and Claude Code chat) plus the other changes made here.
// Also served at /career/actions. Read only; Undo lives on the result page.
import { plainFiles } from '../data/plain-files.mjs';
import { app, html, name, icon, table, tabs, pager, tooBigNote } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader, initialsBadge, statusDot } from '../components.mjs';
import { attempt } from '../files.mjs';
import { paginate } from '../list.mjs';
import { readHistory, THIS_APP } from '../data/history.mjs';
import { shownEntry } from './career-actions.mjs';
import { appLine } from '../look/words.mjs';

const PATH = '/career/history';
const TABS = [['all', 'All'], ['status', 'Status changes'], ['other', 'Other changes']];
const SIZE = 50;

const tag = (text) => html`<span class="tag ${text === THIS_APP ? 'tag-info' : 'tag-neutral'}">${text}</span>`;

function matches(r, q) {
  if (!q) return true;
  const hay = `${r.company} ${r.role} ${r.text} ${r.num ?? ''} ${r.to} ${r.from ?? ''}`.toLowerCase();
  return hay.includes(q.toLowerCase());
}

function row(r, ctx) {
  const result = r.resultId ? html`<a class="btn btn-sm btn-quiet" href="/career/actions/${r.resultId}">Result</a>` : '';
  if (r.kind === 'status') {
    return [
      r.date, `#${r.num}`,
      html`<span class="who">${initialsBadge(r.company || '?')} <span>${name(r.company || 'Unknown company')}${r.role ? html`<br><span class="muted">${name(r.role)}</span>` : ''}</span></span>`,
      html`${r.from ? statusDot(r.from) : html`<span class="muted">none</span>`} <span class="muted">to</span> ${statusDot(r.to)}${r.undone ? html` <span class="tag tag-neutral">undone</span>` : ''}`,
      tag(r.sourceText), result,
    ];
  }
  const said = (ctx.look === 'route' && r.action && shownEntry(r, ctx.dataDir, ctx.today)) || appLine(r.text);
  return [r.date, '', '', html`${plainFiles(said)}${r.ok ? '' : html` <span class="tag tag-neutral">did not work</span>`}`, tag(r.sourceText), result];
}

export async function render(ctx) {
  const q = String(ctx.query?.get('q') ?? '').trim().slice(0, 100);
  const tabRaw = ctx.query?.get('tab');
  const tab = TABS.some(([k]) => k === tabRaw) ? tabRaw : 'all';
  const want = Number.parseInt(ctx.query?.get('page') ?? '1', 10);
  const got = attempt(() => readHistory(ctx.dataDir, ctx.state));
  const all = got.value?.rows ?? [];
  const searched = all.filter((r) => matches(r, q));
  const shown = searched.filter((r) => tab === 'all' || r.kind === tab);
  const info = paginate(shown, want, SIZE);
  const count = (k) => searched.filter((r) => k === 'all' || r.kind === k).length;
  const link = (k) => `${PATH}?${new URLSearchParams({ ...(q ? { q } : {}), ...(k === 'all' ? {} : { tab: k }) })}`.replace(/\?$/, '');
  const search = html`<form method="get" action="${PATH}" class="search" role="search"><label for="q" class="visually-hidden">Search</label>${icon('search')}<input type="search" id="q" name="q" value="${q}" maxlength="100" placeholder="Search company or role">${tab === 'all' ? '' : html`<input type="hidden" name="tab" value="${tab}">`}</form>`;
  const unreadable = got.value?.unreadable ?? 0;
  const body = html`${got.error ? tooBigNote('status-log.tsv') : ''}
    ${unreadable > 0 ? html`<p class="note">${unreadable} lines of the status log could not be read and were skipped.</p>` : ''}
    ${tabs(TABS.map(([k, label]) => [k, label, count(k), link(k)]), tab)}
    ${table(['When', '#', 'Company', 'Change', 'Source', ''], info.items.map((r) => row(r, ctx)), q ? 'Nothing matches this search.' : 'No changes yet.')}
    ${shown.length > SIZE ? pager(info, ctx.query ?? {}, PATH) : ''}`;
  return careerPage(PATH, {
    title: app('History'),
    next: trackerStep(ctx),
    header: pageHeader({ title: app('History'), sub: 'Every status change, from this app and from Claude Code chat', actions: search }),
    body,
  });
}
