// Tell Claude about your skills > Is this course worth it? Start a training-check run (web only, through the confirmation
// page), then read its answer here: a verdict, the six questions in plain words, and a week by week plan or a better choice.
import { signInBox } from './sign-in-box.mjs';
import { html, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { speakControls } from './speak.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { ASPECTS, VERDICTS } from '../run/run-kinds/training-check.mjs';
import { here } from '../phone/words.mjs';

const PATH = '/career/skills';
const ASPECT_LABEL = { goal: 'Does it fit your goal?', recruiters: 'What recruiters think', time: 'Time it takes', instead: 'What else you could do', risks: 'Risks', shows: 'Something to show' };
const VERDICT_TAG = { do: 'tag-success', timebox: 'tag-info', skip: 'tag-warning' };
const STATUS_WORD = { queued: 'Waiting', running: 'Working', done: 'Done', failed: 'Failed', cancelled: 'Stopped', interrupted: 'Stopped' };

export function readTrainingResult(runs, id) {
  try {
    const v = JSON.parse(runs?.readFile?.(id, 'training.json') ?? 'null');
    if (!v || !Object.hasOwn(VERDICTS, v.verdict)) return null;
    const str = (s) => (typeof s === 'string' ? s : '');
    return { course: str(v.course), verdict: v.verdict, summary: str(v.summary), weeks: Number.isInteger(v.weeks) ? v.weeks : null,
      aspects: Object.fromEntries(ASPECTS.map((k) => [k, str(v.aspects?.[k])])),
      plan: (Array.isArray(v.plan) ? v.plan : []).filter((p) => typeof p === 'string' && p), instead: str(v.instead) };
  } catch { return null; }
}

function result(ctx, id) {
  const run = ctx.runs?.get?.(id);
  if (!run || run.kind !== 'training-check') return html`<p class="note">That check is not known.</p>`;
  if (run.status === 'queued' || run.status === 'running') return html`<p role="status"><span class="tag tag-info">${STATUS_WORD[run.status]}</span> Claude is looking the course up. It takes a few minutes. You can follow it under Tasks.</p>`;
  if (run.status !== 'done') return signInBox(ctx, run, html`<p class="note">This ended without an answer. ${here(run.error || '')}</p>`);
  const r = readTrainingResult(ctx.runs, id);
  if (!r) return html`<p class="note">The answer of this check could not be read.</p>`;
  const rows = ASPECTS.filter((k) => r.aspects[k]);
  return html`<div class="training-result" id="training-result">
<h3>${sens(r.course || 'The course')} <span class="tag ${VERDICT_TAG[r.verdict]}">${VERDICTS[r.verdict]}${r.verdict === 'timebox' && r.weeks ? `, at most ${r.weeks} weeks` : ''}</span></h3>
${r.summary ? html`<p>${sens(r.summary)}</p>` : ''}
${rows.length ? html`<dl class="training-aspects">${rows.map((k) => html`<dt>${ASPECT_LABEL[k]}</dt><dd>${sens(r.aspects[k])}</dd>`)}</dl>` : ''}
${r.verdict !== 'skip' && r.plan.length ? html`<h4>Your plan</h4><ol>${r.plan.map((p) => html`<li>${sens(p)}</li>`)}</ol>` : ''}
${r.verdict === 'skip' && r.instead ? html`<h4>Better instead</h4><p>${sens(r.instead)}</p>` : ''}
<p class="note">Claude found this on the web. Check the price and dates on the course page before you sign up.</p></div>`;
}

// trainingCard(ctx, gaps): the Is this course worth it? card. gaps: skill names jobs keep asking for (sent with the course).
export function trainingCard(ctx, gaps = []) {
  const id = ctx.query?.get?.('training');
  const recent = (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'training-check').slice(0, 5);
  return html`<section class="card" id="training"><h2>Is this course worth it?</h2>
<p>Thinking about a course or a certificate? Paste its link or write its name. Claude looks it up and tells you whether it helps you get the jobs you want, or what to do instead.</p>
<form method="post" action="/career/do/run-start" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="training-check"><input type="hidden" name="back" value="${PATH}#training">
${gaps.slice(0, 10).map((g) => html`<input type="hidden" name="gaps" value="${g}">`)}
<label for="training-course">Course link or name</label><input id="training-course" class="input-wide" name="course" maxlength="400" required placeholder="Say it or type it. For example: Cloud developer certificate">
${speakControls('training-course', { submit: html`<button type="submit" class="btn btn-primary">Check this course</button>` })}</form>
<p class="note">Only the course, the roles you aim for and the skill names are sent. You see the cost estimate on the next page.</p>
${id && RUN_ID_RE.test(id) ? result(ctx, id) : ''}
${recent.length ? html`<h3>Earlier checks</h3><ul>${recent.map((r) => html`<li><a href="${PATH}?training=${r.id}#training-result">${(r.label || 'Course check').replace(/^Is this course worth it\? · /, '')}</a> <span class="badge badge-neutral">${STATUS_WORD[r.status] ?? r.status}</span></li>`)}</ul>` : ''}
</section>`;
}
