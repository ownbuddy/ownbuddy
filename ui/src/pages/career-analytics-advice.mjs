// Analytics > What should I change? Start a search-advice run (read only Claude, through the confirmation page), then read its
// advice here: plain advice from the person's own results and up to five one-line rules, each with an "Add this rule" button
// (the confirmed action rules-add, which shows the added line and keeps _custom.md.bak). Nothing changes before that.
import { plainFiles } from '../data/plain-files.mjs';
import { signInBox } from './sign-in-box.mjs';
import { app, html, empty, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { careerFile } from '../files.mjs';
import { MIN_ROWS, hasRule, RISKY_RULE } from '../run/run-kinds/search-advice.mjs';
import { here, sayHere } from '../phone/words.mjs';

const PATH = '/career/analytics?view=advice';
const STATUS_WORD = { queued: 'Waiting', running: 'Working', done: 'Done', failed: 'Failed', cancelled: 'Stopped', interrupted: 'Stopped' };

// The advice of a finished run, or null.
export function readAdviceResult(runs, id) {
  try {
    const v = JSON.parse(runs?.readFile?.(id, 'advice.json') ?? 'null');
    if (!v || typeof v !== 'object') return null;
    const advice = (Array.isArray(v.advice) ? v.advice : []).filter((a) => a && typeof a.title === 'string' && a.title);
    const rules = (Array.isArray(v.rules) ? v.rules : []).filter((r) => r && typeof r.line === 'string' && r.line && !RISKY_RULE.test(r.line));
    const str = (s) => (typeof s === 'string' ? plainFiles(s) : '');
    return advice.length || rules.length ? { summary: str(v.summary), advice: advice.map((a) => ({ title: a.title, why: str(a.why), next: str(a.next) })), rules: rules.map((r) => ({ line: r.line, why: str(r.why) })) } : null;
  } catch { return null; }
}

function result(ctx, runId) {
  const run = ctx.runs?.get?.(runId);
  if (!run || run.kind !== 'search-advice') return empty('That run is not known.');
  if (run.status === 'queued' || run.status === 'running') {
    return html`<p role="status"><span class="tag tag-info">${STATUS_WORD[run.status]}</span> Claude is reading your results. It takes a few minutes. You can follow it under Tasks.</p>`;
  }
  if (run.status !== 'done') return signInBox(ctx, run, html`<p class="note">This ended without advice. ${here(run.error || '')} Nothing was changed.</p>`);
  const a = readAdviceResult(ctx.runs, runId);
  if (!a) return empty('The advice of this run could not be read.');
  let rules = '';
  try { rules = careerFile(ctx.dataDir, 'modes/_custom.md') ?? ''; } catch { rules = ''; }
  const c = csrfInput(ctx.csrf);
  return html`<section class="card prep-card advice-card">
<h2 class="prep-h">Your advice</h2>
${a.summary ? html`<p class="prep-summary">${sens(a.summary)}</p>` : ''}
${a.advice.length ? html`<h2 class="prep-h">What to try</h2><ol class="advice-list">${a.advice.map((x) => html`<li><strong>${x.title}</strong>${x.why ? html`<br>${x.why}` : ''}${x.next ? html`<br><span class="prep-hint">Next: ${x.next}</span>` : ''}</li>`)}</ol>` : ''}
</section>
${a.rules.length ? html`<section class="card prep-card"><h2 class="prep-h">Rules you could add</h2>
<p class="note"><strong>Read each rule before you add it.</strong> Claude wrote them from your files, and your reports hold text from job postings. Claude follows your house rules every time it scores a job or writes for you. Each Add shows you the change first, and a backup of your old rules is kept.</p>
<ul class="idea-list">${a.rules.map((r) => html`<li class="idea-card card"><p><strong>${sens(r.line)}</strong></p>${r.why ? html`<p class="note">${sens(r.why)}</p>` : ''}
${hasRule(rules, r.line) ? html`<p class="note"><span class="badge badge-good">In your rules</span></p>`
    : html`<form method="post" action="/career/do/rules-add">${c}<input type="hidden" name="line" value="${r.line}"><input type="hidden" name="back" value="${PATH}&amp;run=${runId}"><button type="submit" class="btn btn-sm btn-secondary">Add this rule<span class="sr-only">: ${r.line}</span></button></form>`}</li>`)}</ul>
<p class="note">You can change or remove a rule at any time under Settings, Your rules.</p></section>` : ''}`;
}

// adviceView(ctx, query, appsCount) -> the body of the What should I change? view.
export function adviceView(ctx, query, appsCount) {
  const run = query.get('run');
  const recent = (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'search-advice').slice(0, 5);
  const start = appsCount < MIN_ROWS
    ? empty(app(`Advice needs at least ${MIN_ROWS} applications in your tracker. You have ${appsCount}.`))
    : html`<form method="post" action="/career/do/run-start" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="search-advice"><input type="hidden" name="back" value="${PATH}">
<div class="row-actions row-actions-start"><button type="submit" class="btn btn-primary">What should I change?</button></div></form>
<p class="note">You see the cost estimate on the next page.</p>`;
  return html`<p>Claude's program runs on ${sayHere('this computer')} and reads your tracker, your reports and your house rules; what it reads is sent to Anthropic to answer, and nothing goes to an employer. It tells you, in plain words, what is working and what to try. It can suggest rules for Claude to follow; none is added until you press Add and confirm.</p>
${start}
${run && RUN_ID_RE.test(run) ? result(ctx, run) : ''}
${recent.length ? html`<h2 class="prep-h">Earlier advice</h2><ul>${recent.map((r) => html`<li><a href="${PATH}&amp;run=${r.id}">${r.label || 'Advice'}</a> <span class="badge badge-neutral">${STATUS_WORD[r.status] ?? r.status}</span></li>`)}</ul>` : ''}`;
}
