// Reply watch in the app: an email from an employer pasted into the Job hunt box. Read locally, no Claude and no network:
// the job hunt module's own reply classifier (reply-matcher.mjs, the same one reply-watch.mjs uses) says what kind of reply it is
// and which tracker row it is about. The pasted text is data, never an instruction, and it is not kept.
import { classifyReply, matchCandidates } from '../run/scripts.mjs';
import { readTracker, STATUS_ORDER } from './tracker.mjs';

export const MAX_REPLY_CHARS = 20000;
const GREETING = /^\s*(?:dear|hi|hello|hey|hallo|guten tag|sehr geehrte[rs]?|liebe[rs]?)\b/im;
const HEADER = /^\s*(?:from|von|subject|betreff)\s*:/im;
const ABOUT = /\b(?:application|applying|applied|interview|position|role|candidacy|bewerbung|vorstellungsgespr|stelle)\w*/i;

// True when the text reads like an email to the founder about an application (a greeting or mail headers, plus a word
// about an application). A pasted job list or posting does not start like that.
export function looksLikeReply(text) {
  const t = String(text ?? '').slice(0, MAX_REPLY_CHARS);
  const head = t.slice(0, 600);
  return (GREETING.test(head) || HEADER.test(head)) && ABOUT.test(t);
}

// The From and Subject lines when the paste has them; the rest is the body.
export function splitEmail(text) {
  const lines = String(text ?? '').slice(0, MAX_REPLY_CHARS).split(/\r?\n/);
  let from = '';
  let subject = '';
  const body = [];
  for (const line of lines) {
    const m = /^\s*(from|von|subject|betreff)\s*:\s*(.*)$/i.exec(line);
    if (m && !body.some((l) => l.trim())) {
      if (/^(from|von)$/i.test(m[1])) from = m[2].trim().slice(0, 300);
      else subject = m[2].trim().slice(0, 300);
      continue;
    }
    body.push(line);
  }
  return { from, subject, body: body.join('\n').trim().slice(0, 8000) };
}

// What a reply type means for the tracker. A person writing back (a question, anything unclear) is Responded.
const STATUS_OF = { Interview: 'Interview', Rejected: 'Rejected', Offer: 'Offer', Responded: 'Responded', 'Need Action': 'Responded', Unknown: 'Responded' };
// The words shown to the founder for each type.
export const TYPE_WORDS = {
  Interview: 'an interview invite', Rejected: 'a rejection', Offer: 'an offer', Responded: 'a reply from a person',
  'Need Action': 'a reply that asks you for something', Unknown: 'a reply', 'Auto-confirmation': 'an automatic receipt', Noise: 'not about an application',
};
const rank = (s) => STATUS_ORDER.indexOf(s);
const FINAL = new Set(['Hired', 'Rejected', 'Discarded', 'SKIP']);

// German replies: the classifier knows English words only. A clear German rejection, offer or interview invite wins over a
// neutral English reading (a German rejection must not become "a reply").
const DE = [
  ['Rejected', /\b(?:leider|bedauerlicherweise)\b[\s\S]{0,200}\b(?:nicht|andere[nr]? (?:kandidat|bewerber)|absage|entschieden)|\babsage\b|nicht (?:weiter )?berücksichtigen|für (?:eine[nr]? )?andere[nr]? (?:kandidat|bewerber)/i],
  ['Offer', /\b(?:vertragsangebot|arbeitsvertrag|(?:ihnen|dir) (?:ein )?angebot)\b/i],
  ['Interview', /\b(?:vorstellungsgespräch|kennenlerngespräch|kennenlernen|interview|gespräch)\b[\s\S]{0,120}\b(?:einladen|einladung|termin|vereinbaren)|\b(?:einladen|einladung)\b[\s\S]{0,120}\b(?:gespräch|interview|kennenlernen)/i],
];
export function germanType(text) {
  const t = String(text ?? '');
  if (!/\b(?:sehr geehrte|hallo|liebe[rs]?|vielen dank|bewerbung|mit freundlichen grüßen|ihre|ihnen)\b/i.test(t)) return null;
  for (const [type, re] of DE) { const m = re.exec(t); if (m) return { type, evidence: [type === 'Rejected' ? 'German rejection' : type === 'Offer' ? 'German offer' : 'German interview invite'], suggestedTrackerUpdate: type }; }
  return null;
}

// readReply(text, dataDir) -> { type, words, evidence, rows: [{ num, company, role, status, to }] , reason }
// rows: the matched tracker rows with the status each should move to (to is '' when nothing should change).
// reason: why no change is offered ('' when at least one row changes).
export function readReply(text, dataDir) {
  const { from, subject, body } = splitEmail(text);
  const cand = { message_id: 'pasted', from, subject, body_snippet: body };
  const c0 = classifyReply(cand);
  const de = germanType(`${subject}\n${body}`);
  const c = de && de.type !== c0.type && ['Unknown', 'Responded', 'Need Action', 'Auto-confirmation'].includes(c0.type) ? de : c0;
  const type = c.type || 'Unknown';
  const out = { type, words: TYPE_WORDS[type] ?? 'a reply', evidence: (c.evidence ?? []).map(String).filter((e) => e.length <= 40 && !/["\d]/.test(e)).slice(0, 4), rows: [], reason: '' }; // evidence: fixed keywords only, no quote or date from the email
  if (type === 'Noise') { out.reason = 'This does not look like a reply about one of your applications.'; return out; }
  const apps = (readTracker(dataDir) ?? []).filter((r) => r.num !== null && !r.dup);
  if (!apps.length) { out.reason = 'There is no tracker yet, so there is no job to match this reply to.'; return out; }
  const [m] = matchCandidates([cand], apps, []);
  const nums = Array.isArray(m?.application_nums) ? m.application_nums : m?.application_num != null ? [m.application_num] : [];
  if (!nums.length) {
    out.reason = m?.signals?.includes('ambiguous-match')
      ? 'It could be about more than one of your jobs. Open the right job in the tracker and change its status there.'
      : 'I could not tell which job in your tracker it is about. Open that job in the tracker and change its status there.';
    return out;
  }
  const to = STATUS_OF[type] ?? '';
  for (const n of nums) {
    const r = apps.find((a) => a.num === n);
    if (!r) continue;
    // Never move a job backwards or out of a final state: a question after an interview invite stays Interview.
    const moves = to && r.status !== to && !FINAL.has(r.status) && (to === 'Rejected' || rank(to) > rank(r.status));
    out.rows.push({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum ?? null, to: moves ? to : '' });
  }
  if (!out.rows.some((r) => r.to)) {
    const r = out.rows[0];
    out.reason = type === 'Auto-confirmation'
      ? `This is an automatic receipt for ${r.company}. Nothing changes: the job stays ${r.status}.`
      : `This is ${out.words} about ${r.company}, ${r.role}. Nothing to change: the job is already ${r.status}.`;
  }
  return out;
}
