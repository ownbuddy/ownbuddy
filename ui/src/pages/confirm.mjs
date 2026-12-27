// Confirmation page: says in plain words what will change, shows the dry run when the script has one,
// and offers Confirm and Cancel (two POST forms, both with the csrf field).
import { html, details, empty, icon, sens } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { runDryRun } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { techLines } from '../actions/plan.mjs';
import { beforeAfterBlock, parseBeforeAfter } from './confirm-diff.mjs';
import { shownPlan, statusWord, appLine } from '../look/words.mjs';
import { shortWords } from './route/next-up.mjs';

// The actions that take something away: the new look asks with the red button.
const DELETES = new Set(['delete', 'followup-remove', 'interview-remove', 'schedule-remove', 'scheduled-delete', 'entry-delete', 'note-delete', 'topic-delete']);

// The new look lights up the place the change belongs to: first by what is written, then by the action, then by the
// page it came from. Settings changes light no place.
const BY_WRITE = [[/^portals/, '/career/portals'], [/^(cvSave|saveStudioCv)$/, '/career/cv'], [/^designSet$/, '/career/design'], [/^inbox/, '/career/inbox'], [/^memoryAdd$/, '/career/settings']];
const BY_ACTION = [[/^(profile|personalization|memory|cadence|rules|claude)-/, '/career/settings'], [/^portals-/, '/career/portals'], [/^scheduled-/, '/career/scan'], [/^(cv-|project-add|skills-)/, '/career/cv'], [/^design-/, '/career/design']];
const BY_BACK = [[/^\/career\/portals/, '/career/portals'], [/^\/career\/(cv|skills|documents)/, '/career/cv'], [/^\/career\/settings|^\/settings/, '/career/settings'], [/^\/career\/design/, '/career/design'], [/^\/career\/inbox/, '/career/inbox'], [/^\/career\/(scan|pitch)/, '/career/scan'], [/^\/career\/analytics/, '/career/analytics']];
export function placeFor(plan) {
  const first = (list, text) => list.find(([re]) => re.test(String(text ?? '')))?.[1];
  return first(BY_WRITE, plan.steps?.[0]?.kind) ?? first(BY_ACTION, plan.action) ?? first(BY_BACK, plan.back) ?? '/career/applications';
}

// A plan may bring its own button words (yes), a box that must be ticked (tick) and names to list (hidden).
const hiddenList = (names) => (names?.length ? html`<details class="fold"><summary>Which files</summary><ul>${names.map((n) => html`<li>${sens(n)}</li>`)}</ul></details>` : '');

// Runs the plan's dry run (it changes nothing, so it takes no write lock) and keeps a good answer on the plan.
// A failed answer is shown but not kept, so a reload tries again.
async function dryRun(plan, ctx) {
  if (!plan.dry || plan.nothing) return null;
  if (plan.dryResult) return plan.dryResult;
  const r = await runDryRun({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir, kind: plan.dry.kind, params: plan.dry.params });
  const result = { ok: r.ok, change: r.ok ? parseBeforeAfter(r.stdout) : null, text: (r.stdout || r.stderr || r.message || '').trim().slice(0, 4000), message: r.message };
  if (r.ok) plan.dryResult = result;
  return result;
}

export async function render(ctx) {
  const plan = ctx.plans ? ctx.plans.peek(ctx.params.planId) : null;
  const header = pageHeader({ title: 'Please confirm' });
  if (!plan) {
    const r = careerPage('/career/applications', { title: 'Not found', header: pageHeader({ title: 'Nothing to confirm' }), body: html`<p class="empty">This confirmation is not known or has expired. Please start again.</p>` });
    return { status: 404, ...r };
  }
  const dry = await dryRun(plan, ctx);
  const skipped = !!plan.askAddress && dry?.ok && /"skipped":\s*[1-9]/.test(dry.text); // "Yes" would do nothing
  const noBoard = skipped && /"noBoard":\s*true/.test(dry.text);
  const stop = plan.nothing || skipped || (dry && !dry.ok); // a change that failed its check would fail for real too
  const action = `/career/confirm/${ctx.params.planId}`;
  const current = plan.back === '/career/inbox' ? '/career/inbox' : /^\/career\/design(\/|$)/.test(String(plan.back)) ? '/career/design' : /^\/career\/scan(\?|$)/.test(String(plan.back)) ? '/career/scan' : /^\/career\/analytics(\?|$)/.test(String(plan.back)) ? '/career/analytics' : '/career/applications';
  // The new look, coming from Next up: Next up stays marked, the question is short and the raw output is one closed fold.
  const fromNext = ctx.look === 'route' && plan.back === '/career';
  // The new look shows its own status words. The plan, and so the change log, keeps the stored ones.
  const route = ctx.look === 'route';
  const shown = route ? shownPlan(plan.action, plan.args, plan.rows) : null;
  const rows = shown?.rows ?? plan.rows;
  const change = route && /^status(-undo)?$/.test(plan.action) && dry?.change
    ? { rows: dry.change.rows.map((r) => ({ ...r, before: statusWord(r.before), after: statusWord(r.after) })) } : dry?.change;
  // A change made in the general Settings (updates) belongs to no place of the Job hunt.
  const lights = /^\/settings\b/.test(String(plan.back)) ? '/settings' : undefined;
  const body = html`<section class="confirm card">
      <p class="confirm-sentence">${(fromNext && !plan.nothing && shortWords(plan.action, plan.args, ctx)?.ask) || (shown?.sentence ?? appLine(plan.sentence))}</p>
      ${plan.warning ? html`<p class="warning">${appLine(plan.warning)}</p>` : ''}${hiddenList(plan.hidden)}
      ${rows.length ? html`<ul class="confirm-rows change-list">${rows.map((r) => html`<li>${appLine(r)}</li>`)}</ul>` : empty('No rows.')}
      ${(plan.links ?? []).map((l) => html`<p><a href="${l.href}">${l.label}</a></p>`)}
      ${plan.dryMessage && dry && dry.ok && dry.message ? html`<p class="confirm-found"><strong>Found:</strong> ${dry.message}</p>` : ''}
      ${dry && !dry.ok ? html`<p class="warning">The check did not work: ${dry.message || dry.text}</p>` : ''}
      ${dry && dry.ok && change ? beforeAfterBlock(change) : ''}
      ${dry && dry.ok && !route ? details('What the script says it would do (raw output)', html`<pre>${dry.text}</pre>`) : ''}
      ${plan.yes ? '' : details('Technical details', html`${dry && dry.ok && route ? html`<p class="note">What the script says it would do:</p><pre>${dry.text}</pre>` : ''}<pre>${[...(plan.tech ?? []), ...techLines(plan.steps)].join('\n')}</pre>`)}
      ${noBoard ? html`<p>If you know the careers page of ${plan.askAddress}, type its address. Ownbuddy tells you on the next page whether it can read jobs from it.</p>
      <form method="post" action="/career/do/portals-add-url" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="name" value="${plan.askAddress}"><input type="hidden" name="back" value="${plan.back}">
      <label for="careers-url">Careers page address (starts with https)</label><input type="url" id="careers-url" name="url" required maxlength="500" autocomplete="off"><button type="submit" class="btn btn-primary">Review the change</button></form>` : ''}
      <div class="confirm-buttons">
        ${stop ? '' : html`<form method="post" action="${action}">${csrfInput(ctx.csrf)}${plan.tick ? html`<label class="confirm-tick"><input type="checkbox" name="understood" value="1" required> ${plan.tick}</label>` : ''}${plan.yes ? html`<button type="submit" class="btn ${plan.yes.danger ? 'btn-danger danger-button' : 'btn-primary'}">${plan.yes.label}</button>` : route && DELETES.has(plan.action) ? html`<button type="submit" class="btn btn-danger danger-button">Yes, remove it</button>` : html`<button type="submit" class="btn btn-primary">Yes, do it</button>`}</form>`}
        <form method="post" action="${action}">${csrfInput(ctx.csrf)}<input type="hidden" name="cancel" value="1"><button type="submit" class="btn btn-quiet">${stop ? 'Back' : 'Cancel'}</button></form>
      </div>
      <p class="confirm-foot">${icon('clock')} This page works once and expires after 10 minutes.</p>
    </section>`;
  if (lights) return { title: 'Please confirm', body: html`${header}${body}`, lights };
  return careerPage(fromNext ? '/career' : route ? placeFor(plan) : current, { title: 'Please confirm', header, body });
}
