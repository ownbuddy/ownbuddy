// One click apply: the progress page /career/one-click/<id>. Seven steps in plain words, links to the report and PDFs,
// and the buttons the founder may need (Apply anyway, Skip, Yes same job, Try this step again, I submitted it).
// Everything from the posting, the form or Claude is shown as escaped data. The page never submits anything.
import { appLine } from '../look/words.mjs';
import { signInButton, isSignedOut, NOT_SIGNED_IN } from './sign-in-box.mjs';
import { join } from 'node:path';
import { app, html, raw, name, badge } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, notice } from '../components.mjs';
import { checkCard } from './one-click-check.mjs';
import { progressCard } from './one-click-progress.mjs';
import { csrfInput } from '../http.mjs';
import { createOneClickStore } from '../data/one-click-store.mjs';
import { findPdfs } from '../data/pdfs.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { here, sayHere } from '../phone/words.mjs';
import { ON_MAC_NOTE } from '../phone/draw.mjs';

const BACK = ['/career/one-click', app('Apply for me')];
// The pasted list this job was started from, if any: its page is where the founder goes back to (after signing in or submitting).
export function pasteListOf(ctx, jobId) {
  try {
    const list = (ctx.paste?.run?.store?.list() ?? []).find((l) => (l.items ?? []).some((it) => it.apply?.jobId === jobId));
    return list && RUN_ID_RE.test(String(list.id)) ? `/career/paste/${list.id}` : '';
  } catch { return ''; }
}
const GATE = 4.0;
// The seven steps of the spec, each made of the internal step keys (in order).
const STEPS = [
  { title: 'Read the posting', keys: ['employer', 'fetch'] },
  { title: 'Score it', keys: ['score'] },
  { title: app('Save the report and the tracker row'), keys: ['save'] },
  { title: 'Tailor the CV and make the PDF', keys: ['cv', 'cvSave'] },
  { title: 'Write the cover letter', keys: ['cover', 'coverSave'] },
  { title: 'Read the form and draft the answers', keys: ['read', 'draft', 'answers'] },
  { title: 'Check it, then fill the form in a new window', keys: ['check', 'fill'] },
];
const WORDS = { done: ['Done', 'good'], running: ['Running', 'neutral'], stopped: ['Stopped', 'bad'], waiting: ['Waiting for you', 'warn'], skipped: ['Skipped', 'neutral'], pending: ['Not yet', 'neutral'] };
const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
const list = (v, max = 12) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.slice(0, 200)).slice(0, max) : []);
const num = (v) => (Number.isInteger(v) && v > 0 && v < 1e6 ? v : null);

const act = (ctx, action, id, label, cls = 'btn-secondary', extra = {}) => html`<form method="post" action="/career/do/${action}" class="action-form inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="id" value="${id}">${Object.entries(extra).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit" class="btn ${cls}">${label}</button></form>`;

function loadJob(ctx) {
  try {
    const store = ctx.oneClick ?? createOneClickStore({ stateDir: join(ctx.dataDir, 'ui-state') });
    return store.get(str(ctx.params?.id, 80)) ?? null;
  } catch { return null; }
}

// One display row from its internal steps: the worst news wins.
function rowState(job, def) {
  const parts = def.keys.map((k) => job.steps?.[k] ?? { status: 'pending' });
  const has = (s) => parts.some((p) => p.status === s);
  let status = has('stopped') ? 'stopped' : has('waiting') ? 'waiting' : has('running') ? 'running'
    : parts.every((p) => p.status === 'done') ? 'done' : has('skipped') ? 'skipped'
      : parts.some((p) => ['done', 'skipped'].includes(p.status)) && job.status === 'running' ? 'running' : 'pending';
  const at = def.keys.find((k) => ['stopped', 'waiting'].includes(job.steps?.[k]?.status)) ?? def.keys.find((k) => job.steps?.[k]?.status === 'running') ?? def.keys.at(-1);
  const info = parts.map((p) => appLine(str(p.error || p.message || p.reason || p.note))).filter(Boolean);
  const runId = [...parts].reverse().map((p) => p.runId).find((r) => typeof r === 'string' && RUN_ID_RE.test(r));
  return { status, at, note: status === 'stopped' || status === 'waiting' ? info.at(-1) : info.join(' '), runId };
}

// The nearest titles on the employer site: { title, url } (a plain text title also works). Only https links are kept.
function nearestOf(v) {
  return (Array.isArray(v) ? v : []).slice(0, 5).map((t) => (typeof t === 'string' ? { title: t, url: '' } : { title: str(t?.title, 200), url: /^https:\/\/[^\s"<>]{1,500}$/.test(str(t?.url, 500)) ? str(t.url, 500) : '' })).filter((t) => t.title.trim());
}

function fillResult(ctx, job) {
  const id = job.steps?.fill?.runId;
  if (typeof id !== 'string' || !RUN_ID_RE.test(id) || typeof ctx.runs?.readFile !== 'function') return null;
  try { return JSON.parse(ctx.runs.readFile(id, 'result.json') ?? 'null'); } catch { return null; }
}

// The questions left empty: result.missing, each step's missing list, and the notes.
function leftEmpty(result) {
  if (!result || typeof result !== 'object') return [];
  const steps = Array.isArray(result.steps) ? result.steps : [];
  return [...new Set([...list(result.missing, 40), ...steps.flatMap((s) => list(s?.missing, 40)), ...list(result.notes, 20), ...steps.flatMap((s) => list(s?.notes, 20))])].slice(0, 40);
}

// Extra forms for a stopped or waiting step: what the founder can type, then the retry button.
function askForm(ctx, job, row, retryKey) {
  const ask = str(job.ask, 30);
  const f = (label, field, big) => html`<label>${label}${big ? html`<textarea name="${field}" rows="6" maxlength="20000"></textarea>` : html`<input type="text" name="${field}" maxlength="500">`}</label>`;
  const fields = ask === 'posting' ? f('Paste the posting text', 'posting', true)
    : ask === 'company-title' ? html`${f('Company', 'company')} ${f('Job title', 'title')} ${f('Or paste the employer link', 'url')}`
      : ask === 'form-url' ? f('Paste the address of the form itself', 'url') : '';
  const nearest = nearestOf(job.nearest).map((t) => html`<li>${t.url ? html`<a href="${t.url}" target="_blank" rel="noopener noreferrer">${t.title}</a>` : t.title}</li>`);
  return html`${nearest.length ? html`<p class="note">Nearest titles on the employer site:</p><ul>${nearest}</ul>` : ''}
<form method="post" action="/career/do/one-click-retry" class="action-form">${csrfInput(ctx.csrf)}<input type="hidden" name="id" value="${job.id}"><input type="hidden" name="step" value="${retryKey}">${fields}<button type="submit" class="btn btn-secondary">Try this step again</button>${row.runId ? html` <a href="/career/runs/${row.runId}">Open the run</a>` : ''}</form>`;
}

function stepExtras(ctx, job, i, row) {
  if (i === 1 && row.low) {
    return html`<p>${row.score === null ? 'The score is low or could not be read, so' : 'Below 4.0, so'} the job search rules advise against applying.</p>${list(job.reasons, 3).length ? html`<ul>${list(job.reasons, 3).map((r) => html`<li>${r}</li>`)}</ul>` : ''}
<div class="action-bar">${act(ctx, 'one-click-anyway', job.id, 'Apply anyway', 'btn-secondary')}${act(ctx, 'one-click-skip', job.id, 'Skip', 'btn-quiet')}</div>`;
  }
  if (i === 0 && job.ask === 'same' && job.status === 'waiting') {
    const link = str(job.employerUrl, 500);
    return html`<p>Is this the same job? ${job.sameTitle ? html`The employer lists "${str(job.sameTitle, 200)}".` : ''} ${link ? html`<a href="${link}" target="_blank" rel="noopener noreferrer">Look at the page</a>` : ''}</p>
<div class="action-bar">${act(ctx, 'one-click-same', job.id, 'Yes, same job', 'btn-secondary', { yes: '1' })}${act(ctx, 'one-click-same', job.id, 'No, stop', 'btn-quiet', { yes: '0' })}</div>`;
  }
  if (i === 5 && row.status === 'waiting' && job.ask === 'login') {
    return html`<p>This form needs you to sign in. ${sayHere('Sign in yourself in the window that opens.')} Ownbuddy never types or keeps a password.</p>${act(ctx, 'one-click-login', job.id, 'Open the form so I can sign in', 'btn-secondary')}`;
  }
  if (row.status === 'stopped' && !row.low) return askForm(ctx, job, row, row.at);
  return '';
}

// The cover letter is written while the CV is still made: its step says so instead of "Not yet".
function aheadRow(ctx, job, i, row) {
  if (i !== 4 || row.status !== 'pending') return row;
  const run = aheadOf(ctx, job);
  if (run?.status === 'running') return { ...row, status: 'running', note: job.status === 'running' ? 'Written at the same time as the CV.' : html`Still being written, and kept for when you try the CV again. <a href="/career/runs/${run.id}">Open it to stop it</a>` };
  return run?.status === 'done' ? { ...row, badge: ['Written', 'neutral'], note: 'It is checked and saved after the CV.' } : row;
}

function aheadOf(ctx, job) {
  if (!['running', 'stopped'].includes(job.status) || !job.ahead || job.ahead.report !== job.report) return null;
  try { return ctx.runs?.get(job.ahead.runId) ?? null; } catch { return null; } // an unknown run says nothing
}

// Only these steps ask Claude. The words "sign in" of any other step are about the employer's site.
const ASKS_CLAUDE = new Set(['score', 'cv', 'cover', 'draft']);
const SIGN_IN_WINDOW = 'Sign in yourself in the window that opened, then go to the form there. Ownbuddy goes on by itself when it sees the form.';

function stepItem(ctx, job, def, i, links) {
  const row = aheadRow(ctx, job, i, rowState(job, def));
  const score = typeof job.score === 'number' ? job.score : null;
  const low = i === 1 && (job.gate === 'low' || (job.gate === 'pending' && job.status === 'waiting' && score !== null && score < GATE)) && job.status !== 'skipped';
  const ended = { skipped: 'skipped', stopped: 'stopped' }[job.status];
  const state = low && row.status !== 'running' ? (job.status === 'waiting' ? 'waiting' : 'stopped')
    : row.status === 'waiting' && ended ? ended : row.status;
  const [word, kind] = row.badge ?? WORDS[state] ?? WORDS.pending;
  const title = i === 1 && score !== null ? `Score it: ${score.toFixed(1)} out of 5`
    : i === 2 && state === 'done' && num(job.report) && num(job.n) ? `Saved report ${job.report} and tracker row #${job.n}`
      : i === 3 && state === 'done' ? 'Tailored CV PDF' : i === 4 && state === 'skipped' ? 'Cover letter' : i === 5 && state === 'done' ? 'Read the form and drafted the answers' : def.title;
  const link = i === 2 ? links.report : i === 3 ? links.cv : i === 4 ? links.cover : '';
  const atWindow = i === 6 && job.loginRun && job.steps?.fill?.runId === job.loginRun && state === 'running' && !['running', 'done'].includes(job.steps?.draft?.status);
  const note = low && ['stopped', 'waiting'].includes(state) ? '' : atWindow ? SIGN_IN_WINDOW : row.note;
  return html`<li class="run-step step-${state}">${badge(word, kind)} <strong>${title}</strong> ${link}
${ASKS_CLAUDE.has(row.at) && isSignedOut(note) ? html`<p class="note">${here(NOT_SIGNED_IN)}</p>${signInButton(ctx)}` : note ? html`<p class="note">${here(note)}</p>` : ''}${stepExtras(ctx, job, i, { ...row, status: state, low, score })}</li>`;
}

function fillCard(ctx, job, result) {
  const empty = leftEmpty(result);
  return html`<section class="card"><h2>${ctx.phone ? 'The form is open on your Mac. Check it there, then click Submit yourself.' : app('Check the form in the open window, then click Submit yourself.')}</h2>
<p>Ownbuddy never clicks Submit. Look at every answer first. You press Submit ${ctx.phone ? 'on your Mac' : app('in the window')}.</p>
${empty.length ? html`<p>Left empty for you:</p><ul>${empty.map((q) => html`<li>${q}</li>`)}</ul>` : ''}
${ctx.phone ? '' : html`<p class="note">Closed the window by mistake? ${act(ctx, 'one-click-refill', job.id, 'Open and fill again', 'btn-secondary')}</p>`}
<form method="post" action="/career/do/status" class="action-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${job.n}"><input type="hidden" name="status" value="Applied"><input type="hidden" name="back" value="${pasteListOf(ctx, job.id) || `/career/one-click/${job.id}`}"><button type="submit" class="btn btn-primary">I submitted it</button></form></section>`;
}

// Warnings of the job itself and of the runs it started (the posting check puts its notes on the run).
function warningsOf(ctx, job) {
  const out = list(job.warnings, 10);
  for (const k of ['fetch', 'score']) {
    const id = job.steps?.[k]?.runId;
    if (typeof id !== 'string' || !RUN_ID_RE.test(id) || typeof ctx.runs?.get !== 'function') continue;
    try { out.push(...list(ctx.runs.get(id)?.warnings, 10)); } catch { /* a missing run has no warnings */ }
  }
  return [...new Set(out)].slice(0, 10);
}

const linkTo = (href, label) => html`<a href="${href}">${label}</a>`;

export async function render(ctx) {
  const job = loadJob(ctx);
  if (!job) {
    return careerPage('/career/one-click', { title: app('Apply for me'), header: pageHeader({ title: app('Apply for me'), back: BACK }), body: html`<p class="empty">This job is not known. It may have been removed.</p>` });
  }
  const fromList = pasteListOf(ctx, job.id);
  const back = fromList ? [fromList, 'Your pasted list'] : BACK;
  const n = num(job.n);
  const pdfs = n ? findPdfs(ctx.dataDir, num(job.report) ?? n) : { cv: null, cover: null };
  const links = {
    report: n ? linkTo(`/career/applications/${n}`, 'Report') : '',
    cv: n && pdfs.cv ? html`${linkTo(`/career/applications/${n}/pdf/cv`, 'CV PDF')} · ${linkTo(`/career/applications/${n}/cv-studio`, 'Review and change it in CV Studio')}` : '',
    cover: n && pdfs.cover ? linkTo(`/career/applications/${n}/pdf/cover`, 'Cover letter') : '',
  };
  const fillStep = job.steps?.fill ?? {};
  const result = fillStep.status === 'running' || job.status === 'filled' ? fillResult(ctx, job) : null;
  const filled = job.status === 'filled' || (fillStep.status === 'running' && result && n);
  const active = job.status === 'running' || job.status === 'waiting';
  const anyRunning = Object.values(job.steps ?? {}).some((s) => s?.status === 'running') || aheadOf(ctx, job)?.status === 'running';
  const refresh = job.status === 'running' || anyRunning ? (filled ? 10 : 3) : 0;
  const nowAt = STEPS.findIndex((def) => def.keys.some((k) => job.steps?.[k]?.status === 'running'));
  const url = str(job.employerUrl || job.url, 500);
  const label = [job.company, job.title].filter((x) => str(x)).map((x) => name(str(x, 200)));
  const sub = job.status === 'done' ? 'Marked as Applied. Well done.' : job.status === 'skipped' ? 'Skipped. Nothing was filled.' : job.status === 'stopped' ? 'Stopped. Earlier results are kept.' : 'Ownbuddy works through these steps. You check the form and click Submit yourself.';
  return careerPage('/career/one-click', {
    title: app('Apply for me'),
    header: pageHeader({ title: html`Apply for me${label.length ? html`: ${label[0]}${label[1] ? html`, ${label[1]}` : ''}` : ''}`, back, sub, actions: active ? act(ctx, 'one-click-stop', job.id, 'Stop', 'btn-danger') : undefined }),
    body: html`${refresh === 10 ? raw('<meta http-equiv="refresh" content="10">') : refresh === 3 ? raw('<meta http-equiv="refresh" content="3">') : ''}
${/^https:\/\/[^\s"<>]+$/.test(url) ? html`<p class="note"><a class="private" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a> (opens in a new tab)</p>` : url ? html`<p class="note private">${url}</p>` : ''}
${warningsOf(ctx, job).map((w) => notice(html`<strong>Warning:</strong> ${w}`))}
${job.status === 'running' ? progressCard(ctx, job, { index: nowAt, total: STEPS.length, title: STEPS[nowAt]?.title }) : ''}
<section class="card"><ol class="run-steps">${STEPS.map((def, i) => stepItem(ctx, job, def, i, links))}</ol>${ctx.phone && (filled || ['waiting', 'stopped'].includes(job.status)) ? ON_MAC_NOTE : ''}</section>
${job.ask === 'check' && job.status === 'waiting' ? checkCard(ctx, { ...job, check: (typeof ctx.oneClick?.checkView === 'function' ? ctx.oneClick.checkView(job.id) : null) ?? job.check }, links, act) : ''}
${filled ? fillCard(ctx, job, result) : ''}
${job.status === 'done' ? html`<section class="card"><p>${badge('Applied', 'good')} The tracker row is marked Applied.</p></section>` : ''}
<p class="note">${linkTo('/career/apply-helper', app('Form helper'))}${ctx.phone ? '' : app(': fill a form you already have.')}</p>`,
  });
}
