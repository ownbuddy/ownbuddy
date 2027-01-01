// Getting ready: the checklist that tells a new user what is missing and the one action that fixes it.
// render(ctx) is the full page at /getting-ready; gettingReadyCard(ctx) is the short card at the top of Home.
// The list comes from the pure builder (data/getting-ready.mjs); this file only draws it. A page load never starts a run:
// only the "Check Claude" button does. The one write a page load makes is the "you are ready" note, once.
import { join } from 'node:path';
import { html, raw } from '../html.mjs';
import { pageHeader, notice } from '../components.mjs';
import { labelOf } from '../shell.mjs';
import { NEED_TEXT } from '../data/score-ready.mjs';
import { csrfInput } from '../http.mjs';
import { loadChecklist } from '../data/getting-ready-read.mjs';
import { readGettingReady, markReadyShown } from '../data/getting-ready-state.mjs';
import { copilotState } from '../data/copilot-state.mjs';
import { held } from '../run/hold-state.mjs';
import { signInButton } from './sign-in-box.mjs';
import { applyValues, groupForm, hasForm } from './getting-ready-forms.mjs';

const stateOf = (ctx) => join(ctx.dataDir, 'ui-state');
const PRIVATE = new Set(['contact', 'availability', 'pay']); // folds that mask mode hides as a block

// 'checking', 'waiting' or '' from the runs manager (never starts anything).
export function checkStatus(ctx) {
  const mine = (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'claude-check');
  if (mine.some((r) => r.status === 'running')) return 'checking';
  if (mine.some((r) => r.status === 'queued')) return 'waiting';
  return '';
}

function checkButton(ctx, fix, busy, back) {
  if (busy) return html`<p class="note" role="status">${busy === 'checking' ? 'Checking Claude' : 'Waiting for another Claude run to finish'}. This page refreshes by itself.</p>`;
  return html`<form method="post" action="/career/do/claude-check" class="gr-inline">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${back}"><button type="submit" class="btn btn-secondary">${fix.label}</button></form>`;
}

function fixPart(ctx, item, busy, back) {
  const f = item.fix;
  if (!f) return '';
  if (f.kind === 'copy') return html`${f.command ? html`<p class="note">macOS, Linux and WSL:</p><p><code class="gr-code">${f.command}</code></p>` : ''}${f.windows ? html`<p class="note">Windows PowerShell:</p><p><code class="gr-code">${f.windows}</code></p>` : ''}<p class="note">${f.then}</p>`;
  if (f.kind === 'install') return installPart(ctx, f);
  if (f.kind === 'signin') return html`<div class="row-actions row-actions-start">${signInButton(ctx, '', 'btn-primary')}${checkButton(ctx, { label: 'Check again' }, busy, back)}</div>`;
  if (f.kind === 'button') return checkButton(ctx, f, busy, back);
  if (f.kind === 'link') return html`<p><a class="btn btn-secondary" href="${f.href}">${f.label}</a></p>`;
  if (f.kind === 'text') return html`<p class="note">${f.text}</p>`;
  return '';
}

// The newest Claude Code install, if any: it shows as running, or says why it did not work.
const lastInstall = (ctx) => (ctx.runs?.list?.() ?? []).find((r) => r.kind === 'setup-claude');
export const installing = (ctx) => ['queued', 'running'].includes(lastInstall(ctx)?.status);

function installPart(ctx, fix) {
  if (installing(ctx)) return html`<p class="note" role="status">Installing Claude Code. This takes a minute or two. This page refreshes by itself.</p>`;
  const last = lastInstall(ctx);
  return html`${last?.status === 'failed' ? html`<p class="warning" role="alert">${last.error}</p>` : ''}<form method="post" action="/career/do/setup-start" class="gr-inline">${csrfInput(ctx.csrf)}<input type="hidden" name="what" value="claude"><button type="submit" class="btn btn-primary">${fix.label}</button></form>`;
}

// Under the first Claude item that is not done: the way for somebody without a paid plan.
// Where Copilot can be used (a Mac), its free plan is named beside Ollama.
// Straight to its first page when only the sign in is missing; Settings says what else is in the way.
const copilotHref = (ctx) => { try { return copilotState(ctx).state === 'start' ? '/sign-in/copilot/set-up' : '/settings#ai'; } catch { return '/settings#ai'; } };
const FREE = html`<p class="note">No paid plan? Ollama is free and runs on this computer. It does every part except Job hunt. <a href="/settings/ollama">Set up Ollama</a></p>`;
const FREE_BOTH = (ctx) => html`<p class="note">No paid plan? Ollama is free and runs on this computer. GitHub Copilot has a free plan with limited use (Beta). Both do every part except Job hunt. <a href="/settings/ollama">Set up Ollama</a> or <a href="${copilotHref(ctx)}">Set up Copilot</a></p>`;
const freeWay = (ctx, i, list) => (i.required && i === list.items.find((x) => x.id.startsWith('claude-') && !x.done) ? (ctx.signIn?.hasCopilot ? FREE_BOTH(ctx) : FREE) : '');
// What to do first: with Job hunt off, the first part that is on.
const START = { letters: 'Paste a letter, and it is explained to you.', notes: 'Write your first note.', expenses: 'Say or type what you spent.', reminders: 'Say or type what to remind you about.', people: 'Add a birthday or a person.', learn: 'Ask something you want to learn.' };
const firstOn = (ctx) => Object.keys(START).find((k) => ctx.modules?.[k] !== false) ?? 'letters';
const readyNext = (ctx) => (ctx.modules?.career === false ? { text: START[firstOn(ctx)], href: `/${firstOn(ctx)}`, label: `Go to ${labelOf(firstOn(ctx))}` } : { text: 'Paste a job link on Job hunt.', href: '/career?paste=1#one-click-text', label: 'Go to Job hunt' });

const mark = (done) => (done ? html`<span class="gr-mark gr-done" aria-label="Done">Done</span>` : html`<span class="gr-mark gr-todo" aria-label="Not done">To do</span>`);

function row(ctx, item, ctx2) {
  const { busy, values } = ctx2;
  if (hasForm(item.id)) {
    const form = groupForm(item.id, values, ctx.csrf);
    const fold = html`<details class="fold gr-fold${PRIVATE.has(item.id) ? ' gr-private' : ''}" id="${item.id}"${item.done ? '' : raw(' open')}><summary>${mark(item.done)} ${item.title}</summary><p>${item.sentence}</p>${form}</details>`;
    return fold;
  }
  return html`<li class="gr-item" id="${item.id}"><p class="gr-head">${mark(item.done)} <strong>${item.title}</strong></p><p>${item.sentence}</p>${fixPart(ctx, item, busy, '/getting-ready')}${freeWay(ctx, item, ctx2.list)}</li>`;
}

// Why the person was sent here. data-keep-job tells the page script to keep the job they had pasted.
function needNotice(need) {
  if (need !== 'profile' && need !== 'roles') return '';
  return html`<div data-keep-job>${notice(need === 'roles' ? html`${NEED_TEXT.roles} <a href="#targets">Add your target roles</a>` : NEED_TEXT.profile, 'warning')}</div>`;
}

export async function render(ctx) {
  const { facts, list } = await loadChecklist(ctx);
  const busy = checkStatus(ctx);
  const values = applyValues(facts.apply, facts.example, facts.paper);
  const plain = list.items.filter((i) => !hasForm(i.id));
  const forms = list.items.filter((i) => hasForm(i.id));
  const required = (i) => i.required;
  const draw = (items) => items.map((i) => row(ctx, i, { busy, values, list }));
  const reqPlain = plain.filter(required);
  const reqForms = forms.filter(required);
  const opt = list.items.filter((i) => !i.required);
  const next = readyNext(ctx);
  return {
    title: 'Getting ready',
    body: html`${busy || installing(ctx) ? raw('<meta http-equiv="refresh" content="3">') : ''}${pageHeader({ title: 'Getting ready', sub: `${list.requiredCount ? `${list.doneCount} of ${list.requiredCount} done.` : 'Nothing is needed.'} Each step shows what is missing and how to fix it. Your answers are saved on this computer only.` })}
${needNotice(ctx.query?.get('need'))}
${list.allDone ? html`<div class="notice notice-success" role="status"><p>You are ready. ${next.text}</p><a class="btn btn-primary notice-action" href="${next.href}">${next.label}</a></div>` : ''}
<ul class="gr-list">${draw(reqPlain)}</ul>
${reqForms.length ? html`<h2>Your details for applications</h2><p class="note">Forms ask for these again and again. Save them once. You see each change before it is saved. The answers stay on this computer until you ask Claude to score a job or fill in a form: then Claude reads the ones it needs.</p>${draw(reqForms)}` : ''}
${opt.length ? html`<h2>${ctx.modules?.career === false ? 'Optional' : 'Optional, helps fill more forms'}</h2><ul class="gr-list">${draw(opt.filter((i) => !hasForm(i.id)))}</ul>${draw(opt.filter((i) => hasForm(i.id)))}` : ''}`,
  };
}

// The card on Home. '' when nothing is to be shown. Once the ready note was shown, this is cheap and reads no script.
export async function gettingReadyCard(ctx) {
  const dir = stateOf(ctx);
  const saved = readGettingReady(dir);
  if (saved.readyShownAt || saved.hidden) return '';
  const { list } = await loadChecklist(ctx);
  if (list.allDone) {
    const next = readyNext(ctx);
    if (held(ctx.dataDir) || !markReadyShown(dir)) return ''; // nothing is noted while files are put back
    return html`<section class="card gr-card gr-ready" role="status"><h2>You are ready.</h2><p>${next.text}</p><p><a class="btn btn-primary" href="${next.href}">${next.label}</a></p></section>`;
  }
  const busy = checkStatus(ctx);
  const open = list.items.filter((i) => i.required && !i.done);
  const shown = open.slice(0, 3);
  const doneItems = list.items.filter((i) => i.required && i.done).slice(0, 3);
  const more = list.requiredCount - list.doneCount - shown.length;
  return html`<section class="card gr-card safe" aria-labelledby="gr-title">${busy || installing(ctx) ? raw('<meta http-equiv="refresh" content="3">') : ''}<div class="card-head"><h2 id="gr-title">Getting ready</h2><span class="note">${list.doneCount} of ${list.requiredCount} done</span></div>
<ul class="gr-list">${doneItems.map((i) => html`<li class="gr-item"><p class="gr-head">${mark(true)} ${i.title}</p></li>`)}${shown.map((i) => html`<li class="gr-item"><p class="gr-head">${mark(false)} <strong>${i.title}</strong></p><p>${i.sentence}</p>${i.fix?.kind === 'form' ? html`<p><a href="${i.fix.href}">${i.fix.label}</a></p>` : fixPart(ctx, i, busy, '/')}${freeWay(ctx, i, list)}</li>`)}</ul>
<p>${more > 0 ? `${more} more to do. ` : ''}<a href="/getting-ready">See all</a></p></section>
<a class="card gr-line safe" href="/getting-ready">Getting ready: ${list.doneCount} of ${list.requiredCount} done</a>`;
}
