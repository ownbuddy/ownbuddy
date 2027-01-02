// Run detail page: status, steps, output as Markdown, the proposal card, Cancel. Refreshes every 3 seconds only while queued or running.
import { DOING, isWriting } from './one-click-progress.mjs';
import { appLine } from '../look/words.mjs';
import { titleOf } from '../data/asks.mjs';
import { signInButton, signInBox } from './sign-in-box.mjs';
import { app, html, raw, details, badge } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { renderMarkdown } from '../md.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { cvPayloadText } from '../data/cv-payload-text.mjs';
import { parseCvJsonEnvelope } from '../run/envelopes.mjs';
import { formatRunCostEstimate } from '../run/cost.mjs';
import { runErrorHint } from '../run/stream.mjs';
import { localTime } from '../time.mjs';
import { statusBadge, STATUS_WORDS } from './career-runs.mjs';
import { resultHref } from './task-card.mjs';
import { reportHref } from '../page-type.mjs';
import { letterLink } from '../data/cover-letter.mjs';
import { plainName } from '../run/file-names.mjs';
import { aiOfRun } from '../ai-words.mjs';
import { retryParts } from './named-ai.mjs';
import { here, taskName } from '../phone/words.mjs';

const BACK = ['/career/runs', app('Runs')];
// The CV block of a tailored CV run, with a code fence around it if there is one.
const CV_BLOCK = /(?:^```[a-z]*\n)?^<<cv-json>>[ \t]*$[\s\S]*?^<<\/cv-json>>[ \t]*$(?:\n```[ \t]*$)?/m;
// Claude marks the parts of its answer for the app, such as <<cv:start>> or <<cv:seed>>{...}. People never need to see those lines.
export const withoutMarkers = (t) => String(t).replace(/^[ \t]*<<\/?[a-z][a-z0-9:-]{0,40}>>[ \t]*(?:\{.*\})?[ \t]*$/gm, '').replace(/<<[a-z][a-z0-9:-]{0,40}:\{[^\n]*\}>>/g, '');
const ACTIVE = ['queued', 'running'];

const post = (ctx, action, fields, label, cls) => html`<form method="post" action="/career/do/${action}">${csrfInput(ctx.csrf)}${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit" class="btn ${cls}">${label}</button></form>`;

const RESULTS_TAB = { 'scan-free': 'free', 'scan-companies': 'free', 'ai-search': 'ai' };
// Runs whose result has its own page with the buttons to use it: heading and button. The raw answer is not for reading.
const OWN_PAGE = {
  'company-ideas': ['The search is finished', 'See the companies it found'],
  'profile-update': ['Your suggestions are ready', 'Review and save them'],
  'project-read': ['Your entry is ready', 'Check it and add it to your CV'],
  'pitch-research': ['The roles are ready', 'Pick a role'],
  'pitch-write': ['Your pitch is ready', 'Read your pitch'],
  'search-advice': ['Your advice is ready', 'Read it and add rules'],
};

// "Using Read: /long/path/cv.md" is shown as "Reading your CV". Open while Claude works, folded once there is a result.
const stepText = (label) => {
  const read = /^Using Read: (.*?([^/\\]+))$/.exec(String(label));
  if (!read) return /^Using (?:Glob|Grep)\b/.test(String(label)) ? 'Looking through the job search files' : String(label);
  return DOING.find(([re]) => re.test(read[1]))?.[1] ?? (/\.(md|mjs|yml|json)$/.test(read[2]) ? 'Reading the job search files' : `Reading ${read[2]}`);
};
const stepsCard = (steps, active, writing) => {
  const list = html`<ol class="run-steps">${steps.map((s) => html`<li>${stepText(s.label)}</li>`)}${writing ? html`<li>Writing the result</li>` : ''}</ol>`;
  return active ? html`<section class="card"><h2>Steps</h2>${list}</section>` : details('Steps', list);
};

// Not a step of Apply for me or of a pasted list: those are started again from their own page.
const canAgain = (run) => ['failed', 'interrupted', 'cancelled'].includes(run.status) && !run.params?.oneClick && !run.params?.bulk;

export async function render(ctx) {
  const run = ctx.runs?.get(ctx.params.runId);
  if (!run) {
    return careerPage('/career/runs', { title: 'Run', header: pageHeader({ title: 'Run', back: BACK }), body: html`<p class="empty">This run is not known. It may have been removed.</p>` });
  }
  const active = ACTIVE.includes(run.status);
  const ai = aiOfRun(run);
  const retry = canAgain(run) ? retryParts(ctx, run) : { field: '', note: '' };
  const events = ctx.runs.events(run.id, 200);
  const steps = events.filter((e) => e.type === 'step').slice(-30);
  const writing = active && isWriting(events); // the long last part: without this line the page looks stuck on the last file it read
  const output = ctx.runs.readFile(run.id, 'output.md');
  const proposal = run.hasProposal ? ctx.runs.proposal(run.id) : null;
  const other = ['codex', 'copilot', 'ollama'].includes(run.ai); // its sentences name it, and its own sign in box
  const hint = other && run.status !== 'interrupted' ? null : runErrorHint(run); // never Claude's fix for another AI
  const fix = hint && ['auth', 'missing', 'busy', 'api'].includes(hint.kind); // the plain fix and a link, not the raw error
  const files = ctx.runs.files(run.id).filter((n) => !['meta.json', 'events.ndjson'].includes(n));
  const proposalCard = proposal ? html`<section class="card run-proposal">
<h2>${appLine(plainFiles(proposal.title))}</h2><p>${appLine(plainFiles(proposal.sentence))}</p>
${run.appliedLogId ? html`<p>${badge('Applied', 'good')} This proposal was applied once and cannot be applied again.</p>`
    : post(ctx, 'run-apply', { runId: run.id, back: `/career/runs/${run.id}` }, ctx.look !== 'route' ? 'Review and apply' : app(run.kind === 'evaluate' ? 'Save to My jobs' : 'Review the change'), 'btn-primary')}
</section>` : '';
  // A job search has its own page for what it found; the raw answer of the scanner is not for reading.
  const tab = run.status === 'done' ? RESULTS_TAB[run.kind] : null;
  const found = tab ? html`<section class="card"><h2>The search is finished</h2><p><a class="btn btn-primary" href="/career/scan?tab=${tab}&amp;run=${run.id}#results">See the jobs it found</a></p></section>` : '';
  const own = run.status === 'done' && !run.error ? OWN_PAGE[run.kind] : null;
  const ownCard = own ? html`<section class="card"><h2>${own[0]}</h2><p><a class="btn btn-primary" href="${resultHref(run)}">${own[1]}</a></p></section>` : '';
  // A finished cover letter has its own page; here its working notes are folded away.
  const letter = letterLink(ctx, run);
  // A tailored CV reads as a CV, with Claude's notes below it. An unreadable one is shown as it came.
  const tailored = run.kind === 'pdf' && output ? parseCvJsonEnvelope(output) : null;
  const cvText = tailored?.ok ? cvPayloadText(tailored.payload) : '';
  const notes = cvText ? output.replace(/\r\n/g, '\n').replace(CV_BLOCK, '') : output;
  const md = (text) => renderMarkdown(text, { headingOffset: 2 });
  const prose = (text) => md(plainFiles(withoutMarkers(text).replaceAll(`${ctx.dataDir}/`, '')));
  // The CV's own words are not rewritten by plainFiles.
  const result = output && !found && !own && run.cli !== 'setup' ? html`<div class="md">${cvText ? md(cvText) : ''}${prose(notes)}</div>` : '';
  const cost = run.cost ? formatRunCostEstimate(run.cost, '') : ''; // empty when the tool reported no tokens
  return careerPage('/career/runs', {
    title: 'Run',
    header: pageHeader({
      title: appLine(plainFiles(taskName(run, titleOf(run)))), back: BACK,
      sub: `${STATUS_WORDS[run.status] ?? run.status}${run.status === 'queued' && run.position ? `, position ${run.position}` : ''}`,
      actions: !active ? undefined : run.kind === 'restore' ? html`<a class="btn btn-secondary" href="/restore">Open to stop</a>` : post(ctx, 'run-cancel', { runId: run.id }, 'Cancel', 'btn-danger'),
    }),
    body: html`${active ? raw('<meta http-equiv="refresh" content="3">') : ''}
<section class="card run-status">
<p>${statusBadge(run.status)} <span class="note">Started ${run.startedAt ? localTime(run.startedAt, { seconds: true }) : 'not yet'}${run.endedAt ? `, ended ${localTime(run.endedAt, { seconds: true })}` : ''}</span></p>
${ai.beta ? html`<p class="note">AI for this run: ${ai.name}, Beta.</p>` : ''}${cost ? html`<p class="note">Cost: ${cost}</p>` : ''}
${run.error && fix ? html`<p class="warning">${here(hint.text)}</p>${hint.kind === 'auth' ? signInButton(ctx, run.id) : hint.kind === 'missing' ? html`<p><a class="btn btn-secondary" href="/getting-ready">Open Getting ready</a></p>` : ''}${details('Details', html`<p class="note">${plainFiles(here(run.error))}</p>`)}` : other && run.error ? signInBox(ctx, run, html`<p class="warning">${plainFiles(here(run.error))}</p>`) : run.error ? html`<p class="warning">${plainFiles(here(run.error))}</p>` : ''}
${run.message && !proposal ? html`<p>${appLine(run.message)}</p>` : ''}
${(run.warnings ?? []).map((w) => html`<p class="note">${appLine(w)}</p>`)}
${hint && !fix ? html`<p class="note">${hint.text}</p>` : ''}
${canAgain(run) ? html`<form method="post" action="/tasks/retry/${run.id}" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="stay" value="1">${retry.field}<button type="submit" class="btn btn-secondary">Try again</button></form>${retry.note}` : ''}
${run.status === 'failed' ? html`<p><a href="${reportHref(`/career/runs/${run.id}`)}">Report a problem</a></p>` : ''}
${/posting text could not be fetched/.test(run.error ?? '') ? html`<p><a class="btn btn-secondary" href="/career#today-eval-text">Paste the posting text</a></p>` : ''}
</section>
${letter ? html`<section class="card"><h2>Your letter is ready</h2><p><a class="btn btn-primary" href="${letter}">Read your letter</a></p></section>` : ''}
${proposalCard}${found}${ownCard}
${Array.isArray(run.sent) ? details('The text of these files was sent with this task', html`<ul>${[...new Set(run.sent.map((f) => plainName(f?.name)))].map((n) => html`<li>${n}</li>`)}</ul>`) : ''}
${steps.length || writing ? stepsCard(steps, active, writing) : ''}
${result ? (letter ? details('How Claude wrote this', result) : html`<section class="card"><h2>Result</h2>${result}</section>`) : (active ? html`<p class="note">The result appears here when the run ends.</p>` : '')}
${files.length ? details('Files of this run', html`<ul>${files.map((n) => html`<li>${n}</li>`)}</ul>`) : ''}`,
  });
}
