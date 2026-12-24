// Extra parts for the Follow-ups page (the page imports these and puts them in its slots).
// Exports: removeLoggedForm(row, { csrf, back }), loggedFollowupsSection(ctx), seedSection(ctx), quietCompaniesSection(ctx).
// Nothing here writes: the Remove button goes to the confirmation page, and the blacklist row is only text to copy.
import { html } from '../html.mjs';
import { readTracker } from '../data/tracker.mjs';
import { csrfInput } from '../http.mjs';
import { copyBlock } from '../components.mjs';
import { readLoggedFollowups } from '../data/logged-followups.mjs';
import { readInsight } from '../data/insight-reads.mjs';
import { quietModel } from '../data/quiet-companies.mjs';

const BACK = '/career/follow-ups';

// row: { num, company, date }. One button: it asks for a confirmation before anything is removed.
export function removeLoggedForm(row, { csrf, back = BACK } = {}) {
  return html`<form method="post" action="/career/do/followup-remove" class="row-form">${csrfInput(csrf)}<input type="hidden" name="num" value="${row.num}"><input type="hidden" name="back" value="${back}"><button type="submit" class="btn btn-quiet btn-sm" aria-label="Remove the follow-up logged on ${row.date}${row.company ? ` for ${row.company}` : ''}">Remove</button></form>`;
}

// The follow-ups that were logged, newest first, each with a Remove button (a mistake correction).
export function loggedFollowupsSection(ctx, { limit = 20 } = {}) {
  const rows = readLoggedFollowups(ctx.dataDir).slice(0, limit);
  if (rows.length === 0) return html`<section class="section" id="logged-followups"><h2>Logged follow-ups</h2><p class="empty">No follow-up has been logged yet.</p></section>`;
  return html`<section class="section" id="logged-followups"><h2>Logged follow-ups</h2>
    <p class="note">Logged by mistake? Remove it here. You are asked to confirm first, and a copy of the file is kept.</p>
    <ul class="blist">${rows.map((r) => html`<li>${r.date}: ${r.company || 'unknown company'}${r.role ? `, ${r.role}` : ''}${r.channel ? ` (${r.channel})` : ''} ${removeLoggedForm(r, { csrf: ctx.csrf })}</li>`)}</ul></section>`;
}

// Set the first follow-up date of an Applied application that has none (the Seed button). Goes to the confirmation page.
export function seedSection(ctx) {
  const rows = (readTracker(ctx.dataDir) ?? []).filter((r) => String(r.status).trim().toLowerCase() === 'applied');
  if (rows.length === 0) return '';
  return html`<section class="section" id="seed-followup"><h2>Set a first follow-up date</h2>
    <p class="note">For an application you marked Applied that has no follow-up date yet. You see the date it would set before anything is written.</p>
    <form method="post" action="/career/do/followup-seed" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${BACK}"><label for="seed-n">Application</label><select id="seed-n" name="n">${rows.map((r) => html`<option value="${r.num}">${r.num}, ${r.company}, ${r.role}</option>`)}</select> <button type="submit" class="btn btn-secondary btn-sm">Seed follow-up</button></form></section>`;
}

// Companies where an interview happened and nothing has been heard since. Elapsed time only, never a claim about the company.
export async function quietCompaniesSection(ctx) {
  const payload = await readInsight(ctx, 'rejectionLatency');
  const m = quietModel(payload);
  if (!m.available) return html`<section class="section quiet-list" id="quiet-companies"><h2>Gone quiet</h2><p class="empty">${payload.reason || 'This check is not available right now.'}</p></section>`;
  return html`<section class="section quiet-list" id="quiet-companies"><h2>Gone quiet</h2>
    <p class="note">Companies that have not written since your last interview${m.courtesyDays ? `, after more than ${m.courtesyDays} days` : ''}. This only counts days.</p>
    ${m.companies.length === 0 ? html`<p class="empty">${m.checked ? `No company has gone quiet. ${m.checked} checked.` : 'No company has gone quiet.'}</p>` : html`<ul class="blist">${m.companies.map((c, i) => html`<li>${c.company}${c.role ? `, ${c.role}` : ''}: no reply for ${c.days} days${c.lastDate ? ` (last interview ${c.lastDate})` : ''}.${c.blacklistRow ? copyBlock(`blacklist-row-${i}`, 'Blacklist row (copy it yourself if you want it)', c.blacklistRow) : ''}</li>`)}</ul>`}
    ${m.disclaimer ? html`<p class="disclaimer">${m.disclaimer}</p>` : ''}
    ${m.warnings.map((w) => html`<p class="note">${w}</p>`)}</section>`;
}
