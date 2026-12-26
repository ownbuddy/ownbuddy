// "Earlier questions": what the person asked Claude, on a tab or on one item, newest first, and the page with all of
// them. Read only, from the saved runs.
import { join } from 'node:path';
import { html, pager } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { paginate } from '../list.mjs';
import { longDate, localToday } from '../dates.mjs';
import { createDecisions, stateOf, tabOf } from '../tasks/tasks.mjs';
import { CONVERSATION_KINDS, wordsOf, shorten, plainName, belongsTo } from '../data/asks.mjs';
import { resultHref } from './task-card.mjs';
import { aiOfRun } from '../ai-words.mjs';

const NEWEST = 5;
const ITEM = /^[a-z0-9][a-z0-9-]{0,70}$/;
const STATE = {
  waiting: ['Waiting to start', 'tag-neutral'], 'needs-you': ['Waiting for you', 'tag-warning'],
  done: ['Done', 'tag-success'], failed: ['Did not finish', 'tag-danger'], stopped: ['Stopped', 'tag-neutral'],
};
const HOME = {
  reminders: () => '/reminders', notes: (i) => (i ? `/notes/${i}` : '/notes'), learn: (i) => (i ? `/learn/${i}` : '/learn'),
  expenses: () => '/expenses', people: (i) => (i ? `/people/${i}` : '/people'), letters: (i) => (i ? `/letters/${i}` : '/letters'),
  career: (i) => (i ? `/career/applications/${Number(i)}` : '/career'),
};

const savedOf = (runs, id) => (file) => { try { return JSON.parse(runs.readFile(id, file) || 'null'); } catch { return null; } };

// The questions of one tab (and one item), newest first.
export function askedRuns(ctx, tab, item = '') {
  const all = ctx.runs?.list?.() ?? [];
  return all.filter((r) => CONVERSATION_KINDS.has(r.kind) && tabOf(r) === tab && !r.params?.bulk
    && (!item || belongsTo(r, tab, item, savedOf(ctx.runs, r.id))));
}

function rows(ctx, list) {
  const decisions = createDecisions(join(ctx.dataDir, 'ui-state')).all();
  return html`<ul class="doc-list">${list.map((r) => {
    const state = stateOf(r, decisions);
    const [word, cls] = state === 'working' ? [`${aiOfRun(r).Name} is working`, 'tag-info'] : STATE[state];
    const when = r.createdAt ? longDate(localToday(new Date(r.createdAt))) : '';
    return html`<li class="doc-item"><div class="doc-main"><a class="doc-title private" href="${resultHref(r)}">${shorten(wordsOf(r) || plainName(r.kind))}</a><span class="doc-meta">${when}</span></div><span class="doc-badges"><span class="tag ${cls}">${word}</span></span></li>`;
  })}</ul>`;
}

// The card under an Ask box. Nothing asked yet: nothing at all.
export function askedCard(ctx, tab, item = '') {
  const list = askedRuns(ctx, tab, String(item));
  if (!list.length) return '';
  const all = `/${tab}/earlier-questions${item ? `?item=${item}` : ''}`;
  return html`<section class="card asked-card" aria-label="Earlier questions"><h2>Earlier questions</h2>${rows(ctx, list.slice(0, NEWEST))}
${list.length > NEWEST ? html`<p class="see-all"><a href="${all}">See all ${list.length}</a></p>` : ''}</section>`;
}

function renderAll(ctx) {
  const { tab } = ctx.params;
  const raw = String(ctx.query?.get('item') ?? '');
  const item = ITEM.test(raw) ? raw : '';
  const info = paginate(askedRuns(ctx, tab, item), Number.parseInt(ctx.query?.get('page') ?? '1', 10), 50);
  const body = info.total ? html`<section class="card">${rows(ctx, info.items)}</section>${info.total > info.size ? pager(info, ctx.query, `/${tab}/earlier-questions`) : ''}`
    : html`<p class="empty">Nothing asked here yet.</p>`;
  return { title: 'Earlier questions', body: html`${pageHeader({ title: 'Earlier questions', back: [HOME[tab](item), 'Back'] })}${body}` };
}

const ALL = /^\/(notes|learn|expenses|people|letters|reminders|career)\/earlier-questions$/;
export function askedRoute(path) {
  const m = ALL.exec(path);
  return m ? { render: renderAll, params: { tab: m[1] } } : null;
}
