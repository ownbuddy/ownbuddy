// Raise a score: for one job below 4.0, where its score comes from and the short questions that could raise it.
// The form posts to paste-gaps: id, i, q (one per question key), level:<key> = yes|little|no, note:<key>, more, save=1.
// Claude never adds a skill the person did not confirm. Question words come from the posting and the CV: always escaped.
import { plainFiles } from '../data/plain-files.mjs';
import { html, name } from '../html.mjs';
import { LEVELS, gapFact } from '../data/paste-gaps.mjs';
import { GOOD } from '../run/paste-run.mjs';
import { ring, postForm, hid, PAGE, barStep, bandOf, score1 } from './paste-parts.mjs';
import { foundInCv } from '../data/cv-quotes.mjs';
import { speakControls } from './speak.mjs';

const num = (s) => { const m = /\d+(?:\.\d+)?/.exec(String(s ?? '')); return m ? Number(m[0]) : null; };

function subs(dims) {
  if (!dims?.length) return html`<p class="hint">The report has no score breakdown for this job.</p>`;
  return html`<div class="subs">${dims.map((d) => {
    const v = score1(num(d.score));
    return html`<div class="sub${v === null ? '' : ` sub-${bandOf(v)}`}"><span>${d.name}</span><span class="bar2"><i class="bw-${barStep(v)}"></i></span><b>${v === null ? d.score || '' : v.toFixed(1)}</b>${d.note ? html`<span class="note">${plainFiles(d.note)}</span>` : ''}</div>`;
  })}</div>`;
}

function question(q, saved, dataDir) {
  const key = q.key;
  return html`<div class="q"><input type="hidden" name="q" value="${key}"><b>${q.requirement}</b>${q.importance ? html` <span class="tag">${q.importance}</span>` : ''}
<div class="pair"><div><span>The posting asks</span>${q.requirement}</div><div><span>Found in your CV</span>${foundInCv(dataDir, q.evidence)}</div></div>
<fieldset class="opts"><legend>Your answer</legend>${Object.entries(LEVELS).map(([k, label]) => html`<label class="opt"><input type="radio" name="level:${key}" value="${k}"${saved?.level === k ? html` checked` : ''}><span>${label}</span></label>`)}</fieldset>
<label class="note-l" for="note-${key}">A few words (optional)</label><input id="note-${key}" type="text" name="note:${key}" maxlength="200" value="${saved?.note ?? ''}" autocomplete="off"></div>`;
}

// The line that would be saved to the profile, shown under the tick: the saved answer, or what "I know it" would write.
function saveLines(b, it) {
  const lines = b.questions.map((q) => gapFact(q, it.answers?.[q.key]?.level ? it.answers[q.key] : { level: 'yes' })).filter(Boolean);
  return lines.length ? html`<div class="save-lines"><p class="hint">Only what you confirm is saved, one short line each. For example, with "I know it":</p><ul>${lines.map((l) => html`<li>${l}</li>`)}</ul></div>` : '';
}

// The result after a score again: old -> new, and where the job moved to.
function result(it) {
  if (typeof it.prev !== 'number' || it.score !== 'done') return '';
  const up = it.value >= GOOD;
  return html`<section class="result" role="status"><div class="arrow"><s><span class="sr">Was </span>${it.prev.toFixed(1)}</s><span aria-hidden="true">&rarr;</span><span><span class="sr">Now </span>${Number(it.value).toFixed(1)}</span></div>
<div><b>${up ? 'Moved to Good matches.' : it.value > it.prev ? 'Higher, but still below 4.0.' : 'The score did not rise.'}</b><p class="hint">Your answers are used the next time this kind of job is scored.</p></div></section>`;
}

export function raiseView(list, it, ctx) {
  const b = it.breakdown;
  const same = list.items.filter((x) => x.i !== it.i && x.score === 'done' && x.value < GOOD && x.breakdown?.questions?.some((q) => b.questions.some((m) => m.key === q.key)));
  return html`<section id="raise" aria-label="Raise a score"><p><a href="${PAGE(list.id)}">&larr; Back to the review</a></p>
<section class="card batch"><p class="eyebrow">Before any CV is made</p><h2>Why ${name(it.company)} is at ${Number(it.value).toFixed(1)}, and how to raise it</h2>
<p class="hint">${name(it.title)} &middot; ${name(it.company)}${it.location ? html` &middot; ${it.location}` : ''}.${same.length ? html` These answers also help ${same.map((x, k) => html`${k ? ', ' : ''}${name(x.company)}`)}.` : ''}</p>
<div class="row">${ring(it.value, { big: true, label: 'Now', say: 'Score now' })}${ring(GOOD, { big: true, label: 'Goal', say: 'Goal' })}</div></section>
${result(it)}
<section class="card"><h3>Where the score comes from</h3>${subs(b.dims)}${b.why?.length ? html`<h3>Why it is low</h3><ul class="why-list">${b.why.map((w) => html`<li>${plainFiles(w)}</li>`)}</ul>` : ''}</section>
<section class="card"><h3>${b.questions.length === 1 ? 'One question' : `${b.questions.length} questions`}</h3><p class="hint">Say what is true. Claude never adds a skill you do not have.</p>
${postForm('paste-gaps', ctx.csrf, html`${hid('id', list.id)}${hid('i', it.i)}${b.questions.map((q) => question(q, it.answers?.[q.key], ctx.dataDir))}
<div class="q"><label for="more-${it.i}"><b>Tell Claude more</b></label><textarea id="more-${it.i}" name="more" rows="3" maxlength="300" placeholder="For example: I built an admin tool for our support team in 2021."></textarea>${speakControls(`more-${it.i}`, { auto: false })}</div>
<label class="check"><input type="checkbox" name="save" value="1" checked> Save these to my profile, so the next jobs know too</label>${saveLines(b, it)}
<div class="row"><button type="submit" class="btn btn-primary">Score again</button><span class="hint">Answer at least one question, or tell Claude more.</span></div>`, 'pp-form pp-raise')}</section></section>`;
}
