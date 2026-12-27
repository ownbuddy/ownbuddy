// "What you sent" on an application page: the CV, cover letter and posting kept when the job was marked Applied.
// The posting is shown as escaped plain text; the PDFs open from /career/applications/<n>/pdf/sent-cv and sent-cover.
import { html, section, details } from '../html.mjs';
import { readSent } from '../data/sent-record.mjs';

const MAX_SHOWN = 20000;

export function sentFold(dataDir, num, inApp = false) {
  const s = readSent(dataDir, num);
  if (!s) return '';
  const base = `/career/applications/${num}/pdf`;
  const link = (kind, label) => html`<a href="${base}/${kind}" target="_blank" rel="noopener">${label}<span class="sr-only"> (opens in a new ${inApp ? 'window' : 'tab'})</span></a>`;
  const files = [s.cv ? link('sent-cv', 'CV you sent') : '', s.cover ? link('sent-cover', 'Cover letter you sent') : ''].filter(Boolean);
  const title = 'What you sent';
  return details(title, section(title, () => html`<p>${s.date ? `Kept when you marked it Applied on ${s.date}.` : 'Kept when you marked it Applied.'} These copies do not change when you edit the CV later.</p>
${files.length ? html`<p>${files.map((f, i) => html`${i ? ' · ' : ''}${f}`)}</p>` : ''}
${s.posting ? html`<h3>The posting you applied to</h3><pre class="sent-posting">${s.posting.slice(0, MAX_SHOWN)}</pre>` : html`<p class="note">No saved posting was found for this job.</p>`}`));
}
