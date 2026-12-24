// GET /career/design/<name>/picture.png and /example.pdf. Refusals happen before any drawing. The headers stay the app's own;
// the PDF gets the existing PDF headers. Returns { status, type, body, extra }.
import { readFileSync } from 'node:fs';
import { HttpError, checkOrigin } from './http.mjs';
import { PDF_CSP } from './routes.mjs';
import { lookFromQuery } from './data/design.mjs';

const TEXT = 'text/plain; charset=utf-8';
const refuse = (status, body) => ({ status, type: TEXT, body });

// A page of another site must not start the browser. A request with no site headers at all (a command line tool) is not a browser page.
export function sameSite(headers, port) {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin' || site === 'none';
  if (headers.origin !== undefined) { try { checkOrigin(headers, port); } catch (e) { if (e instanceof HttpError) return false; throw e; } }
  const ref = headers.referer;
  return !ref || ref.startsWith(`http://localhost:${port}/`) || ref.startsWith(`http://127.0.0.1:${port}/`);
}

export async function serveDesignFile({ headers, port, query, name, file, service }) {
  if (!sameSite(headers, port)) return refuse(403, 'Forbidden');
  const state = await service.read();
  if (!state.ok) return refuse(503, 'The design settings could not be read.');
  const card = state.cards.find((c) => c.name === name);
  if (!card) return refuse(404, 'Not found');
  const asked = lookFromQuery(query, state.hasPhoto);
  if (asked.error) return refuse(400, 'Bad request');
  const isPng = file === 'picture.png';
  const shipped = isPng && !asked.any && !card.own ? service.shippedPicture(name) : null;
  if (shipped) return { status: 200, type: 'image/png', body: shipped };
  if (!state.browser) return refuse(503, 'New pictures cannot be made right now.');
  const drawn = await service.draw(name, asked.look);
  if (!drawn.ok) return refuse(503, drawn.code === 'busy' ? drawn.message : 'The picture could not be made.');
  let body;
  try { body = readFileSync(isPng ? drawn.picture : drawn.pdf); } catch { return refuse(503, 'The picture could not be made.'); }
  if (isPng) return { status: 200, type: 'image/png', body };
  return { status: 200, type: 'application/pdf', body, extra: { 'Content-Disposition': `inline; filename="example-${name}.pdf"`, 'Content-Security-Policy': PDF_CSP } };
}
