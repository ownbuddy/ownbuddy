// Insights (new look), route /career/analytics: every chart of the classic Analytics page, then then, in one fold, the
// numbers only the classic Today page showed, the companies that went quiet, and the way to What changed. Read only.
import { app, html, mapHtml, details } from '../../html.mjs';
import { attempt } from '../../files.mjs';
import { plural } from '../../text.mjs';
import { readTracker, numberWarnings } from '../../data/tracker.mjs';
import { readFollowUps } from '../../data/follow-ups.mjs';
import { upcomingInterviews, INTERVIEW_WINDOW_DAYS } from '../../data/interviews.mjs';
import { statusWord } from '../../look/words.mjs';
import { newWord } from '../../look/phrases.mjs';
import { render as analytics } from '../career-analytics.mjs';
import { journey, readyNums } from '../../data/journey.mjs';
import { journeyLine } from './my-jobs.mjs';
import { activitySection, reportsSection } from '../career-stats.mjs';
import { quietCompaniesSection } from '../career-follow-ups-extra.mjs';
import { readDue, warningNotes } from '../career.mjs';

const TAB_WORDS = [['>Progress</a>', '>How far your jobs get</a>'], ['>Insights</a>', '>What works</a>'], ['>Search stats</a>', '>Pay and places</a>']];
const OTHER_TABS = new Set(['insights', 'search', 'advice']);

// Each number once, with one meaning. "Where your jobs stand" counts where each job is now. "How far they got" counts
// every job that ever reached a step, history included (the classic page's own funnel), so a job that replied and was
// then turned down still counts as a reply. The average match is the funnel's average too.
const score = (n) => (Number.isFinite(n) && n > 0 ? n.toFixed(1) : 'none');
const draw = (ctx, more) => ({
  top: (m) => {
    const rows = attempt(() => readTracker(ctx.dataDir)).value ?? [];
    let ready = new Set();
    try { ready = readyNums(ctx.oneClick?.list?.() ?? []); } catch { ready = new Set(); }
    const unscored = rows.filter((r) => r.score === null || r.score === undefined).length;
    return html`<h2 class="in-head">Where your jobs stand now</h2>${journeyLine(journey(rows, ready), '', {}, 'mj-journey in-line')}<p class="in-summary">${m.activeApps} are in progress. The average match is ${score(m.avgScore)} and the best is ${score(m.topScore)}.${unscored ? html` ${plural(unscored, 'job has', 'jobs have')} no score yet.` : ''}</p>`;
  },
  funnel: (m) => html`<p class="note">How many ever reached each step. From Replied on, the share is of the applications sent.</p><div class="mj-journey in-line"><ol>${m.funnel.map((s) => html`<li><span class="in-stop"><b>${s.count}</b><span>${statusWord(s.label)}</span><small>${Math.round(s.pct ?? 0)}%</small></span></li>`)}</ol></div>`,
  flow: (sankey) => {
    const max = Math.max(1, ...sankey.nodes.map((n) => n.value));
    return html`<ul class="in-flow">${sankey.nodes.map((n) => html`<li><span>${newWord(n.label)}</span><meter min="0" max="${max}" value="${n.value}" aria-hidden="true"></meter><b>${n.value}</b></li>`)}</ul>`;
  },
  // The path of every application repeats the counts above in finer steps, so it sits in "More numbers".
  page: (p) => {
    more.flow = p.flow;
    const sample = /This is a small sample[^<]*/.exec(p.rates.__html)?.[0];
    return html`${p.top}${p.funnel}${sample ? html`<p class="chart-note">This is a small sample, so read these rates with care.</p>` : ''}${p.scores}${p.weekly}`;
  },
});

// The numbers only the classic Today page had. Everything it repeated from the charts above is left out.
async function moreNumbers(ctx, flow) {
  const tracker = attempt(() => readTracker(ctx.dataDir));
  const rows = tracker.value ?? null;
  const list = rows ?? [];
  if (!list.length) return { warnings: '', body: '' };
  const fuRead = attempt(() => readFollowUps(ctx.dataDir));
  const ivRead = attempt(() => upcomingInterviews(ctx.dataDir, list, ctx.today));
  const cad = await readDue(ctx, rows);
  const fu = fuRead.value;
  const warnings = numberWarnings(list);
  if (fu && fu.badDates > 0) warnings.push(`${plural(fu.badDates, 'check-in log row has', 'check-in log rows have')} an unreadable date and ${fu.badDates === 1 ? 'was' : 'were'} skipped.`);
  const body = html`<p class="in-summary">Interviews in the next ${INTERVIEW_WINDOW_DAYS} days: <b>${ivRead.error ? 'Unknown' : (ivRead.value ?? []).length}</b>. Check-ins due: <b>${cad.note ? 'Unknown' : cad.due.length}</b>.</p>
${flow ?? ''}${activitySection({ ctx, list, fu, fuError: fuRead.error })}${reportsSection(ctx, list)}`;
  return { warnings: warningNotes(warnings), body };
}

export async function render(ctx) {
  const more = {};
  const classic = await analytics(ctx, draw(ctx, more));
  const first = !OTHER_TABS.has(ctx.query?.get('view'));
  let extra = '';
  if (first) {
    const numbers = await moreNumbers(ctx, more.flow);
    extra = html`${numbers.warnings}${numbers.body ? details(app('More numbers'), numbers.body) : ''}${await quietCompaniesSection(ctx)}`;
  }
  const changed = html`<p class="in-changed"><a class="btn btn-secondary" href="/career/history">What changed</a></p>`;
  const body = mapHtml(classic.body, (s) => {
    let out = s.replace('<h1>Analytics</h1>', '<h1>Insights</h1>');
    for (const [from, to] of TAB_WORDS) out = out.replace(from, to);
    const end = out.lastIndexOf('</div></div>');
    return `${out.slice(0, end)}${extra.__html ?? ''}${changed.__html}${out.slice(end)}`;
  });
  return { ...classic, title: 'Insights', body };
}
