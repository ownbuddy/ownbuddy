// "Your rules" on the Settings page: the house rules file (modes/_custom.md) in one text box.
// The box shows the file exactly. Save goes to the confirmation page, which lists the added and removed lines.
// The hash of the shown text goes back with the save, so a save from an old page is refused. In mask mode the box is hidden.
import { html, empty, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';

const HINTS = 'Examples (not saved unless you type them):\n- Keep every cover letter under 250 words.\n- Never mention my current employer by name in a cover letter.\n- Write my CV in British English.';

export function rulesSection(ctx, r, back = '/career/settings') {
  if (!r.ok) return empty(r.message);
  const d = r.data;
  const text = typeof d.text === 'string' ? d.text : '';
  const hash = typeof d.hash === 'string' ? d.hash : '';
  // A browser drops one line break right after <textarea>, so one is added to keep a file that starts with an empty line exact.
  return html`<p>Claude follows these every time it scores a job, writes a CV or cover letter, or answers a form. Change them at any time.</p>
${d.exists ? '' : html`<p class="note">There is no rules file yet. Type your first rule below.</p>`}
<form method="post" action="/career/do/rules-set" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${back}"><input type="hidden" name="hash" value="${hash}">
${sens(html`<label for="rules-text">Your rules (one per line is easiest to read)</label><textarea id="rules-text" name="text" rows="12" spellcheck="false" placeholder="${HINTS}">
${text}</textarea>`, { block: true })}
<p class="note">You see what is added and removed before anything is saved. A copy of the old rules is kept.</p>
<button type="submit" class="btn btn-secondary">Review the change</button></form>`;
}
