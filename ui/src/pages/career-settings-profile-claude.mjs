// Settings > Update my profile with Claude: an interview in short rounds. The person writes what changed (or answers Claude's
// questions) and starts a read only run (profile-update, through the confirmation page). The result lists the proposed changes
// as ticked boxes that post straight to the confirmed action profile-set (unticked ones are left as they are), and Claude's
// questions, with a box to answer them and ask again. Nothing changes before the person confirms on the next page.
import { signInBox } from './sign-in-box.mjs';
import { html, raw, empty, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { FIELDS, MAX_NOTE } from '../run/run-kinds/profile-update.mjs';
import { speakControls, askButton } from './speak.mjs';
import { here, sayHere } from '../phone/words.mjs';

const BACK = '/career/settings';
const WORD = { queued: 'Waiting', running: 'Working', done: 'Done', failed: 'Failed', cancelled: 'Stopped', interrupted: 'Stopped' };

// The suggestions of a finished run, or null.
export function readProfileResult(runs, id) {
  try {
    const v = JSON.parse(runs?.readFile?.(id, 'profile.json') ?? 'null');
    if (!v || typeof v !== 'object') return null;
    const changes = (Array.isArray(v.changes) ? v.changes : []).filter((c) => c && Object.hasOwn(FIELDS, c.field) && typeof c.value === 'string' && c.value && !/^(?:true|false)$/i.test(c.value));
    const questions = (Array.isArray(v.questions) ? v.questions : []).filter((q) => q && typeof q.q === 'string' && q.q);
    const str = (s) => (typeof s === 'string' ? s : '');
    return changes.length || questions.length ? { summary: str(v.summary), changes: changes.map((c) => ({ field: c.field, value: c.value, why: str(c.why) })), questions: questions.map((q) => ({ q: q.q, why: str(q.why) })) } : null;
  } catch { return null; }
}

const startForm = (c, label, note = '', button = 'Ask Claude', hint = 'Say it or type it. For example: I now look for remote roles only. My notice period is three months.') => html`<form method="post" action="/career/do/run-start" class="stack-form cc-form">${c}<input type="hidden" name="kind" value="profile-update"><input type="hidden" name="back" value="${BACK}">
<label for="profile-note">${label} <span class="muted">(optional)</span></label>
<textarea id="profile-note" name="note" rows="${note ? 12 : 4}" maxlength="${MAX_NOTE}" placeholder="${hint}">${note}</textarea>
${speakControls('profile-note', { submit: askButton(button) })}</form>`;

// One row per change; lowest and highest pay become one row, so they are kept or left out together.
function rows(changes) {
  const lo = changes.find((c) => c.field === 'compMin');
  const hi = changes.find((c) => c.field === 'compMax');
  const out = changes.filter((c) => !FIELDS[c.field].pay).map((c) => ({ ...c, name: c.field, label: FIELDS[c.field].label, show: c.value.split('\n').join(', ') }));
  if (lo && hi) out.push({ field: 'compMin', name: 'compPair', value: `${lo.value} ${hi.value}`, label: 'Pay range', show: `${lo.value} to ${hi.value}`, why: lo.why || hi.why });
  return out;
}
const roundLabel = (id) => { const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(id); return m ? `Round of ${m[1]}-${m[2]}-${m[3]}, ${m[4]}:${m[5]}` : 'A round'; };

function result(ctx, runId, c) {
  const run = ctx.runs?.get?.(runId);
  if (!run || run.kind !== 'profile-update') return empty('That run is not known.');
  if (run.status === 'queued' || run.status === 'running') return html`<p role="status"><span class="tag tag-info">${WORD[run.status]}</span> Claude is reading your profile and CV. It takes a minute or two. You can follow it under Tasks.</p>`;
  if (run.status !== 'done') return signInBox(ctx, run, html`<p class="note">This ended without suggestions. ${here(run.error || '')} Nothing was changed.</p>`);
  const r = readProfileResult(ctx.runs, runId);
  if (!r) return empty('The suggestions of this run could not be read.');
  return html`${r.summary ? html`<p class="prep-summary">${sens(r.summary)}</p>` : ''}
${r.changes.length ? html`<h3>Changes Claude suggests</h3>
<form method="post" action="/career/do/profile-set" class="stack-form">${c}<input type="hidden" name="back" value="${BACK}">
<ul class="idea-list">${rows(r.changes).map((x) => html`<li class="idea-card card"><label><input type="checkbox" name="${x.name}" value="${x.value}"${FIELDS[x.field].off ? '' : raw(' checked')}> <strong>${x.label}:</strong> ${sens(x.show)}</label>${x.why ? html`<p class="note">${sens(x.why)}</p>` : ''}${FIELDS[x.field].off ? html`<p class="note">Not ticked: Claude follows this every time it writes, so tick it only if it is in your own words.</p>` : ''}</li>`)}</ul>
<p class="note">Untick what you do not want. You see every change again before anything is saved.</p>
<div class="row-actions row-actions-start"><button type="submit" class="btn btn-primary">Save the ticked changes</button></div></form>` : html`<p class="note">No change to suggest this time.</p>`}
${r.questions.length ? html`<h3>Claude would like to know</h3><ol>${r.questions.map((q) => html`<li>${sens(q.q)}${q.why ? html`<br><span class="note">${sens(q.why)}</span>` : ''}</li>`)}</ol>
${startForm(c, 'Your answers', r.questions.map((q, i) => `${i + 1}. ${q.q}\nAnswer: `).join('\n').slice(0, MAX_NOTE), 'Answer and ask again', 'Write your answer after each Answer:')}` : ''}`;
}

// The section on Settings. ctx.query may hold profileRun=<run id>.
export function profileClaudeSection(ctx) {
  const c = csrfInput(ctx.csrf);
  const runId = ctx.query?.get?.('profileRun');
  const recent = (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'profile-update').slice(0, 5);
  return html`<section class="card" id="profile-claude" aria-labelledby="profile-claude-title"><h2 id="profile-claude-title">Update my profile with Claude</h2>
<p>Tell Claude what changed, or let it look for what is missing. Claude's program runs on ${sayHere('this computer')} and reads your profile and CV; what it reads is sent to Anthropic to answer. It suggests changes and asks what it cannot find out. Nothing goes to an employer. It never changes your name, contact details, links or visa answers, and nothing is saved until you confirm.</p>
${runId && RUN_ID_RE.test(runId) ? result(ctx, runId, c) : startForm(c, 'What changed?')}
${recent.length ? html`<h3>Earlier rounds</h3><ul>${recent.map((r) => html`<li><a href="${BACK}?profileRun=${r.id}#profile-claude"${r.id === runId ? raw(' aria-current="page"') : ''}>${roundLabel(r.id)}</a> <span class="badge badge-neutral">${WORD[r.status] ?? r.status}</span></li>`)}</ul>` : ''}</section>`;
}
