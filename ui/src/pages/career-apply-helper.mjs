// Form helper page: read an application form, see it in plain words, draft and edit answers, fill the real form in Chrome.
// The helper types only. It never sends the application: you do that yourself, then mark the row Applied here.
// ?n=<application number> or ?url=<https address>.
import { appLine } from '../look/words.mjs';
import { app, html, name, empty } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, buttonLink } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { ON_MAC_NOTE } from '../phone/draw.mjs';
import { readTracker } from '../data/tracker.mjs';
import { postingUrl } from '../data/posting-url.mjs';
import { applyUrl, answersKey, answersName, NUM } from '../run/run-kinds/apply-shared.mjs';

const PATH = '/career/apply-helper';
const MAX_SHOWN = 120;
const TYPE_WORDS = { text: 'Short text', textarea: 'Long text', email: 'Email address', tel: 'Phone number', url: 'Web address', number: 'Number', date: 'Date', checkbox: 'Tick box', file: 'File upload', select: 'Choose from a list', radio: 'Choose one' };
const note = (t) => html`<p class="note" role="status">${t}</p>`;
const card = (n, title, inner) => html`<section class="card apply-card"><h2><span class="step">${n}</span> ${title}</h2>${inner}</section>`;

const runForm = (ctx, kind, params, label, { primary = false } = {}) => html`<form method="post" action="/career/do/run-start" class="action-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="${kind}">${Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit" class="btn ${primary ? 'btn-primary' : 'btn-secondary'}">${label}</button></form>`;

const same = (r, t) => (t.n ? String(r.params?.n ?? '') === String(t.n) : r.params?.url === t.url);
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };

function formCard(form) {
  if (!form) return note('The form has not been read yet.');
  const fields = (Array.isArray(form.fields) ? form.fields : []).slice(0, MAX_SHOWN);
  const skipped = Array.isArray(form.skipped) ? form.skipped.slice(0, 20) : [];
  if (!fields.length && !skipped.length) return note('No form fields were found on that page. The page may need a sign in, or the form may open behind a button. You can open the page yourself and paste the form link here.');
  return html`<ul class="plain-list">${fields.map((f) => html`<li><strong>${f.label || 'Untitled field'}</strong>${f.required ? html` <span class="tag">required</span>` : ''} <span class="note">${TYPE_WORDS[f.type] || 'Short text'}${Array.isArray(f.options) && f.options.length ? `: ${f.options.slice(0, 12).join(', ')}` : ''}</span></li>`)}${skipped.map((s) => html`<li><strong>${s.label || 'Password'}</strong> <span class="tag">You fill this one</span> <span class="note">The helper never types passwords.</span></li>`)}</ul>${Array.isArray(form.notes) && form.notes.length ? note(form.notes.slice(0, 3).join(' ')) : ''}`;
}

function answersCard(ctx, t, form, saved) {
  const fields = (Array.isArray(form?.fields) ? form.fields : []).filter((f) => f.type !== 'file').slice(0, MAX_SHOWN);
  if (!fields.length) return note('Read the form first. Then the questions show up here for you to answer.');
  const rows = fields.map((f, i) => {
    const label = f.label || 'Untitled field';
    const value = saved && typeof saved[label] === 'string' ? saved[label] : '';
    const input = f.type === 'textarea' || value.length > 80
      ? html`<textarea name="val${i}" rows="4" maxlength="4000">${value}</textarea>`
      : html`<input type="text" name="val${i}" value="${value}" maxlength="4000">`;
    const hint = Array.isArray(f.options) && f.options.length ? html`<span class="note">One of: ${f.options.slice(0, 12).join(', ')}</span>` : '';
    return html`<label class="field"><span>${label}${f.required ? ' *' : ''}</span><input type="hidden" name="lab${i}" value="${label}">${input}${hint}</label>`;
  });
  return html`<form method="post" action="/career/draft/apply-helper" class="action-form">${csrfInput(ctx.csrf)}<input type="hidden" name="op" value="save"><input type="hidden" name="n" value="${t.n}"><input type="hidden" name="url" value="${t.url}">${rows}<button type="submit" class="btn btn-secondary">Save answers</button></form>`;
}

export async function render(ctx) {
  const q = ctx.query ?? new URLSearchParams();
  const nRaw = (q.get('n') ?? '').trim();
  const pasted = (q.get('url') ?? '').trim();
  const rows = readTracker(ctx.dataDir) ?? [];
  const row = NUM.test(nRaw) ? rows.find((r) => r.num === Number(nRaw) && !r.dup) : null;
  const url = (row ? postingUrl(ctx.dataDir, row) : '') || applyUrl(pasted) || '';
  const t = { n: row ? String(row.num) : '', url };
  const header = pageHeader({ title: app('Form helper'), sub: row ? html`#${row.num} ${name(row.company)} · ${name(row.role)}` : 'Fill an application form for you. It never sends it.', back: row ? [`/career/applications/${row.num}`, `#${row.num} ${row.company}`] : undefined });
  const lead = note('The helper types your answers into the real form and stops. You check everything and press send yourself. It never types a password.');
  const entry = html`<form method="get" action="${PATH}" class="action-form"><label class="field"><span>Application link (starts with https)</span><input type="url" name="url" value="${url}" maxlength="2000" required></label>${row ? html`<input type="hidden" name="n" value="${row.num}">` : ''}<button type="submit" class="btn btn-secondary">Use this link</button></form>`;
  if (nRaw && !row) return careerPage(PATH, { title: app('Form helper'), header, body: html`${lead}${note('There is no application with that number.')}${entry}` });
  if (pasted && !row && !url) return careerPage(PATH, { title: app('Form helper'), header, body: html`${lead}${note('That link is not allowed. It must be a web address that starts with https and has no sign in part.')}${entry}` });
  if (!url && row) return careerPage(PATH, { title: app('Form helper'), header, body: html`${lead}${empty('No link saved for this job. If you have the link of the application form, paste it below.')}${card(1, 'Application link', entry)}` });
  if (!url) return careerPage(PATH, { title: app('Form helper'), header, body: html`${lead}${empty(app('No application form has been read yet. Paste an application link below, or open the form helper from an application.'))}${card(1, 'Application link', entry)}` });

  const runs = ctx.runs?.list() ?? [];
  const mine = runs.filter((r) => r.kind.startsWith('apply-') && same(r, t));
  const read = mine.find((r) => r.kind === 'apply-read' && r.status === 'done');
  const form = read ? parse(ctx.runs.readFile(read.id, 'form.json')) : null;
  const prefill = read ? mine.find((r) => r.kind === 'apply-prefill' && r.status === 'done' && r.params?.formRun === read.id) : null;
  const drafted = prefill ? parse(ctx.runs.readFile(prefill.id, 'answers.json')) : null;
  const key = answersKey(t);
  const saved = parse(ctx.state?.readText(answersName(key)) ?? 'null');
  const hasSaved = saved && typeof saved === 'object' && Object.keys(saved).length > 0;
  const base = { url, n: t.n };
  const active = mine.filter((r) => r.status === 'queued' || r.status === 'running');

  const review = prefill ? parse(ctx.runs.readFile(prefill.id, 'review.json')) : null;
  const reviewNote = review && typeof review === 'object' ? Object.entries(review).slice(0, 10) : [];
  const useDraft = drafted && typeof drafted === 'object' && Object.keys(drafted).length
    ? html`${reviewNote.length ? html`<p class="warning">Check these drafted answers before you use them: ${reviewNote.map(([k, why]) => html`<br>"${k}" is ${why}.`)}</p>` : ''}<form method="post" action="/career/draft/apply-helper" class="action-form">${csrfInput(ctx.csrf)}<input type="hidden" name="op" value="use-run"><input type="hidden" name="runId" value="${prefill.id}"><input type="hidden" name="n" value="${t.n}"><input type="hidden" name="url" value="${url}"><button type="submit" class="btn btn-secondary">Use the ${Object.keys(drafted).length} drafted answers</button></form>`
    : '';
  const step4 = html`<p>Chrome opens on this computer, your answers are typed in and your CV is uploaded if one is ready. The site may save them. Nothing is submitted. The window stays open for you. Close the window when you are done.</p>${hasSaved ? html`<div class="apply-bar">${runForm(ctx, 'apply-fill', base, 'Fill the real form in Chrome', { primary: true })}${runForm(ctx, 'apply-drive', base, 'Go through the steps for me')}</div>` : note('Save your answers first.')}`;
  const markApplied = row && !['applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected'].includes(String(row.status ?? '').toLowerCase())
    ? html`<form method="post" action="/career/do/status" class="action-form apply-bar">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="status" value="Applied"><input type="hidden" name="back" value="/career/applications/${row.num}"><button type="submit" class="btn btn-primary">I sent it, mark Applied</button></form>`
    : '';
  const recent = mine.slice(0, 5);
  // Reading the form, drafting with Claude and filling it happen on the Mac. A phone edits what was read there.
  const answers = html`${form ? runForm(ctx, 'apply-prefill', { ...base, formRun: read.id }, 'Draft answers with Claude') : ''}${useDraft}${answersCard(ctx, t, form, saved)}`;
  const body = html`${lead}
${card(1, 'Application link', html`<p><code>${url}</code></p>${entry}${buttonLink(url, 'Open the page', { newTab: true })} ${runForm(ctx, 'apply-read', base, read ? 'Read the form again' : 'Read the form', { primary: !read })}${active.length ? note(`A run is in progress. ${'See the Runs page.'}`) : ''}`)}
${card(2, 'The form', html`${formCard(form)}${ctx.phone && !form ? ON_MAC_NOTE : ''}`)}
${ctx.phone && !form ? '' : html`${card(3, 'Your answers', answers)}
${card(4, 'Fill the form', ctx.phone ? ON_MAC_NOTE : step4)}`}
${markApplied ? card(ctx.phone && !form ? 3 : 5, 'After you send it', markApplied) : ''}
${recent.length ? card(ctx.phone && !form ? (markApplied ? 4 : 3) : markApplied ? 6 : 5, 'Recent runs', html`<ul class="plain-list">${recent.map((r) => html`<li><a href="/career/runs/${r.id}">${r.label || r.kind}</a> <span class="note">${r.status}</span></li>`)}</ul>`) : ''}`;
  return careerPage(PATH, { title: row ? appLine(`Form helper: ${row.company}`) : app('Form helper'), header, body, path: row ? `${PATH}?n=${row.num}` : PATH });
}
