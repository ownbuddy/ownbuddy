// The Check-ins section of the job page, in the Messages part: what is planned and logged, and the forms of the
// Check-ins page for this one job. Nothing here writes.
import { asCell, html, section, details } from '../../html.mjs';
import { csrfInput } from '../../http.mjs';
import { friendlyDate } from '../../dates.mjs';
import { attempt } from '../../files.mjs';
import { pinFor, isActiveStatus } from '../../data/follow-ups.mjs';
import { readLoggedFollowups } from '../../data/logged-followups.mjs';
import { followedUpForm, snoozeForm, logDetailsForm, clearPinForm } from '../career-followup-forms.mjs';
import { checkInWords } from './check-in-words.mjs';
import { removeLoggedForm } from '../career-follow-ups-extra.mjs';
import { jobCheckIn } from '../career-follow-ups.mjs';

export function jobForm(action, row, csrf, inner, cls = 'action-form inline-form') {
  return html`<form method="post" action="/career/do/${action}" class="${cls}">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="/career/applications/${row.num}">${inner}</form>`;
}

// ---- Messages: check-ins (the forms of the Check-ins page, for this one job) ----
export async function checkIns({ row, ctx, fuRead, shared, plan }) {
  const fu = fuRead.value;
  const form = { csrf: ctx.csrf, back: `/career/applications/${row.num}`, today: ctx.today };
  const calendar = await jobCheckIn(ctx, row, plan.date, shared);
  const state = section('Check-ins', () => {
    if (fuRead.error) throw fuRead.error; // section() shows the shared too-big note
    const log = (fu?.log ?? []).filter((l) => l.appNum === row.num);
    const pinned = pinFor(fu, row.num);
    const on = (d) => friendlyDate(d, ctx.today);
    const line = {
      none: () => 'No check-in is planned for this status.',
      unknown: () => 'The check-in date is not available right now.',
      off: () => 'Check-ins are turned off in your profile.',
      shared: () => 'Another job uses this number, so its check-in date cannot be shown.',
      date: () => `Next check-in: ${on(plan.date)}${plan.picked ? ', the date you picked' : ''}.${plan.last ? ` Last contact: ${on(plan.last)}.` : ''}`,
      quiet: () => `Gone quiet: ${plan.count} ${plan.count === 1 ? 'check-in is' : 'check-ins are'} logged, so none is planned.`,
      cleared: () => 'No check-in is due: it was cleared and nothing has been logged since.',
      nodate: () => 'No check-in date: the job has no valid date.',
    }[plan.state]();
    let pin = '';
    if (pinned) {
      const why = !isActiveStatus(row.status) ? 'the status is not active'
        : row.status.toLowerCase() === 'offer' ? 'no check-in is planned for this status'
          : plan.state === 'unknown' ? ''
            : plan.state === 'off' ? 'check-ins are turned off'
              : plan.state === 'cleared' ? 'it was cleared and nothing has been logged since'
                : !pinned.inForce ? 'a check-in was logged after you set it' : '';
      pin = why ? `The date you picked, ${on(pinned.pin.date)}, is not used: ${why}.` : '';
    }
    return html`<p>${line}</p>${calendar.line}${calendar.notices}${pin ? html`<p>${pin}</p>` : ''}${log.length
      ? html`<ul class="blist">${log.map((l) => html`<li>${[on(l.date), l.channel].filter(Boolean).join(', ')}${l.contact ? html`, ${asCell('Contact', l.contact)}` : ''}${l.notes ? html`: ${asCell('Notes', l.notes)}` : ''}</li>`)}</ul>` : ''}`;
  });
  let forms = '';
  if (shared) forms = html`<p class="note">Another row also uses this number, so check-ins are not changed from here. Fix the numbering first.</p>`;
  else if (isActiveStatus(row.status)) {
    const applied = row.status.trim().toLowerCase() === 'applied';
    const pinned = pinFor(fu, row.num);
    const checked = checkInWords(followedUpForm(row, form));
    const seed = applied && ['cleared', 'quiet', 'nodate'].includes(plan.state) /* no "first" once a date shows or may be there */ ? jobForm('followup-seed', row, ctx.csrf, html`<button type="submit" class="btn btn-quiet btn-sm">Set a first check-in date</button>`, 'row-form') : '';
    forms = html`<div class="rf-row">${checked}${checkInWords(snoozeForm(row, form))}${pinned ? checkInWords(clearPinForm(row, form)) : ''}${seed}</div>${checkInWords(logDetailsForm(row, form))}`;
  }
  const logged = attempt(() => readLoggedFollowups(ctx.dataDir).filter((r) => r.appNum === row.num)).value ?? [];
  const remove = logged.length && !shared
    ? details('Logged by mistake? Remove one', html`<ul class="blist">${logged.map((r) => html`<li>${friendlyDate(r.date, ctx.today)}${r.channel ? ` (${r.channel})` : ''} ${removeLoggedForm(r, { csrf: ctx.csrf, back: form.back })}</li>`)}</ul>`) : '';
  return html`${state}${forms}${remove}<p><a class="rf-link" href="/career/follow-ups">All check-ins</a></p>`;
}
