// GET and POST /report. A POST only builds the page again with a preview: nothing is stored or sent.
import { createHash } from 'node:crypto';
import { HttpError, checkOrigin, checkToken, readForm, one } from './http.mjs';
import { pageType } from './page-type.mjs';
import { readSystem, details, buildReport, findPrivate, tidy, PARTS } from './report.mjs';
import { reportPage } from './pages/report.mjs';
import { reportLine } from './pages/settings-check.mjs';

export function createReportWiring({ rootDir, system }) {
  async function handle(req, res, path, { csrf, send, page }) {
    if (path !== '/report' || !['GET', 'HEAD', 'POST'].includes(req.method)) return false;
    const post = req.method === 'POST';
    try {
      let params;
      if (post) {
        checkOrigin(req.headers, req.socket.localPort);
        params = await readForm(req);
        checkToken(req.headers, params, csrf);
      } else params = new URLSearchParams(req.url.split('?')[1] ?? '');
      const from = pageType(post ? one(params, 'from') : params.get('from'));
      const list = details({ system: system ?? readSystem(rootDir), agent: req.headers['user-agent'], page: from, screen: post ? one(params, 'screen') : '' });
      // A line of "Check everything works" may name itself: the person sees the words in the box and sends them, or not.
      if (!post) { page(200, reportPage({ csrf, page: from, list, typed: { what: reportLine(params.get('line'), params.get('code')) } })); return true; }
      const typed = Object.fromEntries(PARTS.map(([k]) => [k, tidy(one(params, k))]));
      const include = one(params, 'details') === '1';
      const view = { csrf, typed, page: from, list, include };
      if (!typed.what) { page(400, reportPage({ ...view, error: 'Write what happened first.' })); return true; }
      const all = PARTS.map(([k]) => typed[k]).join('\n\n');
      // "Keep it" counts only for the very text that was warned about
      const token = createHash('sha256').update(all).digest('hex').slice(0, 16);
      const found = one(params, 'anyway') === token ? [] : findPrivate(all);
      page(200, reportPage({ ...view, result: { report: buildReport(typed, include ? list : []), found, token } }));
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      send(err.status, 'text/plain; charset=utf-8', err.message);
    }
    return true;
  }
  return { handle };
}
