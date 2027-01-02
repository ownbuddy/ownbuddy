// Job hunt > Cold pitch: pitch yourself for a role a company has not posted. Step 1 researches the company on the web (only its
// name goes out); step 2 writes the pitch from the CV on this computer, with an honest send, hold or skip. Nothing is sent.
import { signInBox } from './sign-in-box.mjs';
import { app, html, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { speakControls } from './speak.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader } from '../components.mjs';
import { parseResearch, parsePitch, PITCH_VERDICTS, strangeLinks } from '../run/run-kinds/pitch.mjs';
import { here } from '../phone/words.mjs';

export const PATH = '/career/pitch';
const STATUS_WORD = { queued: 'Waiting', running: 'Working', done: 'Done', failed: 'Failed', cancelled: 'Stopped', interrupted: 'Stopped' };
const VERDICT_TAG = { send: 'tag-success', hold: 'tag-warning', skip: 'tag-danger' };
const saved = (runs, id, file, parse, tag) => { try { const r = parse(`<<${tag}:json>> ${runs.readFile(id, file) ?? ''}`); return r.error ? null : r; } catch { return null; } };

function runState(ctx, id, kind, what) {
  const run = RUN_ID_RE.test(String(id)) ? ctx.runs?.get?.(id) : null;
  if (!run || run.kind !== kind) return { note: html`<p class="note">That ${what} is not known.</p>` };
  if (run.status === 'queued' || run.status === 'running') return { note: html`<p role="status"><span class="tag tag-info">${STATUS_WORD[run.status]}</span> Claude is working on the ${what}. It takes a few minutes. You can follow it under Tasks.</p>` };
  if (run.status !== 'done') return { note: signInBox(ctx, run, html`<p class="note">This ended without an answer. ${here(run.error || '')}</p>`) };
  return { run };
}

function researchView(ctx, id) {
  const s = runState(ctx, id, 'pitch-research', 'research');
  if (s.note) return s.note;
  const r = saved(ctx.runs, id, 'research.json', parseResearch, 'research');
  if (!r) return html`<p class="note">The research could not be read.</p>`;
  const c = csrfInput(ctx.csrf);
  return html`<section class="card" id="research"><h2>${sens(r.company || 'The company')}</h2>${r.about ? html`<p>${sens(r.about)}</p>` : ''}
${r.who ? html`<p><strong>Who could create the role:</strong> ${sens(r.who)}${r.whoSource ? html` (<a href="${r.whoSource}" target="_blank" rel="noopener noreferrer">source</a>)` : ''}</p>` : ''}
<h3>Roles they may need</h3><ul class="pitch-roles">${r.roles.map((role, i) => html`<li class="card">
<p><strong>${sens(role.title)}</strong>${role.level ? html` <span class="tag">${sens(role.level)}</span>` : ''}${role.conviction ? html` <span class="tag tag-info">${role.conviction.toFixed(1)} of 5</span>` : ''}</p>
<p>${sens(role.gap)}${role.source ? html` <a href="${role.source}" target="_blank" rel="noopener noreferrer">Where Claude saw this</a>` : html` <span class="muted">(no safe source link was given)</span>`}</p>
<form method="post" action="/career/do/run-start">${c}<input type="hidden" name="kind" value="pitch-write"><input type="hidden" name="research" value="${id}"><input type="hidden" name="role" value="${String(i)}"><input type="hidden" name="back" value="${PATH}?research=${id}">
<button type="submit" class="btn btn-secondary btn-sm">Write my pitch for this role</button></form></li>`)}</ul>
<p class="note">Claude found these on the web. Open each source before you rely on it. To write a pitch, Claude reads your CV and profile, and they are sent to Anthropic. Nothing goes to the company.</p></section>`;
}

function pitchView(ctx, id) {
  const s = runState(ctx, id, 'pitch-write', 'pitch');
  if (s.note) return s.note;
  const p = saved(ctx.runs, id, 'pitch.json', parsePitch, 'pitch');
  if (!p) return html`<p class="note">The pitch could not be read.</p>`;
  const run = ctx.runs.get(id);
  const rid = run?.params?.research;
  const research = RUN_ID_RE.test(String(rid)) ? saved(ctx.runs, rid, 'research.json', parseResearch, 'research') : null;
  const odd = strangeLinks(p, research);
  const warn = odd.length ? html`<p class="warning" role="alert"><strong>Check before you send:</strong> the drafts hold ${odd.length === 1 ? 'an address' : 'addresses'} that the company research did not name: ${odd.join(', ')}. Remove ${odd.length === 1 ? 'it' : 'them'} unless you put ${odd.length === 1 ? 'it' : 'them'} there on purpose.</p>` : '';
  const rows = (t) => Math.min(16, Math.max(4, t.split('\n').length + Math.ceil(t.length / 80)));
  return html`<section class="card" id="pitch"><h2>Your pitch <span class="tag ${VERDICT_TAG[p.verdict]}">${PITCH_VERDICTS[p.verdict]}</span></h2>
${p.why ? html`<p>${sens(p.why)}</p>` : ''}${warn}
${p.proof.length ? html`<h3>Your strongest proof</h3><ul>${p.proof.map((x) => html`<li>${sens(x)}</li>`)}</ul>` : ''}
${p.subject ? html`<label for="pitch-subject">Email subject</label><div class="msg-row"><input type="text" id="pitch-subject" value="${p.subject}"><button type="button" class="btn btn-secondary copy" data-copy="pitch-subject" hidden>Copy subject</button></div>` : ''}
${p.email ? html`<label for="pitch-email">Email</label><textarea id="pitch-email" class="msg-draft" rows="${String(rows(p.email))}">${p.email}</textarea><div class="row-actions row-actions-start"><button type="button" class="btn btn-primary copy" data-copy="pitch-email" hidden>Copy email</button></div>` : ''}
${p.message ? html`<label for="pitch-message">LinkedIn message</label><textarea id="pitch-message" class="msg-draft" rows="${String(rows(p.message))}">${p.message}</textarea><div class="row-actions row-actions-start"><button type="button" class="btn btn-secondary copy" data-copy="pitch-message" hidden>Copy message</button></div>` : ''}
${p.role ? html`<details class="fold"><summary>The role, written as a posting</summary><div class="pitch-role">${p.role.split(/\n+/).map((l) => html`<p>${sens(l)}</p>`)}</div></details>` : ''}
<p class="note">Nothing is sent. Edit the drafts, copy them and send them yourself. You can also click in a box, select all and copy.</p></section>`;
}

export async function render(ctx) {
  const q = ctx.query;
  const research = q?.get?.('research');
  const pitch = q?.get?.('pitch');
  const recent = (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'pitch-research' || r.kind === 'pitch-write').slice(0, 8);
  const body = html`<div class="pp"><section class="card"><h2>Which company?</h2>
<p>Pick a company you would love to work for, even with no open job that fits. Claude reads about it on the web and suggests roles it clearly needs. Then it writes a short pitch from your CV, and tells you honestly whether to send it.</p>
<form method="post" action="/career/do/run-start" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="pitch-research"><input type="hidden" name="back" value="${PATH}">
<label for="pitch-company">Company name or web address</label><input id="pitch-company" class="input-wide" name="company" maxlength="200" required placeholder="Say it or type it. For example: Quillbrook">
${speakControls('pitch-company', { submit: html`<button type="submit" class="btn btn-primary">Find roles they need</button>` })}</form>
<p class="note">Only the company and the roles you aim for go to the web search. Your CV is not part of the search. Later, to write the pitch, Claude reads your CV and it is sent to Anthropic. Nothing goes to the company. You see the cost estimate on the next page.</p></section>
${research ? researchView(ctx, research) : ''}${pitch ? pitchView(ctx, pitch) : ''}
${recent.length ? html`<section class="card"><h2>Earlier pitches</h2><ul>${recent.map((r) => html`<li><a href="${PATH}?${r.kind === 'pitch-research' ? 'research' : 'pitch'}=${r.id}">${(r.label || 'Cold pitch').replace(/^Cold pitch · /, '')}</a> <span class="badge badge-neutral">${r.kind === 'pitch-research' ? 'Research' : 'Pitch'}</span> <span class="badge badge-neutral">${STATUS_WORD[r.status] ?? r.status}</span></li>`)}</ul></section>` : ''}</div>`;
  return careerPage('/career', { title: app('Cold pitch'), header: pageHeader({ title: app('Cold pitch'), back: ['/career', 'Job hunt'], sub: 'Pitch yourself for a role a company has not posted yet.' }), body, path: PATH });
}
