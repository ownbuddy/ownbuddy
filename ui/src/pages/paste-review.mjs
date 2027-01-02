// A pasted list while it is read (Reading) and once it is read (Review): counts, the batch questions card, the groups
// Good matches, Below 4.0, Needs the link, Already have, and the error cards, with the sticky Apply for me bar.
// Every job and company word is pasted text: it goes through name() or html``, never raw.
import { plainFiles } from '../data/plain-files.mjs';
import { signInButton, isSignedOut, NOT_SIGNED_IN } from './sign-in-box.mjs';
import { app, html, name } from '../html.mjs';
import { groupOf, GOOD } from '../run/paste-run.mjs';
import { csrfInput } from '../http.mjs';
import { ring, postForm, hid, PAGE } from './paste-parts.mjs';
import { here, onPhone } from '../phone/words.mjs';
import { ON_MAC_NOTE } from '../phone/draw.mjs';

const FORM = 'paste-apply-form';
const byScore = (a, b) => (b.value ?? 0) - (a.value ?? 0) || a.i - b.i;
export const groupsOf = (items) => {
  const g = { good: [], low: [], link: [], have: [], closed: [], failed: [], reading: [] };
  for (const it of items) g[groupOf(it)].push(it);
  g.good.sort(byScore); g.low.sort(byScore);
  return g;
};
const meta = (it) => [it.company ? name(it.company) : '', it.location, it.posted].filter((x) => x && String(x).length).map((x, k) => (k ? html` &middot; ${x}` : x));
const heading = (cls, title, n, sub) => html`<div class="grp grp-${cls}"><h2>${title}</h2><span class="n">${n} ${n === 1 ? 'job' : 'jobs'}</span><span class="gsub">${sub}</span></div>`;

// Questions not answered yet on jobs below 4.0, and how many jobs they touch: the batch card.
export function openQuestions(items) {
  const keys = new Set();
  const jobs = [];
  for (const it of items) {
    if (it.score !== 'done' || it.value >= GOOD || it.apply || it.have) continue;
    const open = (it.breakdown?.questions ?? []).filter((q) => !it.answers?.[q.key]);
    if (!open.length) continue;
    jobs.push(it);
    for (const q of open) keys.add(q.key);
  }
  return { questions: keys.size, jobs };
}

function goodRow(it) {
  return html`<article class="job ${onPhone() ? 'noscore' : 'sel'}">${onPhone() ? '' : html`<label class="tick"><input type="checkbox" name="pick" value="${it.i}" form="${FORM}" checked><span class="sr">Apply to ${it.title}, ${it.company}</span></label>`}
<div><div class="t">${name(it.title)}</div><div class="m">${meta(it)}</div>${it.why ? html`<p class="why">${plainFiles(it.why)}</p>` : ''}${raisedTag(it)}</div>${ring(it.value)}</article>`;
}
const raisedTag = (it) => (typeof it.prev === 'number' && it.value > it.prev ? html`<div class="acts"><span class="tag tag-success">&#10003; Raised from ${it.prev.toFixed(1)}</span></div>` : '');

function lowRow(list, it) {
  const q = it.breakdown?.questions?.length ?? 0;
  return html`<article class="job${onPhone() ? ' noscore' : ''}" id="job-${it.i}">${onPhone() ? '' : html`<label class="tick"><input type="checkbox" name="pick" value="${it.i}" form="${FORM}"><span class="sr">Apply anyway to ${it.title}, ${it.company}</span></label>`}
<div><div class="t">${name(it.title)}</div><div class="m">${meta(it)}</div>${it.why ? html`<p class="why">${plainFiles(it.why)}</p>` : ''}
<div class="acts"><a class="btn btn-secondary" href="${PAGE(list.id)}?raise=${it.i}#raise">Why is this low?</a>${q ? html`<span class="tag tag-warning">${q} ${q === 1 ? 'question' : 'questions'}</span>` : ''}${it.value < 3.0 ? html`<span class="tag">Unlikely to rise much</span>` : ''}${typeof it.prev === 'number' && it.value !== it.prev ? html`<span class="tag tag-info">Was ${it.prev.toFixed(1)}</span>` : ''}</div></div>${ring(it.value)}</article>`;
}

const linkForm = (list, it, csrf) => postForm('paste-link', csrf, html`${hid('id', list.id)}${hid('i', it.i)}<label class="sr" for="lk-${it.i}">Link to ${it.title} on the employer's site</label>
<input id="lk-${it.i}" type="url" name="url" placeholder="Paste the employer link" maxlength="2000" required autocomplete="off"><button type="submit" class="btn btn-primary">Use this link</button>`, 'pp-form paste');
const linkRow = (list, it, csrf) => html`<article class="job link-row"><div><div class="t">${name(it.title)}</div><div class="m">${meta(it)}</div>${linkForm(list, it, csrf)}</div></article>`;

const haveText = (h) => [h?.where, h?.status].filter(Boolean).join(': ') || 'Already in your lists';
const haveRow = (it) => html`<article class="job noscore dim"><div><div class="t">${name(it.title)}</div><div class="m">${meta(it)}</div></div><span class="tag tag-info">${haveText(it.have)}</span></article>`;

const errCard = (kind, icon, title, text, extra = '') => html`<section class="card err err-${kind}"><span class="ico" aria-hidden="true">${icon}</span><div><h3>${title}</h3><p>${text}</p>${extra}</div></section>`;

function errors(list, g, csrf) {
  const out = [];
  if (list.extra > 0) out.push(errCard('warn', '!', `${list.total} jobs pasted, the first ${list.items.length} were read`, app(`The other ${list.extra} were added to your Inbox. Read them later from there.`)));
  if (list.pausedUntil && new Date(list.pausedUntil) > new Date()) {
    const at = new Date(list.pausedUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    out.push(errCard('warn', '\u23F1', 'Claude needs a short rest', `The usage limit is reached. Scoring is paused and goes on by itself at ${at}. Nothing is lost.`));
  }
  for (const it of g.closed) out.push(errCard('bad', '\u00D7', 'This posting is closed', html`${name(it.company)}, ${name(it.title)} no longer takes applications. It is left out of the list.`));
  for (const it of g.failed) out.push(errCard('bad', '!', 'This job could not be scored', html`${name(it.company)}, ${name(it.title)}: ${isSignedOut(it.error) ? here(NOT_SIGNED_IN) : html`${here(it.error) || 'The scoring stopped.'} Paste the employer link to try again.`}`, isSignedOut(it.error) ? signInButton({ csrf }) : linkForm(list, it, csrf)));
  return out;
}

// Reading: what has been found so far, job by job.
export function readingView(list) {
  const n = list.items.length;
  const have = list.items.filter((it) => it.have).length;
  const linked = list.items.filter((it) => !it.have && !['pending', 'running'].includes(it.link)).length;
  const scored = list.items.filter((it) => !it.have && ['done', 'failed', 'closed'].includes(it.score)).length;
  const fresh = n - have;
  const row = (cls, mark, text) => html`<li class="${cls}"><span class="s" aria-hidden="true">${mark}</span>${text}</li>`;
  const state = (it) => (it.have ? 'Skipped, you already have it' : it.score === 'done' ? `Scored ${Number(it.value).toFixed(1)}` : it.score === 'running' ? (it.inLine ? 'In line' : 'Scoring now') : it.link === 'running' ? 'Looking for the employer link' : it.link === 'missing' ? 'Needs the link' : it.link === 'closed' || it.score === 'closed' ? 'Closed' : it.score === 'failed' ? 'Could not be scored' : 'In line');
  return html`<section class="card" aria-label="Reading"><h2>Reading your list</h2><p class="hint">You can leave this page. Claude keeps going and the Tasks button shows progress.</p>
<ul class="parts" aria-live="polite">${row('', '\u2713', `Found ${n} ${n === 1 ? 'job' : 'jobs'} on the page`)}${row(have ? '' : 'z', have ? '\u2713' : '\u00B7', `Skipped ${have} you already have`)}
${row(linked >= fresh ? '' : 'w', linked >= fresh ? '\u2713' : '\u22EF', `Finding employer links: ${linked} of ${fresh}`)}${row(scored >= fresh ? '' : scored || linked >= fresh ? 'w' : 'z', scored >= fresh ? '\u2713' : '\u22EF', `Scoring each job: ${scored} of ${fresh}`)}</ul>
<ol class="reading-list">${list.items.map((it) => html`<li><span class="t">${name(it.title)}</span> <span class="m">${name(it.company)}</span> <span class="tag">${state(it)}</span></li>`)}</ol></section>`;
}

export function reviewView(list, ctx) {
  const g = groupsOf(list.items);
  const open = openQuestions(list.items);
  const next = open.jobs[0];
  const read = list.items.length;
  return html`<div class="sum"><div><b>${read}</b><span>jobs read</span></div><div><b>${g.good.length}</b><span>good matches</span></div><div><b>${g.low.length}</b><span>below 4.0</span></div><div><b>${g.have.length}</b><span>already have</span></div></div>
${open.questions ? html`<section class="card batch"><p class="eyebrow">Raise your scores</p><h2>Claude has ${open.questions} ${open.questions === 1 ? 'question' : 'questions'} that affect ${open.jobs.length} ${open.jobs.length === 1 ? 'job' : 'jobs'}</h2>
<p class="hint">Answer once and it counts for every job that asks. It takes about a minute, before any CV is made.</p><div class="row"><a class="btn btn-primary" href="${PAGE(list.id)}?raise=${next.i}#raise">Answer ${open.questions} ${open.questions === 1 ? 'question' : 'questions'}</a></div></section>` : ''}
${errors(list, g, ctx.csrf)}
${heading('good', 'Good matches', g.good.length, ctx.phone ? 'Score 4.0 or more.' : 'Score 4.0 or more. Ticked for you.')}${g.good.length ? g.good.map(goodRow) : html`<p class="hint">No job reached 4.0 yet.</p>`}
${g.low.length ? html`${heading('low', 'Below 4.0', g.low.length, ctx.phone ? 'You can still apply to these on your Mac, or raise the score first.' : 'Not ticked. Tick one to apply anyway, or raise the score first.')}${g.low.map((it) => lowRow(list, it))}` : ''}
${g.link.length ? html`${heading('link', 'Needs the link', g.link.length, "Claude could not find this job on the employer's own site.")}${g.link.map((it) => linkRow(list, it, ctx.csrf))}` : ''}
${g.have.length ? html`${heading('have', 'Already have', g.have.length, 'Skipped, so you do not apply twice.')}${g.have.map(haveRow)}` : ''}
${ctx.phone ? ON_MAC_NOTE : html`<form id="${FORM}" method="post" action="/career/do/paste-apply" class="bar">${hid('id', list.id)}${csrfInput(ctx.csrf)}
<div class="bar-words"><label for="words">Your words for the order (optional)</label><input id="words" type="text" name="words" maxlength="300" value="${list.words ?? ''}" placeholder="Quillbrook first, only remote, top 5 only" autocomplete="off"><span class="hint">Ticked jobs go in order of score, highest first.</span></div>
<button type="submit" class="btn btn-primary">Apply for me</button></form>`}`;
}
