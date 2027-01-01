// One click apply: the "What is happening now" card. Which step of how many, how long it has run, what it did last, and
// whether it still sends signs of life. Reads the run record only; starts and stops nothing.
import { app, html } from '../html.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { durationText } from '../time.mjs';

const QUIET_MS = 2 * 60000; // after this the card says it has gone quiet
const STUCK_MS = 5 * 60000; // after this it says what to do

// Plain words for the file a run opened. The first match wins; a file name itself is never shown.
export const DOING = [
  [/cv\.md/, 'Reading your CV'],
  [/profile\.yml/, 'Reading your profile'],
  [/_profile\.md/, 'Reading your preferences'],
  [/_custom\.md/, 'Reading your rules'],
  [/blacklist/, 'Checking your list of companies to avoid'],
  [/posting\.(txt|json)/, 'Reading the job description'],
  [/(^|\/)reports(\/|$)|report\.md/, 'Reading the job report'],
  [/form\.json/, 'Reading the questions on the form'],
  [/modes\/|batch-prompt|templates|\/lib\//, 'Reading the instructions for this step'],
];

// Claude writes its answer (a long one takes minutes): the newest thing it did is the start of a text, or the text itself.
export const isWriting = (events) => ['writing', 'text'].includes((Array.isArray(events) ? events : []).filter((e) => ['step', 'text', 'writing'].includes(e?.type)).at(-1)?.type);

export function doingText(events) {
  if (isWriting(events)) return 'Writing the result';
  const last = (Array.isArray(events) ? events : []).filter((e) => e?.type === 'step').at(-1);
  if (!last) return '';
  const label = String(last.label ?? '');
  return DOING.find(([re]) => re.test(label))?.[1] ?? 'Looking through the job search files';
}

// The middle time of the last finished runs like this one, or null with fewer than 3. Like this one: the same kind done by
// the same program, because a score is two runs of one kind: a download of the posting (a second), then Claude (minutes).
export function usualMs(runs, run) {
  const times = (Array.isArray(runs) ? runs : []).filter((r) => r?.kind === run.kind && r.cli === run.cli && r.status === 'done' && r.startedAt && r.endedAt)
    .slice(0, 10).map((r) => Date.parse(r.endedAt) - Date.parse(r.startedAt)).filter((t) => t > 0).sort((a, b) => a - b);
  return times.length >= 3 ? times[Math.floor(times.length / 2)] : null;
}

// The steps that only save something. Their run has already ended, so its clock says nothing about them.
const SAVING = { save: app('Saving the report and the tracker row.'), cvSave: 'Making the CV PDF and checking it.', coverSave: 'Making the cover letter PDF and checking it.', answers: 'Saving the answers.' };

const attempt = (fn) => { try { return fn(); } catch { return null; } };

// index: the running step (0 based) of `total`. '' when nothing is running.
export function progressCard(ctx, job, { index, total, title }, now = Date.now()) {
  const key = Object.keys(job.steps ?? {}).find((k) => job.steps[k]?.status === 'running');
  if (index < 0 || !key || key === 'fill') return '';
  if (SAVING[key]) return html`<section class="card" id="progress"><h2>What is happening now</h2><p><strong>Step ${index + 1} of ${total}: ${title}.</strong></p><p>${SAVING[key]} This takes a few seconds.</p></section>`;
  const id = job.steps[key].runId;
  const run = typeof id === 'string' && RUN_ID_RE.test(id) ? attempt(() => ctx.runs.get(id)) : null;
  const left = total - index - 1;
  const head = html`<h2>What is happening now</h2><p><strong>Step ${index + 1} of ${total}: ${title}.</strong> ${left ? `${left} more after this.` : 'This is the last step.'}</p>`;
  if (!run) return html`<section class="card" id="progress">${head}</section>`;
  const link = html`<p class="note"><a href="/career/runs/${id}">See every detail of this step</a></p>`;
  if (run.status === 'queued') return html`<section class="card" id="progress">${head}<p>Waiting for another Claude run to finish. It starts by itself.</p>${link}</section>`;
  const started = Date.parse(run.startedAt ?? '');
  const seen = Date.parse(run.lastActivityAt ?? run.startedAt ?? '');
  const quiet = Number.isFinite(seen) ? now - seen : 0;
  const usual = usualMs(attempt(() => ctx.runs.list()), run);
  const doing = run.cli === 'claude' ? doingText(attempt(() => ctx.runs.events(id, 200))) : '';
  const life = quiet >= STUCK_MS ? html`<p class="warning">No sign of life for ${durationText(quiet)}. It may be stuck. Press Stop, then try this step again.</p>`
    : quiet >= QUIET_MS ? html`<p class="note">Quiet for ${durationText(quiet)}. Claude can think for a while, so wait a little longer.</p>`
      : html`<p class="note">It is working. Last sign of life: ${durationText(quiet)} ago.</p>`;
  return html`<section class="card" id="progress">${head}
${Number.isFinite(started) ? html`<p>Running for ${durationText(now - started)}.${usual ? ` This step usually takes ${usual < 5000 ? 'a few seconds' : `about ${durationText(Math.round(usual / 60000) * 60000 || usual)}`}.` : run.cli === 'claude' ? ' Several minutes is normal here.' : ''}</p>` : ''}
${doing ? html`<p>Last thing it did: ${doing}.</p>` : ''}${life}${link}</section>`;
}
