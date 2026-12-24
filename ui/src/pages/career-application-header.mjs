// Application page header and danger zone. Every value is escaped by html``.
import { html, name, raw, icon } from '../html.mjs';
import { initialsBadge, statusDot, scoreBadge, buttonLink } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { generateCvForm } from './career-ai-forms.mjs';
import { STATUS_ORDER } from '../data/tracker.mjs';

const PDF_READY_MARK = '✅'; // what mark-pdf-ready.mjs writes into the PDF cell
// Flip these when the CV Studio page and the cover letter draft land (they are stubs now).
export const STUDIO_READY = true;
export const DRAFT_READY = true;

export const isPdfReady = (row) => String(row.pdf ?? '').includes(PDF_READY_MARK);

function postForm(name, row, csrf, inner, cls = 'action-form') {
  const back = `/career/applications/${row.num}`;
  return html`<form method="post" action="/career/do/${name}" class="${cls}">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${back}">${inner}</form>`;
}

function fileButton(href, label, have, opts = {}) {
  return have
    ? buttonLink(href, label, opts)
    : html`<span class="btn btn-secondary is-disabled" aria-disabled="true" title="No PDF yet">${label}</span>`;
}

const soon = (label) => html`<span class="btn btn-secondary is-disabled" aria-disabled="true" title="Coming soon">${label}</span>`;

// Reports sometimes say which settings file a role came from. The person does not need the file name.
export const plainRole = (text) => String(text).replace(/\s*\([^()]*\.(?:yml|md)\b[^()]*\)/g, '')
  .replace(/\s*\([^()]*\b(?:archetypes?|target roles? in your profile|your (?:primary |secondary )?target)\b[^()]*\)/gi, '')
  .replace(/\s*(?:\(|[;,:–—-]\s*)?\bnone of the (?:default )?(?:AI )?archetypes?\b[^;()]*\)?/gi, '').trim();

// applicationHeader({ row, pdfs, postUrl, csrf, archetype, shared, next }): the dossier. Back link, who it is, the facts
// (score, status, next date), then the main actions; the quieter ones sit in a "More actions" fold (no JavaScript).
// next is { date, what } or null (the next interview or follow-up date, worked out by the page from data it already read).
export function applicationHeader({ row, pdfs, postUrl, csrf, archetype, shared = false, next = null }) {
  const base = `/career/applications/${row.num}`;
  const statusForm = postForm('status', row, csrf, html`<label class="sr-only" for="status">New status</label>
<select id="status" name="status">${STATUS_ORDER.map((s) => html`<option value="${s}"${s === row.status ? raw(' selected') : ''}>${s}</option>`)}</select>
<button type="submit" class="btn btn-secondary">Change</button>`, 'action-form inline-form dos-status');
  const ready = isPdfReady(row)
    ? html`<span class="tag tag-success">${icon('check')} PDF ready</span>`
    : row.reportNum === null || row.reportNum === undefined ? ''
      : postForm('pdf-ready', row, csrf, html`<button type="submit" class="btn btn-quiet">Mark PDF ready</button>`, 'action-form inline-form');
  const remove = shared ? ''
    : postForm('delete', row, csrf, html`<button type="submit" class="btn btn-quiet btn-danger">Remove from tracker</button>`, 'action-form inline-form');
  const noteLine = pdfs.cv || pdfs.cover ? '' : html`<p class="note">No tailored CV yet.</p>`;
  const facts = html`<dl class="dos-facts"><div><dt>Score</dt><dd>${scoreBadge(row.scoreText)}</dd></div><div><dt>Status</dt><dd>${statusDot(row.status)}</dd></div>
<div><dt>Next date</dt><dd>${next ? html`<span class="num">${next.date}</span> <span class="muted">${next.what}</span>` : html`<span class="muted">None planned</span>`}</dd></div></dl>`;
  return html`<header class="page-head app-head dossier">
<a class="back" href="/career/applications">${icon('back')} Pipeline</a>
<div class="dos-id">${initialsBadge(row.company, 'lg')}<div class="page-head-text"><p class="eyebrow">#${row.num}</p>
<h1>${name(row.company)}</h1>
<p class="page-sub">${name(row.role)}</p>
<p class="note private app-meta">${archetype && plainRole(archetype) ? html`${plainRole(archetype)} · ` : ''}${row.date ? html`added ${row.date}` : ''}${row.via ? html` · via ${row.via}` : ''}${postUrl ? html` · <a href="${postUrl}" target="_blank" rel="noopener noreferrer">posting</a>` : ' · No link saved'}</p></div></div>
${facts}
<div class="action-bar">${statusForm}
${buttonLink(`${base}/apply`, 'Apply checklist', { kind: 'primary' })}
${fileButton(`${base}/pdf/cv`, 'View tailored CV', pdfs.cv, { newTab: true })}
${fileButton(`${base}/pdf/cover`, 'View cover letter', pdfs.cover, { newTab: true })}
${buttonLink(`/career/apply-helper?n=${row.num}`, 'Form helper')}
${STUDIO_READY ? buttonLink(`${base}/cv-studio`, 'Review and customize') : soon('Review and customize')}
${DRAFT_READY ? buttonLink(`${base}/cover-draft`, 'Draft cover letter') : soon('Draft cover letter')}
<details class="more more-act"><summary>More actions</summary><div class="more-list">${generateCvForm(row, { csrf, back: base })}${ready}
${fileButton(`${base}/pdf/cv/download`, 'Download CV', pdfs.cv, { kind: 'quiet' })}
${postUrl ? buttonLink(postUrl, 'Open posting', { kind: 'quiet', newTab: true }) : ''}
${remove}</div></details></div>${noteLine}</header>`;
}

export function dangerZone(row, csrf, shared) {
  return html`<section class="card danger-zone"><p class="eyebrow">Danger zone</p><h2>Remove from tracker</h2>${shared
    ? html`<p>Another row uses the same number, so deleting by number is switched off here. It would remove both rows. Fix the numbering first.</p>`
    : html`<p>Removing deletes the row from the tracker. The other rows keep their numbers. A copy of the tracker from before is kept, and only the last copy is kept.</p>
${postForm('delete', row, csrf, html`<button type="submit" class="btn btn-danger danger-button">Remove from tracker</button>`)}`}
<p class="note">You always see a confirmation page first.</p></section>`;
}
