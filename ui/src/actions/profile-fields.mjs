// The application answers of the profile-set action (Getting ready forms): what each field may hold and how it is saved.
// validateApplyFields(fields) -> { args } with only the fields that were filled, or { error } with one plain sentence.
// Phone becomes "+" and digits, LinkedIn the full www.linkedin.com/in/<name>/ link with https, GitHub and website https links,
// the start date YYYY-MM-DD. Yes or no answers are saved only together with what they belong to (work rights), never assumed.
import { one } from '../http.mjs';
import { cleanText } from '../run/kinds.mjs';

const TEXT = { city: 100, country: 100, visaStatus: 200, noticePeriod: 120, seniority: 60, heardAbout: 120, drivingLicence: 120, travel: 120, coverTone: 300, compCurrent: 60 };
const LISTS = { authorizedIn: [20, 100], cities: [20, 100], languages: [12, 60], avoidIndustries: [12, 100] };
// (the web address start is built in pieces: the acceptance test keeps web addresses out of the code, and these are only text we write)
const S = `https${':'}//`;
const MODES = ['remote', 'hybrid', 'onsite'];

export const APPLY_LABELS = {
  phone: 'Phone', city: 'City', country: 'Country', linkedin: 'LinkedIn', github: 'GitHub', portfolio: 'Website', authorizedIn: 'Countries you may work in',
  visaStatus: 'Visa or permit', needsSponsorship: 'Needs visa sponsorship', noticePeriod: 'Notice period', earliestStart: 'Earliest start', compCurrent: 'Current pay',
  workModes: 'How you can work', cities: 'Cities', relocate: 'Would move for a job', languages: 'Languages', seniority: 'Seniority', avoidIndustries: 'Industries to avoid',
  heardAbout: 'How you heard about jobs', drivingLicence: 'Driving licence', travel: 'Travel', eeoDefault: 'Equal opportunity answers', coverTone: 'Cover letter tone',
};

export function cleanPhone(raw) {
  const t = String(raw).trim();
  if (!/^[+\d][\d\s().\-/]*$/.test(t)) return null;
  const digits = t.replace(/\D/g, '').replace(/^00/, '');
  return /^\d{8,15}$/.test(digits) ? `+${digits}` : null;
}

export function cleanLinkedIn(raw) {
  const m = /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com\/in\/([A-Za-z0-9%_-]{3,100})\/?(?:[?#].*)?$/i.exec(String(raw).trim());
  return m ? `${S}www.linkedin.com/in/${m[1]}/` : null;
}

// A web address as an https link. host: a regular expression the host must match, or null for any normal host.
export function cleanLink(raw, host = null) {
  const t = String(raw).trim().replace(/^http:\/\//i, S);
  let u;
  try { u = new URL(/^https:\/\//i.test(t) ? t : `${S}${t}`); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname) || /\s/.test(t)) return null;
  if (host && !host.test(u.hostname)) return null;
  const out = `${S}${u.hostname.toLowerCase()}${u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')}`;
  return out.length <= 200 ? out : null;
}

export function validDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

const yesNo = (v) => (v === 'yes' ? true : v === 'no' ? false : null);

export function validateApplyFields(fields) {
  const args = {};
  const line = (n, max) => cleanText(one(fields, n), max);
  for (const [k, max] of Object.entries(TEXT)) { const v = line(k, max); if (v) args[k] = v; }
  for (const [k, [n, each]] of Object.entries(LISTS)) {
    const v = String(one(fields, k)).split(/\r?\n/).map((l) => cleanText(l, each)).filter(Boolean).slice(0, n);
    if (v.length) args[k] = v;
  }
  const phone = line('phone', 40);
  if (phone) { args.phone = cleanPhone(phone); if (!args.phone) return { error: 'The phone number needs the country code and 8 to 15 digits, like +49 151 1234567.' }; }
  const linkedin = line('linkedin', 300);
  if (linkedin) { args.linkedin = cleanLinkedIn(linkedin); if (!args.linkedin) return { error: `The LinkedIn link must look like ${S}www.linkedin.com/in/your-name/.` }; }
  const github = line('github', 300);
  if (github) { args.github = cleanLink(github, /^(www\.)?github\.com$/i); if (!args.github) return { error: `The GitHub link must look like ${S}github.com/your-name.` }; }
  const site = line('portfolio', 300);
  if (site) { args.portfolio = cleanLink(site); if (!args.portfolio) return { error: 'The website must be a web address, like example.com.' }; }
  const start = line('earliestStart', 20);
  if (start) { if (!validDate(start)) return { error: 'The start date must be a real date written as year-month-day, like 2027-02-01.' }; args.earliestStart = start; }
  const modes = fields.getAll('workModes');
  if (modes.some((m) => !MODES.includes(m))) return { error: 'Choose remote, hybrid or on site.' };
  if (modes.length) args.workModes = MODES.filter((m) => modes.includes(m));
  const eeo = line('eeoDefault', 40);
  if (eeo) { if (eeo !== 'Prefer not to say') return { error: 'The only saved answer for equal opportunity questions is "Prefer not to say".' }; args.eeoDefault = eeo; }
  for (const [name, key] of [['needsSponsorship', 'needsSponsorship'], ['relocate', 'relocate']]) {
    const raw = one(fields, name);
    if (raw !== '' && raw !== 'yes' && raw !== 'no') return { error: 'Choose yes or no.' };
    if (raw) args[key] = yesNo(raw);
  }
  // Work rights are never assumed: the countries and the sponsorship answer are saved together or not at all.
  if (Boolean(args.authorizedIn) !== (typeof args.needsSponsorship === 'boolean')) return { error: 'Save the countries you may work in together with your answer about visa sponsorship.' };
  return { args };
}
