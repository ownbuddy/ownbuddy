// GET /people/ask/<run id>: what Claude made of the Friends & family Ask box. Working (refreshes by itself), a question
// back, gift ideas to tick, or the change to check with Save, Change and Cancel. "Change" (?change=1) shows the same change
// as a form. Nothing is written until Save (people-wiring.mjs).
import { youAsked } from './you-asked.mjs';
import { failedBox } from './codex-failed.mjs';
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { KEEPS, HOWS, RELATIONS, keepLabel } from '../data/people-book.mjs';
import { askBack } from './ask-back.mjs';
import { aiOfRun, writtenBy } from '../ai-words.mjs';

const BACK = ['/people', 'Friends & family'];
export const readResult = (runs, id) => { try { return JSON.parse(runs.readFile(id, 'result.json') || 'null'); } catch { return null; } };

// What Claude proposed to save, row by row.
const factsOf = (ctx, ch, existing) => [
  ['Person', existing ? `${existing}, already in your list` : `${ch.name} (new)${ch.relation ? `, ${ch.relation}` : ''}`],
  ...(ch.relation && existing ? [['Relation', ch.relation]] : []),
  ...(ch.birthday ? [['Birthday', `${ch.birthday} (new)`], ['Reminder', 'Every year, 3 days before']] : []),
  ...(ch.keep ? [['Keep in touch', keepLabel(ch.keep)]] : []),
  ...(ch.gift ? [['Gift idea', `${ch.gift} (new)`]] : []),
  ...(ch.note ? [['Note', `${ch.note} (added to notes)`]] : []),
  ...(ch.log ? [['Contact', `${ch.log.how[0].toUpperCase()}${ch.log.how.slice(1)} on ${ch.log.date || ctx.today}${ch.log.text ? `: ${ch.log.text}` : ''}`]] : []),
];

// Claude's side of a question that was saved or cancelled: the words stay, the buttons are gone.
function answered(ctx, r, nameOf, ai) {
  if (!r) return '';
  if (r.ask) return html`<section class="card private"><p>${ai.Name} asked: ${r.ask}</p></section>`;
  if (r.ideas) return html`<section class="card private">${r.intro ? html`<p>${r.intro}</p>` : ''}<ul>${r.ideas.map((x) => html`<li>${x}</li>`)}</ul></section>`;
  if (!r.change) return '';
  const rows = factsOf(ctx, r.change, r.change.person ? nameOf(r.change.person) : '');
  return html`<section class="card private"><dl class="doc-facts">${rows.map(([a, b]) => html`<dt>${a}</dt><dd>${b}</dd>`)}</dl></section>`;
}

export function renderAsk(ctx, { decided, people }) {
  const id = ctx.params.runId;
  const run = ctx.runs.get(id);
  if (!run || run.kind !== 'people-ask') return { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: BACK })}<p class="empty">This answer is not known.</p>` };
  const words = String(run.params?.text ?? '').split('\n')[0];
  const c = csrfInput(ctx.csrf);
  const ai = aiOfRun(run);
  const back = people.some((p) => p.id === run.params?.person) ? [`/people/${run.params.person}`, 'Back'] : BACK;
  if (run.status === 'queued' || run.status === 'running') {
    return { title: `${ai.Name} is working on it`, body: html`${raw('<meta http-equiv="refresh" content="2">')}${pageHeader({ title: `${ai.Name} is working on it`, back })}
<section class="card" role="status"><p>“${words}”</p><p class="note">This page updates by itself. You can leave it: the result waits under Tasks.</p>
<form method="post" action="/tasks/cancel/${id}">${c}<button type="submit" class="btn btn-quiet">Stop</button></form></section>` };
  }
  if (run.status !== 'done') {
    return { title: `${ai.Name} could not do it`, body: html`${pageHeader({ title: `${ai.Name} could not do it`, back })}${youAsked(words)}${failedBox(ctx, run, notice(run.error || 'This did not finish.', 'danger'), { retry: true })}<p><a class="btn btn-secondary" href="/people#ask">Ask again</a></p>` };
  }
  const r = readResult(ctx.runs, id);
  if (!r || decided) return { title: 'Done', body: html`${pageHeader({ title: 'Nothing waiting', back })}${youAsked(words)}<p class="empty">This answer was saved or cancelled already.</p>${answered(ctx, r, (pid) => people.find((p) => p.id === pid)?.name ?? '', ai)}` };
  const cancel = html`<form method="post" action="/people/skip/${id}">${c}<button type="submit" class="btn btn-quiet">Cancel</button></form>`;
  if (r.ask) return { title: `${ai.Name} asks`, body: html`${pageHeader({ title: `${ai.Name} asks`, back })}${askBack(ctx, { ...r, ai, plain: true, action: `/people/answer/${id}`, said: words, cancel: [`/people/skip/${id}`, 'Cancel'] })}` };
  const nameOf = (pid) => people.find((p) => p.id === pid)?.name ?? '';
  if (r.ideas) {
    const who = nameOf(r.person) || 'them';
    return { title: words, body: html`${pageHeader({ title: words, back })}${writtenBy(ai)}<section class="card">${r.intro ? html`<p>${r.intro}</p>` : ''}
${r.person ? html`<p class="note">Tick the ones to keep on <span class="private">${who}’s</span> gift list.</p>` : html`<p class="note">${ai.Name} did not know whose list to put them on. Add them from the person’s page.</p>`}
<form method="post" action="/people/ideas/${id}" class="stack-form">${c}<fieldset class="check-list"><legend class="sr-only">Gift ideas</legend>${r.ideas.map((x, i) => html`<label class="check"><input type="checkbox" name="idea" value="${i}"> ${x}</label>`)}</fieldset>
<div class="row-actions">${r.person ? html`<button type="submit" class="btn btn-primary">Save ticked ideas</button>` : ''}<a class="btn btn-quiet" href="${r.person ? `/people/${r.person}` : '/people'}">Back</a></div></form>${cancel}</section>` };
  }
  const ch = r.change;
  const existing = ch.person ? nameOf(ch.person) : '';
  const title = existing ? `Update ${existing}` : `Add ${ch.name}`;
  if (ctx.query?.get('change') === '1') return changeForm(ctx, id, ch, existing, title, ai);
  const rows = factsOf(ctx, ch, existing);
  return {
    title,
    body: html`${pageHeader({ title, sub: 'Check it, then save. Change anything first if it is not right.', back })}${writtenBy(ai)}${youAsked(words)}<section class="card">
<dl class="doc-facts">${rows.map(([a, b]) => html`<dt>${a}</dt><dd>${b}</dd>`)}</dl>
<div class="row-actions"><form method="post" action="/people/save/${id}">${c}<button type="submit" class="btn btn-primary">Save</button></form>
<a class="btn btn-secondary" href="/people/ask/${id}?change=1">Change</a>${cancel}</div></section>`,
  };
}

function changeForm(ctx, id, ch, existing, title, ai) {
  const opt = (list, cur) => list.map(([v, l]) => html`<option value="${v}"${v === cur ? html` selected` : ''}>${l}</option>`);
  return {
    title: 'Change before saving',
    body: html`${pageHeader({ title: 'Change before saving', sub: title, back: [`/people/ask/${id}`, 'Back'] })}${writtenBy(ai)}
<form method="post" action="/people/save/${id}" class="card doc-form">${csrfInput(ctx.csrf)}<input type="hidden" name="changed" value="1">
${existing ? html`<p class="wide"><strong>${existing}</strong></p>` : html`<label class="wide">Name <input name="name" value="${ch.name}" maxlength="80" required></label>`}
<label>Relation <select name="relation"><option value="">Leave as it is</option>${opt(RELATIONS.map((r) => [r, r]), ch.relation)}</select></label>
<label>Birthday <input name="birthday" value="${ch.birthday}" maxlength="40" placeholder="12 January"></label>
<label>Remind me <select name="remind">${opt([['3', '3 days before'], ['7', '1 week before'], ['0', 'On the day'], ['none', 'No reminder']], '3')}</select></label>
<label>Keep in touch <select name="keep"><option value="">Leave as it is</option>${opt(KEEPS.map(([a, b]) => [a, b]), ch.keep)}</select></label>
<label class="wide">Gift idea <input name="gift" value="${ch.gift}" maxlength="120"></label>
<label class="wide">Note <input name="note" value="${ch.note}" maxlength="500"></label>
${ch.log ? html`<label>Contact <select name="how">${opt(HOWS.map((h) => [h, h]), ch.log.how)}</select></label><label>On <input name="date" type="date" value="${ch.log.date || ctx.today}" max="${ctx.today}"></label><label class="wide">About <input name="logtext" value="${ch.log.text}" maxlength="300"></label>` : ''}
<div class="row-actions wide"><button type="submit" class="btn btn-primary">Save</button><a class="btn btn-quiet" href="/people/ask/${id}">Back</a></div></form>`,
  };
}
