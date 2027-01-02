// Applying: the queue of a pasted list in order. Each job shows what is ready (CV, cover letter, form, sign in, Submit).
// A job that needs the person (sign in, the check page, the final Submit) never holds up the next one. Ownbuddy never
// types a password and never presses Submit. The actions are the direct paste-move, paste-pause, paste-resume, paste-stop.
import { html, name } from '../html.mjs';
import { ring, postForm, hid } from './paste-parts.mjs';
import { ON_MAC_NOTE } from '../phone/draw.mjs';

const JOB = (id) => `/career/one-click/${id}`;
const li = (cls, mark, text, link = '') => html`<li class="${cls}"><span class="s" aria-hidden="true">${mark}</span>${text}${link}</li>`;
const lk = (href, label) => html`<a class="lk" href="${href}">${label}</a>`;
// Review CV and Review letter open the PDF itself in a new tab; before the tracker row exists they open the job page.
// In the Mac app a PDF opens in a window of its own.
const file = (n, kind, fallback, label, inApp) => (n ? html`<a class="lk" href="/career/applications/${n}/pdf/${kind}" target="_blank" rel="noopener">${label}<span class="sr-only"> (opens in a new ${inApp ? 'window' : 'tab'})</span></a>` : lk(fallback, label));

// The state of one job: its parts, its card class and what the person can do next.
function partsList(row, inApp) {
  const { parts, jobId, apply } = row;
  if (!parts) {
    if (apply?.status === 'failed') return { cls: 'needs', items: [li('n', '!', apply.error || 'This job could not start.')] };
    if (apply?.status === 'skipped') return { cls: '', items: [li('z', '\u00B7', apply.error || 'Left out.')] };
    return { cls: '', items: [li(apply?.status === 'saving' ? 'w' : 'z', apply?.status === 'saving' ? '\u22EF' : '\u00B7', apply?.status === 'saving' ? 'Saving its evaluation' : 'In line. Starts after the jobs before it.')] };
  }
  const to = JOB(jobId);
  const items = [
    parts.cv === 'ready' ? li('', '\u2713', 'Tailored CV ready', file(parts.n, 'cv', to, 'Review CV', inApp)) : parts.cv === 'working' ? li('w', '\u22EF', 'Making the CV') : parts.cv === 'stopped' ? li('n', '!', 'The CV stopped') : li('z', '\u00B7', 'Tailored CV: not started'),
    parts.cover === 'skipped' ? li('z', '\u00B7', 'No cover letter for this one') : parts.cover === 'ready' ? li('', '\u2713', 'Cover letter ready', file(parts.n, 'cover', to, 'Review letter', inApp)) : parts.cover === 'working' ? li('w', '\u22EF', 'Writing the cover letter') : li('z', '\u00B7', 'Cover letter: not started'),
  ];
  if (parts.signIn) items.push(li('n', '!', `Needs sign in at ${parts.signIn}`), li('z', '\u00B7', 'Form: waiting for sign in'));
  else if (parts.check) items.push(li('n', '!', 'Needs your check', lk(to, 'Open')));
  else items.push(parts.form === 'filled' ? li('', '\u2713', 'Form filled') : parts.form === 'filling' ? li('w', '\u22EF', 'Filling the form') : li('z', '\u00B7', 'Form: not started'));
  if (parts.submit) items.push(li('n', '!', 'Waiting for your Submit'));
  if (parts.status === 'done') items.push(li('', '\u2713', 'Applied'));
  if (parts.stopped) items.push(li('n', '!', `Stopped: ${parts.stopped}`));
  return { cls: parts.submit ? 'waiting' : parts.signIn || parts.check || parts.stopped ? 'needs' : '', items };
}

function card(list, row, n, queued, ctx) {
  const it = list.items.find((x) => x.i === row.i) ?? {};
  const { cls, items } = partsList(row, ctx.macApp?.inApp);
  const parts = row.parts;
  const at = queued.indexOf(row.i);
  const move = at < 0 || ctx.phone ? '' : html`<span class="reorder">${['up', 'down'].map((d) => postForm('paste-move', ctx.csrf, html`${hid('id', list.id)}${hid('i', row.i)}${hid('dir', d)}<button type="submit" class="btn" aria-label="Move ${row.company || 'this job'} ${d}"${(d === 'up' ? at === 0 : at === queued.length - 1) ? html` disabled` : ''}>${d === 'up' ? '\u2191' : '\u2193'}</button>`, 'pp-inline'))}</span><span class="hint">Waiting jobs can be moved.</span>`;
  return html`<article class="apply ${cls}" id="job-${row.i}"><div class="head"><span class="pos">${n}</span><div><h3>${name(row.title)}</h3><p class="hint">${name(row.company)}${it.location ? html` &middot; ${it.location}` : ''}</p></div>${ring(it.value)}</div>
<ul class="parts">${items}</ul>
${parts?.signIn ? html`<div class="signin"><p><b>Sign in yourself.</b> Ownbuddy never types passwords. The other jobs keep going meanwhile.</p><div class="row"><a class="btn btn-primary" href="${JOB(row.jobId)}">Open the job page</a></div></div>` : ''}
${parts?.submit ? html`<div class="row"><a class="btn btn-primary" href="${JOB(row.jobId)}">Open and submit</a><span class="hint">The form opens with everything filled. You press Submit.</span></div>` : ''}
${move ? html`<div class="row">${move}</div>` : ''}</article>`;
}

export function queueView(list, rows, ctx) {
  const queued = rows.filter((r) => r.apply?.status === 'queued').map((r) => r.i);
  const act = (name_, label, cls = 'btn') => postForm(name_, ctx.csrf, html`${hid('id', list.id)}<button type="submit" class="${cls}">${label}</button>`, 'pp-inline');
  const active = list.status === 'applying';
  return html`<section aria-label="Applying"><section class="card${list.paused ? ' paused' : ''}"><div class="queuebar"><div><h2>Your apply queue</h2><p class="reason"><span aria-hidden="true">&#8645;</span>${list.orderNote || 'Highest score first.'} Say "Quillbrook first" or "only remote" in the box on Job hunt to change this.</p></div>
${active ? html`<div class="row">${list.paused ? (ctx.phone ? '' : act('paste-resume', 'Resume the queue', 'btn btn-primary')) : act('paste-pause', 'Pause the queue')}${list.stopAfter ? html`<span class="tag tag-warning">Stops after this job</span>` : act('paste-stop', 'Stop after this job')}</div>` : ''}</div>
${list.paused && active ? html`<p><span class="tag tag-warning">The queue is paused. Jobs in progress finish, nothing new starts.</span></p>` : ''}${ctx.phone && list.paused && active ? ON_MAC_NOTE : ''}</section>
${rows.length ? rows.map((r, k) => card(list, r, k + 1, queued, ctx)) : html`<p class="hint">Nothing is in the queue.</p>`}</section>`;
}
