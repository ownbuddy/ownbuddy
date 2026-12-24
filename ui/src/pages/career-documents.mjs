// Documents page: the CV and cover letter PDFs in the output folder. Read only. Each one opens through
// /career/documents/<id>/pdf (served by career-document-pdf.mjs); no file name or path comes from the request.
import { html, tabs } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader } from '../components.mjs';
import { attempt } from '../files.mjs';
import { listDocuments } from '../data/documents.mjs';

const PATH = '/career/documents';
const TABS = [['all', 'All'], ['cv', 'CVs'], ['cover', 'Cover letters']];
const KIND = { cv: 'CV', cover: 'Cover letter', unknown: 'PDF' };
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const day = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

export async function render(ctx) {
  const raw = ctx.query?.get('tab');
  const tab = TABS.some(([k]) => k === raw) ? raw : 'all';
  const got = attempt(() => listDocuments(ctx.dataDir));
  const all = got.value ?? [];
  const shown = all.filter((d) => tab === 'all' || d.kind === tab);
  const count = (k) => all.filter((d) => k === 'all' || d.kind === k).length;
  const list = shown.length === 0
    ? html`<p class="empty">${all.length === 0 ? 'No PDF has been made yet. Generate a tailored CV from an application and it will show here.' : 'No document of this kind.'}</p>`
    : html`<ul class="blist doc-list">${shown.map((d) => html`<li><span class="tag tag-neutral">${KIND[d.kind] ?? 'PDF'}</span><a href="${PATH}/${d.id}/pdf" target="_blank" rel="noopener noreferrer">${d.filename}</a> <span class="muted">${d.date || day(d.mtimeMs)}, ${size(d.size)}${d.reportId ? `, report ${d.reportId}` : ''}${d.design ? `, ${d.design}` : ''}</span></li>`)}</ul>`;
  return careerPage(PATH, {
    title: 'Documents',
    next: trackerStep(ctx),
    header: pageHeader({ title: 'Documents', sub: 'The CVs and cover letters you made' }),
    body: html`${tabs(TABS.map(([k, label]) => [k, label, count(k), k === 'all' ? PATH : `${PATH}?tab=${k}`]), tab)}${list}`,
  });
}
