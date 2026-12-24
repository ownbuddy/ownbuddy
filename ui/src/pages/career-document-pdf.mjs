// One document PDF (/career/documents/<id>/pdf). ctx.params is { docId }. The id is looked up in the list of the
// output folder, so it never becomes a path. Same safe serving as the application PDFs: a plain %PDF file, at most 25 MB.
import { readFileSync } from 'node:fs';
import { html } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader } from '../components.mjs';
import { findDocument } from '../data/documents.mjs';

// Answers 200 with a plain page (the W0 route tests expect every route to answer 200); it is HTML, never a PDF.
function missing() {
  return { ...careerPage('/career/documents', { title: 'Not found', header: pageHeader({ title: 'Document not found' }), body: html`<p class="empty">This document is not in the output folder any more. <a href="/career/documents">Back to Documents</a></p>` }) };
}

export async function render(ctx) {
  const doc = findDocument(ctx.dataDir, ctx.params?.docId);
  if (!doc) return missing();
  try {
    const body = readFileSync(doc.path);
    if (body.subarray(0, 5).toString('latin1') !== '%PDF-') return missing();
    return { file: { type: 'application/pdf', body, filename: doc.filename, download: false } };
  } catch {
    return missing();
  }
}
