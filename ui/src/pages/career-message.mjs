// Claude's outreach draft for one application: GET /career/applications/<n>/message/<run id>. While Claude works the page
// reloads itself (Stop); when the run failed or was stopped it says nothing was sent (Try again); when it is done it shows ONE
// draft in a box the person can edit and copy, the subject for an email, why this angle and when to follow up.
// It is never sent and nothing is saved: "Done" only closes the task, "Write another version" starts a new run.
import { signInBox } from './sign-in-box.mjs';
import { app, html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { createDecisions, stateOf } from '../tasks/tasks.mjs';
import { readTracker } from '../data/tracker.mjs';
import { WHO, WHERE, NOTE_LIMIT } from '../run/run-kinds/outreach-draft.mjs';
import { join } from 'node:path';
import { here } from '../phone/words.mjs';

const REFRESH = raw('<meta http-equiv="refresh" content="4">');
const WHERE_LABEL = { note: 'LinkedIn connection note', message: 'LinkedIn message', email: 'Email', apply: 'Application email', proposal: 'Job proposal' };
const button = (c, action, label, cls = 'btn-secondary') => html`<form method="post" action="${action}">${c}<button type="submit" class="btn ${cls}">${label}</button></form>`;

// The parsed draft of a finished run, or null.
export function readMessageResult(runs, id) {
  try {
    const v = JSON.parse(runs?.readFile?.(id, 'message.json') ?? 'null');
    return v && typeof v.message === 'string' && v.message.trim()
      ? { subject: String(v.subject ?? ''), message: v.message, angle: String(v.angle ?? ''), followUp: String(v.followUp ?? '') } : null;
  } catch { return null; }
}

function frame(ctx) {
  const { num, runId } = ctx.params;
  const run = ctx.runs?.get?.(runId);
  const row = run && run.kind === 'outreach-draft' && String(run.params?.n) === String(num) ? (readTracker(ctx.dataDir) ?? []).find((r) => r.num === num) : null;
  if (!row) return null;
  const app = `/career/applications/${num}`;
  return { run, row, app, self: `${app}/message/${runId}`, c: csrfInput(ctx.csrf), back: [app, row.company] };
}
const notFound = { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Message not found', back: ['/career/applications', app('Pipeline')] })}<p class="empty">This is not known. It may be older than the kept history.</p>` };

// "Lena Hoffmann, the hiring manager" or "the hiring manager".
const toWhom = (p) => (p?.name ? `${p.name}, ${WHO[p.who] ?? WHO.hm}` : WHO[p?.who] ?? WHO.hm);

// GET /career/applications/<n>/message/<run id>
export function renderMessage(ctx) {
  const f = frame(ctx);
  if (!f) return notFound;
  const { run, row, app, self, c, back } = f;
  const p = run.params ?? {};
  const where = Object.hasOwn(WHERE, p.where) ? p.where : 'message';
  const sub = `${row.company} · ${row.role}`;
  if (run.status === 'queued' || run.status === 'running') {
    return {
      title: 'Writing your message',
      body: html`${REFRESH}${pageHeader({ title: 'Writing your message', sub, back })}<section class="card" role="status">
<p><span class="tag tag-info">${run.status === 'queued' ? 'Waiting' : 'Working'}</span> ${run.status === 'queued' ? 'Waiting for another Claude task to finish.' : `Claude is writing one draft for ${toWhom(p)}, as ${WHERE[where]}. This takes about a minute.`}</p>
<p class="note">This page checks again every few seconds. You can leave it: the draft waits under Earlier questions on this job’s page, and under Tasks.</p>
<div class="row-actions row-actions-start">${button(c, `${self}/stop`, 'Stop', 'btn-sm btn-quiet')}</div></section>`,
    };
  }
  const m = run.status === 'done' ? readMessageResult(ctx.runs, run.id) : null;
  if (!m) {
    const stopped = run.status === 'cancelled';
    return {
      title: stopped ? 'You stopped this message' : 'Claude could not write this message',
      body: html`${pageHeader({ title: stopped ? 'You stopped this message' : 'Claude could not write this message', sub, back })}
${stopped ? '' : signInBox(ctx, run, html`<div class="notice notice-danger" role="alert">${String(here(run.error) || '').replace(/\s*Nothing was (sent or saved|saved|changed)\.\s*$/, '')} Nothing was sent or saved. You can try again with the same choices.</div>`)}
<section class="card"><div class="row-actions row-actions-start">${button(c, `${self}/retry`, stopped ? 'Write the message again' : 'Try again', 'btn-primary')}<a class="btn btn-secondary" href="${app}">Back to the application</a></div></section>`,
    };
  }
  const decision = createDecisions(join(ctx.dataDir, 'ui-state')).all()[run.id];
  if (stateOf(run, decision ? { [run.id]: decision } : {}) !== 'needs-you') {
    return { title: 'This message is closed', body: html`${pageHeader({ title: 'This message is closed', sub, back })}<p>Write a new one from the application page. <a href="${app}#claude">Back to the application</a></p><section class="card private">${m.subject ? html`<p><strong>${m.subject}</strong></p>` : ''}<p class="prep-summary">${m.message}</p></section>` };
  }
  const n = m.message.length; // as LinkedIn counts (an emoji is two)
  const over = where === 'note' && n > NOTE_LIMIT;
  return {
    title: 'Your message',
    body: html`${pageHeader({ title: `Your message to ${p.name || (WHO[p.who] ?? WHO.hm)}`, sub, back })}
<section class="card prep-card msg-card"><form method="post" action="${self}/save" class="stack-form">${c}
<p class="eyebrow">${WHERE_LABEL[where]}</p>
${m.angle ? html`<p class="prep-summary"><strong>Why this angle:</strong> ${m.angle}</p>` : ''}
${(where === 'email' || where === 'apply') && m.subject ? html`<label for="msg-subject">Subject</label>
<div class="msg-row"><input type="text" id="msg-subject" value="${m.subject}"><button type="button" class="btn btn-secondary copy" data-copy="msg-subject" hidden>Copy subject</button></div>` : ''}
<label for="msg-draft">Your message <span class="muted">(edit it here before you copy)</span></label>
<textarea id="msg-draft" class="msg-draft" rows="${Math.min(14, Math.max(5, Math.ceil(n / 70) + m.message.split('\n').length))}"${where === 'note' ? raw(' aria-describedby="msg-count"') : ''}>${m.message}</textarea>
${where === 'note' ? (over
    ? html`<p class="note msg-count msg-over" id="msg-count">${n} of ${NOTE_LIMIT} letters. LinkedIn will cut it. Shorten it or write another version.</p>`
    : html`<p class="note msg-count" id="msg-count">${n} of ${NOTE_LIMIT} letters</p>`) : ''}
${m.followUp ? html`<p class="prep-hint">Follow up: ${m.followUp}</p>` : ''}
<p class="note">Nothing here is sent or saved. You can also click in the box, select all and copy.</p>
<div class="row-actions row-actions-start"><button type="button" class="btn btn-primary copy" data-copy="msg-draft" hidden>Copy message</button>
<button type="submit" formaction="${self}/retry" class="btn btn-secondary">Write another version</button>
<button type="submit" class="btn btn-quiet">Done</button></div></form></section>`,
  };
}
