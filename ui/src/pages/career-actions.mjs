// The result page of one action (/career/actions/<id>). The list of changes is the History page.
import { placeFor } from './confirm.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { html, details } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { localTime } from '../time.mjs';
import { careerFile } from '../files.mjs';
import { parseYaml } from '../data/tiny-yaml.mjs';
import { readTracker } from '../data/tracker.mjs';
import { scoreNeeds } from '../data/score-ready.mjs';
import { statusUndoValid } from '../actions/undo-rule.mjs';
import { placeWord, shownPlan, appLine } from '../look/words.mjs';
import { BACK } from '../actions/registry.mjs';
import { readInbox } from '../data/inbox.mjs';
import { needsPortals } from './portals-start.mjs';

// The way back to the page the change came from. Only these pages, so a hand-edited log can never send anyone elsewhere.
const BACK_NAMES = { '/getting-ready': 'Getting ready', '/career/design': 'Design', '/career/scan': 'Find jobs', '/career/scan?tab=companies': 'Find jobs', '/career/portals': 'Portals' };
const LETTER_PAGE = /^\/career\/applications\/\d{1,6}\/cover-draft$/;
const backLink = (entry, name) => (LETTER_PAGE.test(entry.back ?? '') ? html`<a href="${entry.back}">Back to your letter</a> · ` : Object.hasOwn(BACK_NAMES, entry.back ?? '') ? html`<a href="${entry.back}">Back to ${name(BACK_NAMES[entry.back])}</a> · ` : '');

// The new look's way back names every page a change can come from (the same list the plan was checked against).
const PAGE_NAMES = [
  [/^\/getting-ready$/, 'Getting ready'], [/^\/career$/, 'Next up'], [/^\/career\/applications$/, 'My jobs'], [/^\/career\/applications\/\d+\/cover-draft$/, 'your letter'],
  [/^\/career\/applications\/\d+\//, 'the job tool'], [/^\/career\/applications\/\d+$/, 'the job'], [/^\/career\/inbox/, 'Fresh for you'], [/^\/career\/follow-ups/, 'Check-ins'],
  [/^\/career\/history/, 'What changed'], [/^\/career\/scan/, 'Find jobs'], [/^\/career\/runs/, 'Tasks'], [/^\/career\/settings/, 'Settings'], [/^\/career\/cv$/, 'My CV'],
  [/^\/career\/design/, 'Look'], [/^\/career\/analytics/, 'Insights'], [/^\/career\/portals/, 'Job sites'], [/^\/career\/documents/, 'Files'], [/^\/career\/assistant/, 'Ask'],
  [/^\/career\/apply-helper/, 'Draft form answers'], [/^\/career\/one-click/, 'Fill forms for me'], [/^\/career\/paste/, 'your pasted list'],
];
const oneJob = (entry) => {
  const rows = entry.args?.rows;
  return entry.change?.num ?? (Array.isArray(rows) && rows.length === 1 ? rows[0].num : entry.args?.row?.num ?? null);
};
function wayBack(entry, dataDir) {
  const timer = /^schedule(?:-remove)?$/.test(String(entry.args?.what ?? '')); // the automatic searches live on a tab, which a stored address leaves out
  const back = timer ? '/career/scan?tab=scheduled' : typeof entry.back === 'string' && BACK.test(entry.back) ? entry.back : '/career/applications';
  const name = PAGE_NAMES.find(([re]) => re.test(back))?.[1] ?? 'My jobs';
  const num = oneJob(entry);
  const job = Number.isInteger(num) && back !== `/career/applications/${num}` && (readTracker(dataDir) ?? []).some((r) => r.num === num && !r.dup);
  return html`<p class="rp-back"><a class="btn btn-primary" href="${back}">Back to ${name}</a>${job ? html` <a class="btn btn-quiet" href="/career/applications/${num}">Open the job</a>` : ''}</p>`;
}

// What the new look says a logged change was, built again from what was stored; null keeps the stored sentence.
export function shownEntry(entry, dataDir, today) {
  if (/^inbox-(skip|restore)$/.test(entry.action)) {
    let item = null;
    try { item = readInbox(dataDir, today).items?.find((i) => i.url === entry.args?.url) ?? null; } catch { /* no title to show */ }
    return shownPlan(entry.action, item ?? {}).sentence;
  }
  return shownPlan(entry.action, entry.args)?.sentence ?? null;
}

// A new job boards list is searched next: the same confirm page as on Find jobs.
const searchList = (ctx) => html`<form method="post" action="/career/do/run-start">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="scan-companies"><input type="hidden" name="back" value="/career/scan"><button type="submit" class="btn btn-primary">Search these companies</button></form>`;

// While the first setup is not finished, a saved step leads on to the next one.
function setupNext(ctx) {
  const step = (href, words) => html`<p><a class="btn btn-primary" href="${href}">Next step: ${words}</a></p>`;
  const need = scoreNeeds(ctx.dataDir);
  if (need === 'cv') return step('/career/cv', 'add your CV');
  if (need === 'profile') return step('/getting-ready', 'Getting ready');
  // People who already have jobs in the app see no new button.
  if (need === 'roles') return (readTracker(ctx.dataDir) ?? []).length ? '' : step('/getting-ready#targets', 'say which roles you want');
  return careerFile(ctx.dataDir, 'applications.md') ? '' : step('/career?paste=1#one-click-text', 'score your first job');
}

// A scored job that was just saved opens with one click. The script answers with the report number (num, or report for a CV or letter), and the Pipeline
// row may have another number, so the row is looked up by its report.
export function savedJob(entry, dataDir) {
  if (entry.action !== 'run-apply') return '';
  let num = '';
  try { const d = JSON.parse(entry.output || ''); num = String(d.num ?? d.report ?? ''); } catch { return ''; }
  if (!/^\d{1,6}$/.test(num)) return '';
  const row = (readTracker(dataDir) ?? []).find((r) => r.reportNum === Number(num) && r.num !== null && !r.dup);
  return row ? html`<p><a class="btn btn-primary" href="/career/applications/${row.num}">Open the job</a></p>` : '';
}

// The profile and the CV are separate files. After a new city is saved, say so when the CV does not name it. The CV is never changed here.
export function cityNote(entry, dataDir) {
  const fields = entry.args?.fields;
  if (entry.action !== 'profile-set' || !entry.ok || !Array.isArray(fields) || !(fields.includes('city') || fields.includes('location'))) return '';
  let city = '';
  let cv = null;
  try {
    const profile = parseYaml(String(careerFile(dataDir, 'config/profile.yml') ?? '').split(/\r?\n/));
    const own = fields.includes('city') ? profile?.location?.city : profile?.candidate?.location;
    city = String(own ?? '').split(',')[0].trim();
    cv = careerFile(dataDir, 'cv.md');
  } catch { return ''; }
  if (!city || !cv || cv.trim().split(/\n##? (?!#)/)[0].slice(0, 1500).toLowerCase().includes(city.toLowerCase())) return '';
  return html`<p>The top of your CV does not mention ${city} yet. <a href="/career/cv">Open your CV</a> to change it.</p>`;
}

// A design choice is kept in the profile, so a new person had to save the profile first. This leads on to the designs until one is chosen.
export function designNext(entry, dataDir) {
  if (entry.action !== 'profile-set' || !entry.ok) return '';
  let cv;
  try { cv = parseYaml(String(careerFile(dataDir, 'config/profile.yml') ?? '').split(/\r?\n/))?.cv; } catch { return ''; }
  return cv?.template ? '' : html`<p><a href="/career/design">Choose how your CV looks</a></p>`;
}

const when = (iso) => localTime(String(iso || ''));

function undoForm(entry, ctx) {
  const csrf = ctx.csrf;
  if (!entry.undo) return '';
  const isStatus = entry.undo.action === 'status-undo';
  // A status Undo is offered only while the shared rule says it still holds. Other undos are checked when pressed.
  if (isStatus && !statusUndoValid(entry, ctx.dataDir, ctx.state)) return '';
  const fields = [...Object.entries(entry.undo.fields || {}), ...(isStatus ? [['entry', entry.id]] : [])];
  const label = ctx.look === 'route' && entry.undo.action === 'inbox-restore' ? 'Show this job again' : entry.undo.label || 'Undo';
  return html`<form method="post" action="/career/do/${entry.undo.action}">${csrfInput(csrf)}${fields.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit">${label}</button></form>`;
}

export async function render(ctx) {
  // The state folder is made by the first confirmed action, never by looking at this page.
  const has = ctx.state && existsSync(join(ctx.dataDir, 'ui-state'));
  const logId = ctx.params?.logId;
  const entry = logId ? (ctx.state?.memoryEntry?.(logId) || (has ? ctx.state.getLogEntry(logId) : null)) : null;
  if (!entry) {
    return { status: 404, ...careerPage('/career/history', { title: 'Not found', header: pageHeader({ title: 'Not found', back: ['/career/history', 'History'] }), body: html`<p class="empty">There is no such action entry.</p>` }) };
  }
  // The new look shows its own words. A status line is built again from what was stored; the log itself is not touched.
  const route = ctx.look === 'route';
  const name = route ? placeWord : (n) => n;
  let summary = String(entry.summary ?? '');
  const sentence = route ? shownEntry(entry, ctx.dataDir, ctx.today) : null;
  if (sentence && summary.startsWith(`Done. ${entry.sentence}`)) summary = `Done. ${sentence}${summary.slice(`Done. ${entry.sentence}`.length)}`;
  else summary = appLine(summary);
  const jobs = route ? placeWord('Pipeline') : 'the Pipeline';
  const page = careerPage('/career/history', {
    title: 'Action result',
    header: pageHeader({ title: entry.ok ? 'Done' : 'This did not work', back: ['/career/history', name('History')] }),
    body: html`<section class="card confirm">
        <p>${plainFiles(summary.replace(/^Done\. /, 'You confirmed: '))}</p>
        <p class="note">${when(entry.time)}</p>
        ${entry.action === 'delete' && entry.ok ? html`<p>The application was deleted. A copy of the tracker from before is kept, and only the last copy is kept. <a href="/career/applications">Back to ${jobs}</a></p>` : ''}
        ${String(entry.action).startsWith('cover-pdf') && entry.ok && LETTER_PAGE.test(entry.back ?? '') ? html`<p><a class="btn btn-primary" href="${entry.back.replace('/cover-draft', '')}">Open the job to see the PDF</a></p>` : ''}
        ${entry.ok && entry.change?.to === 'Interview' ? html`<p><a href="/career/applications/${entry.change.num}#interview-date">Add the interview date</a></p>` : ''}
        ${cityNote(entry, ctx.dataDir)}
        ${designNext(entry, ctx.dataDir)}
        ${undoForm(entry, ctx)}
        ${details('Technical details', html`<p class="note private">${String(entry.sentence ?? '').replace(/\.+$/, '')}. Exit code: ${entry.exit ?? 'none'}.</p><pre>${(entry.tech || []).join('\n')}</pre><pre>${entry.output || ''}</pre>`)}
        ${entry.ok ? (entry.action === 'portals-start' && !needsPortals(ctx.dataDir) ? searchList(ctx) : savedJob(entry, ctx.dataDir) || setupNext(ctx)) : ''}
        ${route ? html`${wayBack(entry, ctx.dataDir)}<p><a href="/career/history">${name('History')}</a> · <a href="/career/applications">${name('Pipeline')}</a></p>` : html`<p>${backLink(entry, name)}<a href="/career/history">${name('History')}</a> · <a href="/career/applications">${name('Pipeline')}</a></p>`}</section>`,
  });
  // The new look lights the place the change belongs to, not History (which is under Insights).
  return route ? { ...page, lights: placeFor(entry) } : page;
}
