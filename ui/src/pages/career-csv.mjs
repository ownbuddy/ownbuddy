// CSV download (/career/applications.csv): the rows the Pipeline query matches, all
// pages, with the formula guard. Contract: returns { status, body (string), filename }.
import { readTracker } from '../data/tracker.mjs';
import { readPipelineQuery, pipelineRows, csvRows, toCsv, CSV_HEADERS } from '../data/csv-export.mjs';
import { hasAnyPdf } from '../data/pdfs.mjs';

export async function render(ctx) {
  const rows = readTracker(ctx.dataDir) ?? [];
  const query = readPipelineQuery(ctx.query ?? new URLSearchParams(), rows);
  const hasPdf = (r) => hasAnyPdf(ctx.dataDir, r, rows);
  const found = pipelineRows(rows, query, { hasPdf: query.sort === 'pdf' ? hasPdf : undefined });
  return { status: 200, filename: 'my-jobs.csv', body: toCsv(CSV_HEADERS, csvRows(ctx.dataDir, found, rows)) };
}
