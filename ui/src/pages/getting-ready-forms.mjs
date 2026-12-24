// The small forms of the Getting ready page, one per group. Each posts to profile-set (the existing action and confirm page).
// Only what is typed is sent. A value that is still the sample text counts as empty, so it is not shown.
// Inputs are plain text, email or phone boxes (the mask style blurs them); no password, birth date, health or disability is ever asked.
import { payRange, payCurrency } from '../data/pay-range.mjs';
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';

const MODES = [['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On site']];

export function applyValues(apply, example, paper = null) {
  const skip = new Set(Array.isArray(example) ? example : []);
  const a = apply && typeof apply === 'object' ? apply : {};
  const get = (g, f) => (skip.has(`${g}.${f}`) ? undefined : a[g]?.[f]);
  const text = (g, f) => (typeof get(g, f) === 'string' ? get(g, f) : '');
  const list = (g, f) => (Array.isArray(get(g, f)) ? get(g, f) : []);
  const range = payRange(text('pay', 'target_range'));
  // A yes or no is shown only when the user's own work rights were saved: the sample profile says "no sponsorship", which is not their answer.
  const ownRights = !skip.has('rights.authorized_in') && !skip.has('rights.visa_status') && Array.isArray(a.rights?.authorized_in) && a.rights.authorized_in.length > 0;
  const yn = (g, f) => (g === 'rights' && !ownRights ? '' : typeof get(g, f) === 'boolean' ? (get(g, f) ? 'yes' : 'no') : '');
  return {
    name: text('contact', 'full_name'), email: text('contact', 'email'), phone: text('contact', 'phone'), city: text('contact', 'city'),
    country: text('contact', 'country'), linkedin: text('contact', 'linkedin'), github: text('contact', 'github'), portfolio: text('contact', 'portfolio_url'),
    authorizedIn: list('rights', 'authorized_in').join('\n'), visaStatus: text('rights', 'visa_status'), needsSponsorship: yn('rights', 'needs_sponsorship'),
    noticePeriod: text('availability', 'notice_period'), earliestStart: text('availability', 'earliest_start'),
    compMin: range ? String(range[0]) : '', compMax: range ? String(range[1]) : '', currency: text('pay', 'currency') || payCurrency(text('pay', 'target_range')), compCurrent: text('pay', 'current'),
    workModes: list('where', 'work_modes'), cities: list('where', 'cities').join('\n'), relocate: yn('where', 'willing_to_relocate'),
    languages: (skip.has('languages') || !Array.isArray(a.languages) ? [] : a.languages).join('\n'),
    roles: list('targets', 'roles').join('\n'), seniority: text('targets', 'seniority'), avoidIndustries: list('targets', 'avoid_industries').join('\n'),
    heardAbout: text('answers', 'heard_about_us'), drivingLicence: text('answers', 'driving_licence'), travel: text('answers', 'travel'),
    paperSetting: paper?.setting === 'a4' || paper?.setting === 'letter' ? paper.setting : 'auto', paperHash: paper?.hash ?? '',
    eeoDefault: text('answers', 'eeo_default'), coverTone: text('cover', 'tone'),
  };
}

const opt = (optional) => (optional ? html` <span class="gr-optional">(optional)</span>` : '');
const note = (hint) => (hint ? html`<p class="note">${hint}</p>` : '');
const text = (v, name, label, { optional = false, hint = '', type = 'text', placeholder = '', max = 200, required = false } = {}) =>
  html`<label for="gr-${name}">${label}${opt(optional)}</label><input type="${type}" id="gr-${name}" name="${name}" value="${v[name]}" maxlength="${max}" placeholder="${placeholder}" autocomplete="off"${required ? raw(' required') : ''}>${note(hint)}`;
const area = (v, name, label, { optional = false, hint = '', rows = 3 } = {}) =>
  html`<label for="gr-${name}">${label}${opt(optional)}</label><textarea id="gr-${name}" name="${name}" rows="${rows}" spellcheck="false">${v[name]}</textarea>${note(hint)}`;
const yesNo = (v, name, label, hint = '') =>
  html`<label for="gr-${name}">${label}</label><select id="gr-${name}" name="${name}"><option value=""${v[name] === '' ? ' selected' : ''}>Choose</option><option value="yes"${v[name] === 'yes' ? ' selected' : ''}>Yes</option><option value="no"${v[name] === 'no' ? ' selected' : ''}>No</option></select>${note(hint)}`;

const paperOption = (v, value, label) => html`<option value="${value}"${v.paperSetting === value ? ' selected' : ''}>${label}</option>`;
const FIELDS = {
  paper: (v) => html`<input type="hidden" name="expectHash" value="${v.paperHash}"><label for="gr-pageFormat">Paper size</label><select id="gr-pageFormat" name="pageFormat">${paperOption(v, 'auto', 'By the country of the job')}${paperOption(v, 'a4', 'A4')}${paperOption(v, 'letter', 'Letter')}</select>`,
  contact: (v) => html`${text(v, 'name', 'Full name')}${text(v, 'email', 'Email', { type: 'email' })}${text(v, 'phone', 'Phone with country code', { type: 'tel', placeholder: '+49 151 1234567', hint: 'It is saved as a plus sign and digits only.' })}
${text(v, 'city', 'City')}${text(v, 'country', 'Country')}${text(v, 'linkedin', 'LinkedIn link', { placeholder: 'linkedin.com/in/your-name', hint: 'The full link of your profile.' })}
${text(v, 'github', 'GitHub link', { optional: true })}${text(v, 'portfolio', 'Website or portfolio link', { optional: true })}`,
  rights: (v) => html`${area(v, 'authorizedIn', 'Countries where you may work', { hint: 'One country on each line.' })}${yesNo(v, 'needsSponsorship', 'Do you need a company to sponsor your visa?')}${text(v, 'visaStatus', 'Visa or permit', { hint: 'For example: EU citizen, Blue Card, or none needed.', required: !v.visaStatus })}`,
  availability: (v) => html`${text(v, 'noticePeriod', 'Notice period', { placeholder: '3 months to the end of a month' })}${text(v, 'earliestStart', 'Earliest start date', { placeholder: '2027-02-01', hint: 'Year, month and day, like 2027-02-01.' })}`,
  pay: (v) => html`${text(v, 'compMin', 'Lowest yearly pay you expect', { placeholder: '85000', hint: 'Whole number, no signs.' })}${text(v, 'compMax', 'Highest yearly pay you expect', { placeholder: '100000' })}${text(v, 'currency', 'Currency', { placeholder: 'EUR', max: 8 })}
${text(v, 'compCurrent', 'Your current pay', { optional: true, hint: 'Never required. Only used when a form asks for it.' })}`,
  where: (v) => html`<fieldset class="gr-modes"><legend>How can you work?</legend>${MODES.map(([k, l]) => html`<label class="gr-check"><input type="checkbox" name="workModes" value="${k}"${v.workModes.includes(k) ? ' checked' : ''}> ${l}</label>`)}</fieldset>
${area(v, 'cities', 'Cities you would work in', { optional: true, hint: 'One city on each line.' })}${yesNo(v, 'relocate', 'Would you move for a job?')}`,
  languages: (v) => area(v, 'languages', 'Languages with levels', { hint: 'One on each line, like English C2 or German B1.' }),
  targets: (v) => html`${area(v, 'roles', 'Roles you want', { hint: 'One role on each line.' })}${text(v, 'seniority', 'Seniority', { placeholder: 'senior' })}${area(v, 'avoidIndustries', 'Industries to avoid', { optional: true, hint: 'One on each line.' })}`,
  answers: (v) => html`${text(v, 'heardAbout', 'How did you hear about us (your usual answer)', { optional: true })}${text(v, 'drivingLicence', 'Driving licence', { optional: true, placeholder: 'Yes, class B' })}${text(v, 'travel', 'Willingness to travel', { optional: true, placeholder: 'Up to 10 percent' })}
<label class="gr-check"><input type="checkbox" name="eeoDefault" value="Prefer not to say"${v.eeoDefault ? ' checked' : ''}> Answer equal opportunity questions with "Prefer not to say" <span class="gr-optional">(optional)</span></label>
<p class="note">Ownbuddy never asks for passwords, your birth date, health or disability.</p>`,
  tone: (v) => text(v, 'coverTone', 'How should your cover letters sound?', { optional: true, placeholder: 'Warm, short and direct', max: 300 }),
};

export const hasForm = (id) => Object.hasOwn(FIELDS, id);

export function groupForm(id, v, csrf) {
  return html`<form method="post" action="/career/do/${id === 'paper' ? 'design-set' : 'profile-set'}" class="stack-form gr-form">${csrfInput(csrf)}<input type="hidden" name="back" value="/getting-ready">${FIELDS[id](v)}<button type="submit" class="btn btn-primary">Review the change</button></form>`;
}
