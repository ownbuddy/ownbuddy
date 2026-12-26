// Application detail: one tracker row, its follow-ups, interviews and report.
// ctx.params.num is the application number from the path (a Number).
import { app, html, section, table, empty, tooBigNote, details } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { scoreBadge } from '../components.mjs';
import { nextStepCard } from '../next-step.mjs';
import { applicationHeader, dangerZone } from './career-application-header.mjs';
import { renderMarkdown } from '../md.mjs';
import { reportSections, technicalFold } from './career-application-report.mjs';
import { attempt } from '../files.mjs';
import { join } from 'node:path';
import { parseReport } from '../data/report-sections.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { pdfsForRow } from '../data/pdfs.mjs';
import { readPdfDesigns, recordFor, designSentence } from '../data/pdf-designs.mjs';
import { postingUrl } from '../data/posting-url.mjs';
import { readTracker } from '../data/tracker.mjs';
import { findReport } from '../data/reports.mjs';
import { readFollowUps, nextFollowUp, pinFor, isActiveStatus, FOLLOWUP_RULE } from '../data/follow-ups.mjs';
import { upcomingInterviews, INTERVIEW_WINDOW_DAYS } from '../data/interviews.mjs';
import { claudeCard, savedPrepFold } from './career-claude-card.mjs';
import { sentFold } from './career-sent.mjs';
import { interviewCard } from './career-application-interview.mjs';
import { closedNotice, upcomingControl } from './calendar-lines.mjs';
import { jobCheckIn } from './career-follow-ups.mjs';
import { atsCard } from './career-ats.mjs';

export const APPLY_LINE = 4.0;
export const METHOD_NOTE = 'How the score works: it runs from 0 to 5 and compares the job with your CV, your goals and the signs that the posting is real. 4.0 or higher is worth applying for. Below 4.0, think twice before spending the time. It is a guide, not a decision.';

const lever = (i) => html`<li>${typeof i === 'string' ? i : i.text}${i.importance ? html` <span class="weight">${i.importance}</span>` : ''}</li>`;
const leverCol = (title, hint, items, cls, wide = '') => (items && items.length
  ? html`<div class="${wide}"><h3>${title}</h3><p class="lever-hint">${hint}</p><ul class="blist ${cls}">${items.map(lever)}</ul></div>` : '');

function verdictBox(row, rep, kw) {
  const score = rep.score ?? (Number.isFinite(row.score) ? row.score : null);
  const where = score === null ? 'No score yet, so no comparison with the apply line.'
    : score >= APPLY_LINE ? `Above the apply line of ${APPLY_LINE.toFixed(1)}: worth applying.`
      : `Below the apply line of ${APPLY_LINE.toFixed(1)}: think twice before applying.`;
  const kind = score === null ? '' : score >= APPLY_LINE ? ' verdict-good' : ' verdict-bad';
  const d = kw && kw.ok ? kw.data : null;
  const meter = d ? html`<div class="coverage"><p class="eyebrow">ATS keyword coverage</p><p class="meter-value">${d.coveragePct}%</p><p class="meter-text">${d.presentCount} of ${d.total} keywords found</p></div>` : '';
  const missing = d && Array.isArray(d.missing) && d.missing.length
    ? html`<p class="eyebrow">Missing keywords</p><div class="tags">${d.missing.map((w) => html`<span class="tag tag-warning">${String(w)}</span>`)}</div>` : '';
  return html`<div class="verdict${kind}"><div class="verdict-top"><div>${scoreBadge(score ?? rep.scoreText ?? row.scoreText)}<p class="verdict-line">${where}</p></div>${meter}</div>
<div class="tags"><span class="tag tag-neutral">Status: ${row.status}</span>${rep.decision ? html`<span class="tag tag-info">Decision: ${rep.decision}</span>` : ''}<span class="tag tag-neutral">Legitimacy: ${rep.legitimacy || 'Not stated'}</span></div>
${rep.verdictLine ? html`<p class="verdict-reason">${rep.verdictLine}</p>` : ''}${String(rep.decision ?? '').trim().toLowerCase().startsWith('apply') ? html`<p><span class="tag tag-warning">Apply</span></p>` : ''}${missing}</div>`;
}

export function leversBox(levers) {
  if (!levers) return '';
  return html`<section class="card levers"><p class="eyebrow">What would change this score</p><div class="lever-grid">
${leverCol('Close calls', 'Partly covered. Clearer CV evidence could raise the score.', levers.close, 'blist-warning')}
${leverCol('Working for you', 'Your strongest matches for this role.', levers.strengths, 'blist-success')}
${leverCol('What is holding the score down', 'Hard stops and missing requirements.', levers.holding, 'blist-danger', 'lever-wide')}
${leverCol('Check before you trust it', 'Open questions behind the score.', levers.verify, '', 'lever-wide')}</div></section>`;
}

// A section drawn as a fold: same error handling as section(), no second heading.
const fold = (title, fn, opts) => details(title, section(title, fn), opts);

export const prepList = (pack) => html`<p class="note">Likely screening questions, most important first.</p><ul>${pack.map((p) => html`<li><strong>${p.question}</strong> <span class="note">(${p.requirement})</span></li>`)}</ul>`;

export function reportBody(rep) {
  return html`${reportSections(rep)}${technicalFold(rep)}`;
}

export function keywordCard(kw) {
  const body = () => {
    if (!kw) return empty('No report to check keywords against.');
    if (!kw.ok) return html`<p class="note">${kw.message}</p>`;
    const d = kw.data;
    const chips = (items, cls) => (Array.isArray(items) && items.length ? html`<div class="tags">${items.map((w) => html`<span class="tag ${cls}">${String(w)}</span>`)}</div>` : empty('None'));
    return html`<p class="meter-value">${d.coveragePct}%</p><p>${d.presentCount} of ${d.total} keywords of the job posting found in your CV</p>
<p class="eyebrow">Covered</p>${chips(d.present, 'tag-success')}<p class="eyebrow">Missing</p>${chips(d.missing, 'tag-warning')}
<p class="note">Diagnostic only: nothing here edits your CV.</p>`;
  };
  return html`<section class="card"><h2>ATS keyword coverage</h2>${body()}</section>`;
}

function companyBox(res) {
  if (!res.ok) return html`<p class="note">${res.message}</p>`;
  const d = res.data;
  const r = d.responsiveness || {};
  const c = d.postingChurn || {};
  return html`<p>Replies: ${r.label || 'No data'}.</p>${table(
    ['Number', 'Applied', 'Status', 'Silent days', 'Follow-ups sent'],
    (r.facts || []).map((f) => [f.num, f.appliedDate || 'Not set', f.status, f.silentDays ?? 'Unknown', f.followupsSent ?? 0]),
    'No past applications to this company.',
  )}<p>Re-listings of the posting: ${c.label || 'No data'}.</p>
${Array.isArray(c.clusters) && c.clusters.length ? html`<ul>${c.clusters.map((x) => html`<li>${typeof x === 'string' ? x : JSON.stringify(x)}</li>`)}</ul>` : ''}
${Array.isArray(d.explanations) && d.explanations.length ? html`<ul class="note">${d.explanations.map((x) => html`<li>${String(x)}</li>`)}</ul>` : ''}`;
}


// The next date for the dossier: the soonest booked interview of this application, else its next follow-up.
export function nextDate(row, fu, ctx, rows) {
  const company = String(row.company ?? '').toLowerCase();
  const iv = (attempt(() => upcomingInterviews(ctx.dataDir, rows, ctx.today)).value ?? [])
    .filter((i) => (i.num !== null && i.num !== undefined ? i.num === row.num : company && i.company.toLowerCase() === company));
  if (iv[0]) return { date: iv[0].date, what: `interview${iv[0].time ? ` at ${iv[0].time}` : ''}` };
  const nf = fu ? nextFollowUp(row, fu) : null;
  return nf && nf.next ? { date: nf.next, what: 'follow-up' } : null;
}

// The Next step card: what to do with this one application.
export function applicationStep(row, rep, fu, ctx) {
  const status = String(row.status ?? '').toLowerCase();
  const score = rep.score ?? (Number.isFinite(row.score) ? row.score : null);
  if (status === 'evaluated' && score !== null && score >= APPLY_LINE) return { title: 'This one is worth applying for', text: `Scored ${score.toFixed(1)} out of 5. The checklist walks you through it.`, href: `/career/applications/${row.num}/apply`, label: app('Open the apply checklist') };
  const nf = fu ? nextFollowUp(row, fu) : null;
  if (nf && nf.next && nf.next <= ctx.today) return { title: 'A follow-up is due', text: `It was due on ${nf.next}.`, href: `/career/follow-ups`, label: app('Open Follow-ups') };
  return null;
}

function notFound(num, message) {
  return {
    status: 404,
    title: 'Application not found',
    body: html`<h1>Application not found</h1><p class="empty">${message}</p><p><a href="/career/applications">Back to applications</a></p>`,
  };
}

export async function render(ctx) {
  const num = ctx.params?.num;
  const rows = readTracker(ctx.dataDir);
  const row = Number.isInteger(num) && rows ? rows.find((r) => r.num === num) : undefined;
  if (!row) return notFound(num, `No application with number ${num}`);

  // A follow-ups or interviews file over 5 MB shows its note in its own part; the rest still draws.
  const fuRead = attempt(() => readFollowUps(ctx.dataDir));
  const fu = fuRead.value;

  const details_ = fold('Details', () => table(['Field', 'Value'], [
    ['Number', row.num],
    ['Date', row.date || 'Not set'],
    ['Company', row.company],
    ['Role', row.role],
    ['Via', row.via || 'Not set'],
    ['Score', row.scoreText || 'No score'],
    ['Status', row.status],
    ['Notes', plainFiles(row.notes || 'None')],
  ], undefined, { stack: false }));
  const shared = rows.filter((r) => r.num === num).length > 1 ? html`<p class="note">Another row also uses this number.</p>` : '';

  const calendar = await jobCheckIn(ctx, row, fu ? nextFollowUp(row, fu)?.next : null, rows.filter((r) => r.num === num).length > 1);
  const followUps = fold('Follow-ups', () => {
    if (fuRead.error) throw fuRead.error; // section() shows the shared too-big note
    if (!fu) return html`${empty('No follow-ups file found yet.')}${calendar.notices}`;
    const log = fu.log.filter((l) => l.appNum === num);
    const pinned = pinFor(fu, num);
    const next = nextFollowUp(row, fu);
    let nextLine;
    if (!next) {
      nextLine = ['applied', 'responded'].includes(row.status.toLowerCase())
        ? 'No follow-up date: the tracker row has no valid date.'
        : 'No follow-up is planned for this status.';
    }
    else if (next.reason === 'cleared') nextLine = 'No follow-up is due: it was cleared and nothing has been logged since.';
    else if (next.quiet) nextLine = `Gone quiet: ${FOLLOWUP_RULE.maxFollowups} follow-ups are logged, so none is planned.`;
    else nextLine = `Next follow-up: ${next.next} (${next.reason === 'pinned' ? 'pinned date' : 'by the rule'}). Last contact: ${next.last || 'unknown'}.`;
    let pinLine = 'No pinned date.';
    if (pinned) {
      const { pin, inForce } = pinned;
      const why = !isActiveStatus(row.status) ? 'the status is not active'
        : next?.reason === 'cleared' ? 'the application was cleared and nothing has been logged since'
          : !inForce ? 'a follow-up was logged after its set date' : '';
      pinLine = why
        ? `Pinned date: ${pin.date} (not used: ${why}).`
        : `Pinned date: ${pin.date} (set ${pin.set}).`;
    }
    return html`<p>${nextLine}</p>${calendar.line}${calendar.notices}<p>${pinLine}</p>${table(
      ['Date', 'Channel', 'Contact', 'Notes'],
      log.map((l) => [l.date, l.channel, l.contact, l.notes]),
      'No follow-ups logged for this application.',
    )}`;
  });

  const interviews = fold(`Interviews in the next ${INTERVIEW_WINDOW_DAYS} days`, () => {
    const company = row.company.toLowerCase();
    // By number when the interview has one; by company name only when it has none.
    const mine = upcomingInterviews(ctx.dataDir, rows, ctx.today) // throws the too-big error, shown by section()
      .filter((i) => (i.num !== null && i.num !== undefined ? i.num === num : company && i.company.toLowerCase() === company));
    const controls = mine.map((i) => upcomingControl(row, i, ctx));
    const some = controls.some((c) => c.length); // no control at all: the table stays as it was
    return table(['Date', 'Time', 'Round', ...(some ? ['Calendar'] : [])],
      mine.map((i, n) => [i.date, i.time || 'Time not set', i.round, ...(some ? [controls[n].length ? html`<div class="cal-line">${controls[n]}</div>` : ''] : [])]),
      `No interviews booked for this application in the next ${INTERVIEW_WINDOW_DAYS} days.`);
  });

  const r = findReport(ctx.dataDir, row);
  const rep = r.state === 'ok' ? parseReport(plainFiles(r.text)) : parseReport('');
  const reportPath = r.state === 'ok' ? join(ctx.dataDir, 'career', 'reports', r.name) : null;
  const plainReport = r.state !== 'ok' || !rep.sections.length;
  const report = plainReport ? fold('Report', () => {
    if (r.state === 'none') return empty('No report linked');
    if (r.state === 'missing') return empty('The report file was not found');
    if (r.state === 'too-big') return tooBigNote(r.name);
    return html`<article class="report">${renderMarkdown(plainFiles(r.text), { headingOffset: 2 })}</article>`;
  }) : reportBody(rep);
  const postUrl = postingUrl(ctx.dataDir, row);

  const reads = ctx.scriptReads;
  const none = { ok: false, message: 'This check is not available right now.' };
  const [kw, hist] = await Promise.all([
    reads && reportPath ? reads.keywordMatch(reportPath).catch(() => none) : null,
    reads && row.company ? reads.companyHistory(row.company).catch(() => none) : null,
  ]);
  const keywords = keywordCard(kw);
  const company = section(`What you already know about ${row.company}`, () => (hist ? companyBox(hist) : empty('No company name to look up.')));

  const pdfs = pdfsForRow(ctx.dataDir, row, rows);
  const designNote = pdfs.cv ? html`<p class="note">${designSentence(attempt(() => recordFor(readPdfDesigns(ctx.dataDir), pdfs.cv.path)).value ?? null)}</p>` : '';
  const method = fold('Score methodology', () => html`<p>${METHOD_NOTE}</p>`);

  const verdict = r.state === 'ok' ? verdictBox(row, rep, kw) : '';
  const isShared = rows.filter((x) => x.num === num).length > 1;
  const page = careerPage('/career/applications', {
    title: `Application ${row.num}: ${row.company}`,
    next: nextStepCard(applicationStep(row, rep, fu, ctx)),
    header: html`${applicationHeader({ row, pdfs, postUrl, csrf: ctx.csrf, archetype: rep.archetype, shared: isShared, next: nextDate(row, fu, ctx, rows) })}${closedNotice(row, ctx, rows)}`,
    body: html`${interviewCard(row, ctx, rows)}${claudeCard(row, ctx)}${savedPrepFold(row, ctx)}${designNote}${verdict}${leversBox(rep.levers)}${report}${rep.prepPack ? fold('Interview prep pack', () => prepList(rep.prepPack)) : ''}${details_}${shared}${sentFold(ctx.dataDir, num)}${followUps}${interviews}${keywords}${atsCard(ctx.dataDir, row)}${company}${method}${dangerZone(row, ctx.csrf, isShared)}`,
  });
  return page;
}
