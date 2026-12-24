// Shared follow-up forms (Follow-ups page and Today). Each one is a small POST form that goes to the
// confirmation page; nothing is written until the founder confirms. No JavaScript.
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { addDays, localToday } from '../dates.mjs';

export const CHANNELS = ['Email', 'LinkedIn', 'Phone', 'Other'];

// row: { num, company }. opts: { csrf, back, today }.
// "Mark followed up": one button, today, channel Other.
export function followedUpForm(row, { csrf, back } = {}) {
  return html`<form method="post" action="/career/do/followup-log" class="row-form">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${back}"><input type="hidden" name="channel" value="Other"><button type="submit" class="btn btn-secondary btn-sm" aria-label="Mark application ${row.num}, ${row.company}, as followed up">Mark followed up</button></form>`;
}

// "Snooze": a folded date field (default today plus 7 days) and a button.
export function snoozeForm(row, { csrf, back, today } = {}) {
  const day = addDays(today || localToday(), 7);
  return html`<details class="popover"><summary class="btn btn-quiet btn-sm">Snooze</summary><form method="post" action="/career/do/followup-snooze" class="row-form">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${back}"><label for="snooze-${row.num}" class="visually-hidden">Snooze application ${row.num} until</label><input type="date" id="snooze-${row.num}" name="date" value="${day}" required><button type="submit" class="btn btn-secondary btn-sm">Snooze until</button></form></details>`;
}

// "Log with details": date, channel, contact and note. Used on the Follow-ups page only.
export function logDetailsForm(row, { csrf, back, today } = {}) {
  const day = today || localToday();
  const id = `log-${row.num}`;
  return html`<details class="fold"><summary>Log with details</summary><form method="post" action="/career/do/followup-log" class="stack-form">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${back}">
<label for="${id}-date">Date</label><input type="date" id="${id}-date" name="date" value="${day}" max="${day}">
<label for="${id}-channel">Channel</label><select id="${id}-channel" name="channel">${CHANNELS.map((c) => html`<option value="${c}"${c === 'Other' ? raw(' selected') : ''}>${c}</option>`)}</select>
<label for="${id}-contact">Contact</label><input type="text" id="${id}-contact" name="contact" maxlength="120" autocomplete="off">
<label for="${id}-note">Note</label><input type="text" id="${id}-note" name="note" maxlength="500" autocomplete="off">
<button type="submit" class="btn btn-secondary btn-sm">Log follow-up</button></form></details>`;
}

// "Clear pin": shown only next to a follow-up with a pinned date. One button, confirmed on the next page (with a dry run).
export function clearPinForm(row, { csrf, back } = {}) {
  return html`<form method="post" action="/career/do/followup-clear" class="row-form">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${back}"><button type="submit" class="btn btn-quiet btn-sm" aria-label="Clear the pinned date of application ${row.num}, ${row.company}">Clear pin</button></form>`;
}
