// Apply checklist (R11): read only. It helps you copy; it never fills or sends a form.
// ctx.params.num is the application number; an unknown number is a 404.
import { appLine } from '../look/words.mjs';
import { join } from 'node:path';
import { html, name, table } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, initialsBadge, buttonLink, copyBlock } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { attempt } from '../files.mjs';
import { readTracker } from '../data/tracker.mjs';
import { findReport } from '../data/reports.mjs';
import { pdfsForRow } from '../data/pdfs.mjs';
import { postingUrl } from '../data/posting-url.mjs';
import { readApplyFields } from '../data/apply-fields.mjs';
import { readConfirmed } from '../data/apply-confirmed.mjs';
import { generateCvForm } from './career-ai-forms.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';

const PATH = '/career/applications';
const APPLIED_OR_LATER = ['applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected'];
const MAX_ITEMS = 100;

// Copied from the old dashboard.
export const PORTAL_TIPS = [
  ['Workday', "Create an account on that company's Workday site first. The session expires, so keep the tab open while you paste."],
  ['iCIMS', 'Create an account first. The form does not keep a draft without one.'],
  ['Greenhouse', 'No account. Upload the PDF, then paste the fields below.'],
  ['Lever', 'No account. The form is one page.'],
  ['Ashby', 'No account. The form is short.'],
];

const step = (n) => html`<span class="step">${n}</span>`;
const card = (n, title, inner) => html`<section class="card apply-card"><h2>${step(n)} ${title}</h2>${inner}</section>`;
const note = (text) => html`<p class="note" role="status">${text}</p>`;
const str = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : typeof v === 'object' ? '' : String(v));
const list = (v) => (Array.isArray(v) ? v.slice(0, MAX_ITEMS) : []);

// Flatten a saved or draft snapshot into [{ label, value }] copy items.
export function answerItems(data) {
  if (!data || typeof data !== 'object') return [];
  const out = [];
  for (const e of list(data.freeText)) out.push({ label: str(e?.question) || 'Question', value: str(e?.answer) });
  for (const e of list(data.selections)) out.push({ label: str(e?.question) || 'Choice', value: str(e?.selection) });
  for (const e of list(data.fieldValues)) out.push({ label: str(e?.question) || 'Field', value: str(e?.answer) });
  for (const e of list(data.files)) out.push({ label: str(e?.label) || 'File', value: str(e?.value) });
  return out.filter((i) => i.value !== '');
}

async function readAnswers(ctx, reportPath) {
  const fn = ctx.scriptReads?.applicationAnswers;
  if (!fn || !reportPath) return { state: 'none' };
  const fail = (e) => ({ ok: false, message: String(e?.message ?? 'not available') });
  const saved = await Promise.resolve(fn.call(ctx.scriptReads, reportPath)).catch(fail);
  if (!saved || saved.ok === false) return { state: 'error', message: saved?.message ?? 'not available' };
  if (saved.data) {
    const draft = saved.data.draft === true;
    return { state: 'ok', draft, items: answerItems(saved.data) };
  }
  const d = await Promise.resolve(fn.call(ctx.scriptReads, reportPath, { draft: true })).catch(fail);
  if (!d || d.ok === false) return { state: 'error', message: d?.message ?? 'not available' };
  if (!d.data) return { state: 'none' };
  return { state: 'ok', draft: true, items: answerItems(d.data) };
}

function docsCard(base, pdfs, make) {
  const one = (kind, label) => (pdfs[kind]
    ? html`<div class="doc-row"><span>${label}</span> ${buttonLink(`${base}/pdf/${kind}`, 'View', { newTab: true })} ${buttonLink(`${base}/pdf/${kind}/download`, 'Download')}</div>`
    : html`<div class="doc-row"><span>${label}</span> <span class="note">Not made yet</span> ${make[kind]}</div>`);
  return html`${one('cv', 'CV PDF')}${one('cover', 'Cover letter')}`;
}

function answersCard(a) {
  if (a.state === 'error') return note(`Saved answers are not available right now: ${a.message}`);
  if (a.state === 'none') return note('No answers saved or drafted for this application yet.');
  const label = a.draft ? html`<p class="note"><span class="tag">draft</span> Draft answers from the evaluation, check before pasting.</p>` : '';
  if (a.items.length === 0) return html`${label}${note('There are no answers to copy.')}`;
  return html`${label}<div class="copy-grid copy-private">${a.items.map((i, k) => copyBlock(`ans-${k}`, i.label, i.value))}</div>`;
}

function contactCard(p) {
  if (p.state === 'too-big') return note('profile.yml is too big to read here.');
  if (p.state !== 'ok') return note('No profile found, so no contact details to copy.');
  if (p.fields.length === 0) return note('No contact details found in the profile.');
  return html`<div class="copy-grid copy-private">${p.fields.map((f, k) => copyBlock(`ct-${k}`, f.label, f.copy))}</div>`;
}

function workCard(cv) {
  if (cv.state === 'too-big') return note('Your CV is too big to read here.');
  if (cv.state !== 'ok') return note('No CV found, so no work history to copy.');
  if (cv.work.length === 0) return note('No work experience section found in your CV.');
  return html`<div class="copy-private">${cv.work.map((w, k) => copyBlock(`wk-${k}`, w.title, w.text))}</div>`;
}

function eduCard(cv) {
  if (cv.state !== 'ok') return note('No CV found, so no education to copy.');
  if (!cv.education) return note('No education section found in your CV.');
  return html`<div class="copy-private">${copyBlock('edu-0', cv.education.title, cv.education.text)}</div>`
}

export async function render(ctx) {
  const num = ctx.params?.num;
  const rows = readTracker(ctx.dataDir) ?? [];
  const row = rows.find((r) => r.num === num);
  if (!row) {
    return { status: 404, title: 'Application not found', body: html`<h1>Application not found</h1><p class="empty">There is no application with that number.</p>` };
  }
  const base = `${PATH}/${row.num}`;
  const rep = attempt(() => findReport(ctx.dataDir, row));
  const reportPath = !rep.error && rep.value?.state === 'ok' ? join(ctx.dataDir, 'career', 'reports', rep.value.name) : null;
  const [answers, fields] = await Promise.all([readAnswers(ctx, reportPath), Promise.resolve(readApplyFields(ctx.dataDir, readConfirmed({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir })))]);
  const pdfs = pdfsForRow(ctx.dataDir, row, rows);
  const url = postingUrl(ctx.dataDir, row);
  const later = APPLIED_OR_LATER.includes(String(row.status ?? '').toLowerCase());

  const posting = url
    ? html`${copyBlock('post-url', 'Posting link', url)}${buttonLink(url, 'Open posting', { newTab: true })}`
    : note('No link saved for this job.');
  const markApplied = later ? '' : html`<form method="post" action="/career/do/status" class="action-form apply-bar">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="status" value="Applied"><input type="hidden" name="back" value="${base}/apply"><button type="submit" class="btn btn-primary">Mark Applied</button></form>`;

  const make = { cv: generateCvForm(row, { csrf: ctx.csrf, back: `${base}/apply` }), cover: buttonLink(`${base}/cover-draft`, 'Draft cover letter') };
  const header = pageHeader({
    title: html`${initialsBadge(row.company)} Apply checklist`,
    sub: html`#${row.num} ${name(row.company)} · ${name(row.role)}`,
    back: [base, `#${row.num} ${row.company}`],
  });
  const body = html`<p class="note">This page only helps you copy. It never fills or sends a form.</p>
${card(1, 'Posting', posting)}${card(2, 'Documents', docsCard(base, pdfs, make))}${card(3, 'Saved answers', answersCard(answers))}
${card(4, 'Contact details', contactCard(fields.profile))}${card(5, 'Work history', workCard(fields.cv))}${card(6, 'Education', eduCard(fields.cv))}${card(7, 'Portal tips', table(['Portal', 'Tip'], PORTAL_TIPS))}${markApplied}`;
  return careerPage(PATH, { title: appLine(`Apply checklist: ${row.company}`), header, body, path: `${base}/apply` });
}
