// The Interviews card of a job page: the dates typed for this job, to change or remove, and a form to add one.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { bookedOf } from '../data/interview-notes.mjs';
import { padTime } from '../data/interviews.mjs';
import { recordFor } from '../data/calendar-list.mjs';
import { calendarFor, interviewLine, removedInterviews } from './calendar-lines.mjs';

function form(action, row, csrf, inner, cls = 'action-form') {
  const back = `/career/applications/${row.num}`;
  return html`<form method="post" action="/career/do/${action}" class="${cls}">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${back}">${inner}</form>`;
}

const fields = (id, b, place = '') => html`<label for="${id}-date">Date</label><input id="${id}-date" type="date" name="date" value="${b?.date ?? ''}" required>
<label for="${id}-time">Time (optional)</label><input id="${id}-time" type="time" name="time" value="${padTime(b?.time)}">
<label for="${id}-round">Round (optional)</label><input id="${id}-round" type="text" name="round" maxlength="40" value="${b?.round ?? ''}" autocomplete="off">
<label for="${id}-where">Meeting link or place (optional)</label><input id="${id}-where" class="private" type="text" name="where" maxlength="300" value="${place}" autocomplete="off">`;

// rows: the whole tracker, to know when two rows use this number.
export function interviewCard(row, ctx, rows) {
  const { csrf, today } = ctx;
  const booked = bookedOf(row.notes);
  const cal = calendarFor(ctx);
  const dates = cal.interviewsOf(row.num);
  const { events } = cal.list();
  const placeOf = (b) => recordFor(events, { kind: 'interview', num: row.num, company: row.company, key: b.note })?.place ?? '';
  const add = form('interview-date', row, csrf, html`${fields('iv-new')}<button type="submit" class="btn btn-primary">Add the date</button>`);
  const open = !booked.length && String(row.status).toLowerCase() === 'interview';
  return html`<section class="card" id="interview-date"><h2>Interviews</h2>${removedInterviews(row, dates, ctx, rows)}
${booked.map((b, i) => html`<div class="list-row cal-item">${interviewLine(row, b, dates.entries, today)}
${form('interview-date', row, csrf, html`<input type="hidden" name="old" value="${b.note}">${fields(`iv-${i}`, b, placeOf(b))}<button type="submit" class="btn btn-secondary">Save changes</button>`)}
${form('interview-remove', row, csrf, html`<input type="hidden" name="old" value="${b.note}"><button type="submit" class="btn btn-quiet">Remove date</button>`)}</div>`)}
${open ? add : html`<details class="fold"><summary>${booked.length ? 'Add another interview date' : 'Add an interview date'}</summary>${add}</details>`}</section>`;
}
