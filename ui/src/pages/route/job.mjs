// The job page of the new look: one page, six parts with links that jump to them, and "Careful: remove this job" last.
// The forms, reads and reports are the classic ones; only their places and the words around them are new. Nothing here writes.
import { latestLetter } from '../../data/cover-letter.mjs';
import { join } from 'node:path';
import { app, asCell, html, raw, name, section, table, empty, tooBigNote, details, icon, mapHtml } from '../../html.mjs';
import { longDate } from '../../dates.mjs';
import { scoreBadge, statusDot, buttonLink, notice } from '../../components.mjs';
import { csrfInput } from '../../http.mjs';
import { nextStepCard } from '../../next-step.mjs';
import { attempt } from '../../files.mjs';
import { renderMarkdown } from '../../md.mjs';
import { parseReport } from '../../data/report-sections.mjs';
import { plainFiles } from '../../data/plain-files.mjs';
import { pdfsForRow } from '../../data/pdfs.mjs';
import { readPdfDesigns, recordFor, designSentence } from '../../data/pdf-designs.mjs';
import { postingUrl } from '../../data/posting-url.mjs';
import { readTracker } from '../../data/tracker.mjs';
import { findReport } from '../../data/reports.mjs';
import { readFollowUps, nextFollowUp, pinFor, isActiveStatus, FOLLOWUP_RULE } from '../../data/follow-ups.mjs';
import { upcomingInterviews, INTERVIEW_WINDOW_DAYS } from '../../data/interviews.mjs';
import { bookedOf } from '../../data/interview-notes.mjs';
import { readLoggedFollowups } from '../../data/logged-followups.mjs';
import { statusWord, statusOptions } from '../../look/words.mjs';
import {
  render as classic, APPLY_LINE, METHOD_NOTE, leversBox, keywordCard, nextDate, applicationStep, reportBody, prepList,
} from '../career-application.mjs';
import { isPdfReady, plainRole, dangerZone } from '../career-application-header.mjs';
import { generateCvForm } from '../career-ai-forms.mjs';
import { claudeParts, savedPrepFold } from '../career-claude-card.mjs';
import { askedCard } from '../asked-card.mjs';
import { sentFold } from '../career-sent.mjs';
import { interviewCard } from '../career-application-interview.mjs';
import { atsCard } from '../career-ats.mjs';
import { followedUpForm, snoozeForm, logDetailsForm, clearPinForm } from '../career-followup-forms.mjs';
import { checkInWords } from './check-in-words.mjs';
import { removeLoggedForm } from '../career-follow-ups-extra.mjs';

export const PARTS = Object.freeze([['match', 'The match'], ['cv', 'CV'], ['letter', 'Letter'], ['form', 'Form'], ['messages', 'Messages'], ['interview', 'Interview']]);

// "23 December", with the year when it is not this one. Anything that is not a date shows as written.
export function friendlyDate(iso, today) {
  const long = longDate(String(iso ?? ''));
  if (!long) return String(iso ?? '');
  const year = String(iso).slice(0, 4);
  return `${long.slice(long.indexOf(' ') + 1)}${year === String(today ?? '').slice(0, 4) ? '' : ` ${year}`}`;
}
const datesIn = (text, today) => String(text).replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => friendlyDate(d, today));

// ---- the route: five stops and where this job stands ----
const STOPS = ['Decide', 'Sent', 'Replied', 'Interview', 'Offer'];
const STOP_OF = { evaluated: 0, speculative: 1, applied: 1, responded: 2, assessment: 2, interview: 3, offer: 4, hired: 4 };

const ENDED = new Set(['rejected', 'discarded', 'skip']);

export function routeStops(status) {
  const key = String(status ?? '').trim().toLowerCase();
  // Only these three end a job; a status the app does not know is shown as written.
  if (ENDED.has(key)) return html`<p class="rf-ended">Ended: ${statusWord(status)}.</p>`;
  if (!Object.hasOwn(STOP_OF, key)) return html`<p class="rf-ended">${status || 'No status'}.</p>`;
  const at = STOP_OF[key];
  return html`<ol class="rf-route" aria-label="Where this job stands">${STOPS.map((s, i) => (i === at
    ? html`<li class="here" aria-current="step">${statusWord(status)}</li>`
    : html`<li class="${i < at ? 'past' : 'ahead'}">${s}</li>`))}</ol>`;
}

// ---- header ----
function jobForm(action, row, csrf, inner, cls = 'action-form inline-form') {
  return html`<form method="post" action="/career/do/${action}" class="${cls}">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="/career/applications/${row.num}">${inner}</form>`;
}

// The main link for where the job stands, when there is no Next step card to say it.
function primaryLink(row) {
  const base = `/career/applications/${row.num}`;
  const status = String(row.status).toLowerCase();
  if (status === 'evaluated') return buttonLink(`${base}/apply`, 'Prepare to apply', { kind: 'primary' });
  if (status === 'offer') return buttonLink('#claude', 'Explain this offer', { kind: 'primary' });
  if (status === 'responded' && !bookedOf(row.notes).length) return buttonLink('#interview-date', 'Add an interview date', { kind: 'primary' });
  if (['responded', 'assessment', 'interview'].includes(status)) return buttonLink('#interview', 'Open preparation', { kind: 'primary' });
  return '';
}

// Also without a CV file here: someone may have their own PDF. Then it is a quiet line at the end.
function pdfMark(ctx, row, hasFile) {
  if (isPdfReady(row)) return html`<p><span class="tag tag-success">${icon('check')} PDF ready</span></p>`;
  if (row.reportNum === null || row.reportNum === undefined) return '';
  const button = jobForm('pdf-ready', row, ctx.csrf, html`<button type="submit" class="btn btn-quiet${hasFile ? '' : ' btn-sm'}">Mark PDF ready</button>`);
  return hasFile ? button : html`<p class="note">Sending your own PDF? ${button}</p>`;
}

function header({ row, ctx, postUrl, archetype, next, step, shared }) {
  const select = jobForm('status', row, ctx.csrf, html`<label for="status">Where it stands</label>
<select id="status" name="status">${statusOptions().map(([value, word]) => html`<option value="${value}"${value === row.status ? raw(' selected') : ''}>${word}</option>`)}</select>
<button type="submit" class="btn btn-secondary">Change</button>`, 'action-form inline-form rf-status');
  const drop = String(row.status).toLowerCase() === 'evaluated' && !shared
    ? jobForm('status', row, ctx.csrf, html`<input type="hidden" name="status" value="Discarded"><button type="submit" class="btn btn-secondary">Drop this job</button>`) : '';
  return html`<a class="back" href="/career/applications">${icon('back')} My jobs</a>
<header class="page-head rf-head">${scoreBadge(row.scoreText)}<div class="page-head-text"><h1>${name(row.company)}</h1>
<p class="page-sub">${name(row.role)}</p>
<p class="note private">#${row.num}${archetype && plainRole(archetype) ? html` · ${plainRole(archetype)}` : ''}${row.date ? html` · added ${friendlyDate(row.date, ctx.today)}` : ''}${row.via && !/^[-–—]$/.test(String(row.via).trim()) ? html` · via ${row.via}` : ''}</p></div></header>
<p class="rf-links">${postUrl ? html`<a class="rf-link" href="${postUrl}" target="_blank" rel="noopener noreferrer">Their job page ${icon('external')}</a>` : ''}
<span>${statusDot(row.status, statusWord(row.status))}</span>${next && !(/^offer$/i.test(row.status) && /interview/i.test(next.what)) ? html`<span>${next.date < ctx.today && /follow-up/.test(next.what) ? 'Check-in due since ' : `Next: ${next.what.replace('follow-up', 'check-in')}, `}${friendlyDate(next.date, ctx.today)}</span>` : ''}</p>
${routeStops(row.status)}
${step}<div class="rf-actions">${step ? '' : primaryLink(row)}${drop}${select}</div>
<nav class="rf-parts" aria-label="Parts of this job">${PARTS.map(([id, label]) => html`<a class="btn btn-secondary" href="#${id}">${label}</a>`)}</nav>`;
}

const part = (id, body) => html`<section class="rf-part" id="${id}" aria-labelledby="h-${id}"><h2 class="rf-part-title" id="h-${id}">${PARTS.find(([k]) => k === id)[1]}</h2>${body}</section>`;

// ---- The match: For, Against, is the posting real, and everything else in one fold ----
const SHORT = 4; // lines per list; the full lists are in the fold
function points(title, items, none) {
  return html`<div><h3>${title}</h3>${items.length ? html`<ul class="blist">${items.slice(0, SHORT).map((i) => html`<li>${typeof i === 'string' ? i : i.text}</li>`)}</ul>` : html`<p class="note">${none}</p>`}</div>`;
}

export function realness(legitimacy) {
  const said = String(legitimacy ?? '').trim();
  if (!said || /^not stated$/i.test(said)) return 'The report does not say whether the posting is real.';
  if (/suspic|scam|fake/i.test(said)) return 'Check the posting first. It looks suspicious.';
  if (/caution/i.test(said)) return 'Check the posting first. Some signs are mixed.';
  if (/^(?:✅\s*)?high confidence$/i.test(said)) return 'The posting looks real.';
  return `About the posting: ${said}`;
}

// The company's history in plain sentences, worked out from the other jobs only. The script's own words are never shown.
function companyHistory(row, rows, hist, today) {
  if (!hist?.ok) return { line: '', more: '' };
  const facts = (hist.data.responsiveness?.facts ?? []).filter((f) => f.num !== row.num);
  const company = String(row.company ?? '').trim().toLowerCase();
  const others = rows.filter((r) => r.num !== row.num && String(r.company ?? '').trim().toLowerCase() === company).length;
  const answered = facts.some((f) => f.outcome !== undefined);
  const silent = facts.some((f) => f.silentDays !== undefined);
  let line = '';
  if (answered && silent) line = 'With this company: sometimes they answered you, sometimes not.';
  else if (answered) line = 'They answered you before.';
  else if (silent) line = 'You applied here before and heard nothing back.';
  else if (!facts.length && !others) line = 'First time with this company.';
  else line = 'You have other jobs from this company on your list.';
  if (hist.data.postingChurn?.label === 'reposts-detected') line += ' They have posted a similar role more than once.';
  const fact = (f) => [`Job ${f.num}`, f.outcome !== undefined ? `answered: ${statusWord(f.outcome)}` : '',
    f.appliedDate ? `applied ${friendlyDate(f.appliedDate, today)}` : '',
    f.silentDays !== undefined && f.silentDays !== null ? `${f.silentDays} days without an answer` : '',
    f.followupsSent ? `check-ins sent: ${f.followupsSent}` : ''].filter(Boolean).join(', ');
  const why = Array.isArray(hist.data.explanations) ? hist.data.explanations : [];
  const more = facts.length || why.length
    ? html`<section class="section"><h2>Company history</h2><ul class="blist">${facts.map((f) => html`<li>${fact(f)}</li>`)}</ul>${why.map((x) => html`<p class="note private">${String(x)}</p>`)}</section>` : '';
  return { line, more };
}

function matchPart({ row, rows, rep, r, report, hist, shared, today }) {
  const score = rep.score ?? (Number.isFinite(row.score) ? row.score : null);
  const where = score === null ? 'No score yet, so no comparison with the apply line.'
    : score >= APPLY_LINE ? `Above the apply line of ${APPLY_LINE.toFixed(1)}: worth applying.`
      : `Below the apply line of ${APPLY_LINE.toFixed(1)}: think twice before applying.`;
  const company = companyHistory(row, rows, hist, today);
  const facts = [['Number', row.num], ['Date added', row.date ? friendlyDate(row.date, today) : ''], ['Company', row.company], ['Role', row.role], ['Via', row.via],
    ['Score', row.scoreText], ['Status', statusWord(row.status)], ['Notes', row.notes ? plainFiles(row.notes) : '']].filter(([, v]) => v !== '' && v !== null && v !== undefined);
  const full = html`<p>${where}</p>${rep.decision ? html`<p>The report's decision: ${rep.decision}</p>` : ''}${leversBox(rep.levers)}${report}${company.more}
<section class="section"><h2>Details</h2>${table(['Field', 'Value'], facts, undefined, { stack: false })}</section>
<section class="section"><h2>How the match was worked out</h2><p>${METHOD_NOTE}</p></section>`;
  return html`${rep.verdictLine ? html`<p class="rf-why">${rep.verdictLine}</p>` : ''}
${r.state === 'ok' ? html`<div class="rf-sides">${points('For', rep.levers?.strengths ?? [], 'The report names no strong points.')}
${points('Against', [...(rep.levers?.holding ?? []), ...(rep.levers?.close ?? [])], 'The report names nothing against it.')}</div>
<p>${realness(rep.legitimacy)}</p>` : html`<p class="note">No score report for this job.</p>`}
<p><a class="rf-link" href="/career/skills">Could it be higher? Open your skills</a></p>
${company.line ? html`<p>${company.line}</p>` : ''}
${shared ? html`<p class="note">Another row also uses this number.</p>` : ''}
<details class="fold rf-full"><summary>Full match report</summary>${full}</details>`;
}

// Word coverage: the classic card when there is an answer, one plain sentence when there is none.
function words(kw) {
  if (!kw) return '';
  if (kw.ok) return keywordCard(kw);
  return html`<p class="note">${/keywords extracted/i.test(String(kw.message)) ? 'The report lists no key words to compare with your CV.' : 'The word check against your CV is not available right now.'}</p>`;
}

const jobSites = (card) => mapHtml(card, (s) => s.replace(/\b(?:[Jj]ob )?([Pp])ortal(s?)\b/g, (_, p, many) => `${p === 'P' ? 'Job' : 'job'} site${many}`)); // the CV check's own words say "portal"

// ---- Messages: check-ins (the forms of the Check-ins page, for this one job) ----
function checkIns({ row, ctx, fuRead, shared }) {
  const fu = fuRead.value;
  const form = { csrf: ctx.csrf, back: `/career/applications/${row.num}`, today: ctx.today };
  const state = section('Check-ins', () => {
    if (fuRead.error) throw fuRead.error; // section() shows the shared too-big note
    if (!fu) return empty('No check-ins yet.');
    const log = fu.log.filter((l) => l.appNum === row.num);
    const pinned = pinFor(fu, row.num);
    const next = nextFollowUp(row, fu);
    const on = (d) => friendlyDate(d, ctx.today);
    let line;
    if (!next) line = ['applied', 'responded'].includes(row.status.toLowerCase()) ? 'No check-in date: the job has no valid date.' : 'No check-in is planned for this status.';
    else if (next.reason === 'cleared') line = 'No check-in is due: it was cleared and nothing has been logged since.';
    else if (next.quiet) line = `Gone quiet: ${FOLLOWUP_RULE.maxFollowups} check-ins are logged, so none is planned.`;
    else line = `Next check-in: ${on(next.next)}${next.reason === 'pinned' ? ', the date you picked' : ''}.${next.last ? ` Last contact: ${on(next.last)}.` : ''}`;
    let pin = '';
    if (pinned) {
      const why = !isActiveStatus(row.status) ? 'the status is not active'
        : next?.reason === 'cleared' ? 'it was cleared and nothing has been logged since'
          : !pinned.inForce ? 'a check-in was logged after you set it' : '';
      pin = why ? `The date you picked, ${on(pinned.pin.date)}, is not used: ${why}.` : '';
    }
    return html`<p>${line}</p>${pin ? html`<p>${pin}</p>` : ''}${log.length
      ? html`<ul class="blist">${log.map((l) => html`<li>${[on(l.date), l.channel].filter(Boolean).join(', ')}${l.contact ? html`, ${asCell('Contact', l.contact)}` : ''}${l.notes ? html`: ${asCell('Notes', l.notes)}` : ''}</li>`)}</ul>` : ''}`;
  });
  let forms = '';
  if (shared) forms = html`<p class="note">Another row also uses this number, so check-ins are not changed from here. Fix the numbering first.</p>`;
  else if (isActiveStatus(row.status)) {
    const applied = row.status.trim().toLowerCase() === 'applied';
    const pinned = fu ? pinFor(fu, row.num) : null;
    const checked = checkInWords(followedUpForm(row, form));
    const seed = applied && !(fu && nextFollowUp(row, fu)?.next) /* no "first" once a date shows */ ? jobForm('followup-seed', row, ctx.csrf, html`<button type="submit" class="btn btn-quiet btn-sm">Set a first check-in date</button>`, 'row-form') : '';
    forms = html`<div class="rf-row">${checked}${checkInWords(snoozeForm(row, form))}${pinned ? checkInWords(clearPinForm(row, form)) : ''}${seed}</div>${checkInWords(logDetailsForm(row, form))}`;
  }
  const logged = attempt(() => readLoggedFollowups(ctx.dataDir).filter((r) => r.appNum === row.num)).value ?? [];
  const remove = logged.length && !shared
    ? details('Logged by mistake? Remove one', html`<ul class="blist">${logged.map((r) => html`<li>${friendlyDate(r.date, ctx.today)}${r.channel ? ` (${r.channel})` : ''} ${removeLoggedForm(r, { csrf: ctx.csrf, back: form.back })}</li>`)}</ul>`) : '';
  return html`${state}${forms}${remove}<p><a class="rf-link" href="/career/follow-ups">All check-ins</a></p>`;
}

// ---- the page ----
export async function render(ctx) {
  const num = ctx.params?.num;
  const rows = readTracker(ctx.dataDir);
  const row = Number.isInteger(num) && rows ? rows.find((r) => r.num === num) : undefined;
  if (!row) return classic(ctx); // the classic "not found" page

  const fuRead = attempt(() => readFollowUps(ctx.dataDir));
  const fu = fuRead.value;
  const shared = rows.filter((r) => r.num === num).length > 1;
  const base = `/career/applications/${num}`;

  const r = findReport(ctx.dataDir, row);
  const rep = r.state === 'ok' ? parseReport(plainFiles(r.text)) : parseReport('');
  const reportPath = r.state === 'ok' ? join(ctx.dataDir, 'career', 'reports', r.name) : null;
  const report = r.state !== 'ok' || !rep.sections.length ? details('Report', section('Report', () => {
    if (r.state === 'none') return empty('No report linked');
    if (r.state === 'missing') return empty('The report file was not found');
    if (r.state === 'too-big') return tooBigNote(r.name);
    return html`<article class="report">${renderMarkdown(plainFiles(r.text), { headingOffset: 2 })}</article>`;
  })) : reportBody(rep);
  const postUrl = postingUrl(ctx.dataDir, row);

  const reads = ctx.scriptReads;
  const none = { ok: false, message: 'This check is not available right now.' };
  const [kw, hist] = await Promise.all([
    reads && reportPath ? reads.keywordMatch(reportPath).catch(() => none) : null,
    reads && row.company ? reads.companyHistory(row.company).catch(() => none) : null,
  ]);
  const match = matchPart({ row, rows, rep, r, report, hist, shared, today: ctx.today });

  const pdfs = pdfsForRow(ctx.dataDir, row, rows);
  const files = (kind, label) => (pdfs[kind] ? buttonLink(`${base}/pdf/${kind}`, label, { newTab: true }) : '');
  const cv = html`${pdfs.cv ? html`<p class="note">${designSentence(attempt(() => recordFor(readPdfDesigns(ctx.dataDir), pdfs.cv.path)).value ?? null)}</p>` : html`<p class="note">No tailored CV yet.</p>`}
<div class="rf-row">${generateCvForm(row, { csrf: ctx.csrf, back: base })}${buttonLink(`${base}/cv-studio`, 'Edit this CV')}${files('cv', 'View tailored CV')}${pdfs.cv ? buttonLink(`${base}/pdf/cv/download`, 'Download CV', { kind: 'quiet' }) : ''}</div>
${words(kw)}${jobSites(atsCard(ctx.dataDir, row))}${pdfMark(ctx, row, Boolean(pdfs.cv))}`;

  const drafted = Boolean(row.reportNum) && Boolean(attempt(() => latestLetter(ctx, row.reportNum)).value);
  const letter = html`<p class="note">${pdfs.cover ? 'Your cover letter is ready.' : drafted ? 'Your letter is written. Open it to read it, change it and make the PDF.' : 'No cover letter yet. Answer four short questions and Claude drafts it.'}</p>
<div class="rf-row">${buttonLink(`${base}/cover-draft`, drafted ? 'Open your letter' : 'Draft cover letter')}${files('cover', 'View cover letter')}</div>`;

  const sent = sentFold(ctx.dataDir, num);
  const formPart = html`<p class="note">Ownbuddy helps you fill in their form. You check it and send it yourself.</p>
<div class="rf-row">${buttonLink(`${base}/apply`, app('Open the apply checklist'))}${buttonLink(`/career/apply-helper?n=${row.num}`, app('Form helper'))}</div>${sent ? mapHtml(sent, (t) => t.replace(/marked it Applied on (\d{4}-\d{2}-\d{2})\./, (_, d) => `marked it Applied on ${friendlyDate(d, ctx.today)}.`)) : ''}`;

  // Claude's helpers are one card on the classic page. Here the message goes to Messages and the rest to Interview.
  // #claude (the links a finished helper comes back to) follows the helper it was about.
  const c = claudeParts(row, ctx);
  const aboutMessage = String(ctx.query?.get?.('did') ?? '').startsWith('message');
  const said = c.said ? notice(c.said[0], c.said[1]) : '';
  const helper = (title, here, body) => html`<section class="card cc-card"${here ? raw(' id="claude"') : ''}><h3>${title}</h3>${body}${c.privacy}</section>`;
  const messages = html`${checkIns({ row, ctx, fuRead, shared })}
${helper('Write a message', aboutMessage, html`${aboutMessage ? said : ''}${c.message}`)}`;

  const upcoming = details(`Interviews in the next ${INTERVIEW_WINDOW_DAYS} days`, section(`Interviews in the next ${INTERVIEW_WINDOW_DAYS} days`, () => {
    const company = row.company.toLowerCase();
    const mine = upcomingInterviews(ctx.dataDir, rows, ctx.today) // throws the too-big error, shown by section()
      .filter((i) => (i.num !== null && i.num !== undefined ? i.num === num : company && i.company.toLowerCase() === company));
    if (!mine.length) return empty(`No interviews booked for this application in the next ${INTERVIEW_WINDOW_DAYS} days.`);
    return html`<ul class="blist">${mine.map((i) => html`<li>${[friendlyDate(i.date, ctx.today), i.time].filter(Boolean).join(', ')}${i.round ? html`, ${asCell('Round', i.round)}` : ''}</li>`)}</ul>`;
  }));
  const interview = html`${helper('Claude can help with this job', !aboutMessage, html`${aboutMessage ? '' : said}${c.setup}${c.prepPart}${c.offer}${c.offerNotes}${c.savedLine}`)}
${askedCard(ctx, 'career', row.num)}${savedPrepFold(row, ctx)}${interviewCard(row, ctx.csrf)}${upcoming}${rep.prepPack ? details('Interview prep pack', prepList(rep.prepPack)) : ''}`;

  const careful = mapHtml(dangerZone(row, ctx.csrf, shared), (t) => t
    .replace('<p class="eyebrow">Danger zone</p><h2>Remove from tracker</h2>', '<h2>Careful: remove this job</h2>')
    .replace('>Remove from tracker</button>', '>Remove this job</button>'));

  // The Next step suggestion. Its follow-up link stays on this page, where the check-in forms now are.
  const suggested = applicationStep(row, rep, fu, ctx);
  const step = nextStepCard(suggested?.href === '/career/follow-ups'
    ? { ...suggested, title: 'A check-in is due', text: datesIn(suggested.text, ctx.today), href: '#messages', label: 'Go to Messages' } : suggested);

  // Not careerPage: with no section row in the page, the frame puts the place's own tabs at the very top, above the job.
  return {
    title: `Application ${row.num}: ${row.company}`,
    body: html`<div class="career-shell"><div class="career-main">${header({ row, ctx, postUrl, archetype: rep.archetype, next: nextDate(row, fu, ctx, rows), step, shared })}
<div class="rf-job">${part('match', match)}${part('cv', cv)}${part('letter', letter)}${part('form', formPart)}${part('messages', messages)}${part('interview', interview)}${careful}</div></div></div>`,
  };
}
