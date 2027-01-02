// Assistant page: chat with Claude, one message per run. The reply is Markdown; each valid action request in it
// becomes a "Claude wants to" card: a run card has Allow (starts the task at once) and Skip, a change card has Review and
// allow (its normal confirm page) and Skip, a link card has Open. A decided card shows Started (with the task) or Skipped.
// Anything unknown or malformed is shown as plain text. Saved chats are listed, opened and deleted here.
import { appLine } from '../look/words.mjs';
import { app, html, raw, section, empty } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader, notice } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { renderMarkdown } from '../md.mjs';
import { join } from 'node:path';
import { CHAT_ID, MAX_MESSAGE, NO_ANSWER, listChats, readChat, viewChat, newChatId, readCardChoices, cardKey } from '../data/assistant-chats.mjs';
import { createDecisions, stateOf } from '../tasks/tasks.mjs';
import { STATE_WORDS, resultHref } from './task-card.mjs';
import { signInBox } from './sign-in-box.mjs';
import { runErrorHint } from '../run/stream.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { replyParts } from '../data/assistant-actions.mjs';
import { allowsAtOnce } from '../actions/assistant.mjs';
import { estimateRunCost, formatRunCostEstimate } from '../run/cost.mjs';
import { speakControls, askButton } from './speak.mjs';
import { here, sayHere } from '../phone/words.mjs';

const PATH = '/career/assistant';
const PAGE = /^\/career(?:\/[\w./-]{1,100})?$/;
const ACTIVE = new Set(['queued', 'running']);

const runNote = (v, kind) => `Runs on your Claude login: ${formatRunCostEstimate(estimateRunCost(v.runs?.list?.() ?? [], kind))}. Claude reads your CV and job files, which are sent to Anthropic to answer. It has no web access and only reads; any change waits for your OK.`;
const CHANGE_NOTE = 'Nothing changes until you check it and allow it.';
const draftBtn = (v, op, label, cls, what) => html`<form method="post" action="/career/draft/assistant" class="row-form">${csrfInput(v.csrf)}<input type="hidden" name="op" value="${op}"><input type="hidden" name="chatId" value="${v.chatId}"><input type="hidden" name="turn" value="${v.turn}"><input type="hidden" name="card" value="${v.i}"><button type="submit" class="btn btn-sm ${cls}" aria-label="${label} (${what})">${label}</button></form>`;
const askCard = (cls, tags, what, rest) => html`<div class="assistant-card assistant-ask${cls}"><div class="assistant-ask-head">${tags}</div><p class="assistant-ask-what">${what}</p>${rest}</div>`;

// One card. v = { csrf, back, chatId, turn, i, choice, runs, decisions }.
function card(c, v) {
  if (c.link) return html`<div class="assistant-card"><p>${c.sentence}</p><a class="btn btn-sm btn-secondary" href="${c.link}">${c.label}</a></div>`;
  const what = appLine(`Claude wants to: ${c.sentence}`);
  if (v.choice === 'skipped') return askCard(' is-skipped', html`<span class="tag tag-neutral">Skipped</span>`, what, html`<p class="note">Skipped. Ask again in the chat if you change your mind.</p>`);
  const started = /^run:(.+)$/.exec(v.choice ?? '');
  if (started) {
    const run = v.runs?.get?.(started[1]);
    const state = run ? stateOf(run, v.decisions) : '';
    const [word, cls] = run ? STATE_WORDS[state] : ['', ''];
    return askCard(' is-started', html`<span class="tag tag-success">Started</span>${run ? html`<span class="tag ${cls}">${word}</span>` : ''}`, what,
      html`${state === 'failed' ? html`<p class="note">The task stopped. Open it to see why and try again.</p>` : ''}<div class="assistant-ask-actions"><a class="btn btn-sm btn-secondary" href="${run ? resultHref(run) : '/tasks'}">Open task</a></div>`);
  }
  // A change card, and any card of an old reply saved without its turn, is allowed on the normal confirm page.
  const isRun = allowsAtOnce(c);
  const review = html`<form method="post" action="/career/do/${c.post.action}" class="row-form">${csrfInput(v.csrf)}<input type="hidden" name="back" value="${v.back}">${c.post.fields.map(([n, val]) => html`<input type="hidden" name="${n}" value="${val}">`)}<button type="submit" class="btn btn-sm btn-primary" aria-label="Review and allow (${c.sentence})">Review and allow</button></form>`;
  const buttons = !v.turn ? review : html`${isRun ? draftBtn(v, 'allow', 'Allow', 'btn-primary', c.sentence) : review}${draftBtn(v, 'skip', 'Skip', 'btn-quiet', c.sentence)}`;
  return askCard('', html`<span class="tag tag-warning">Needs you</span>`, what, html`<p class="note">${isRun && v.turn ? runNote(v, Object.fromEntries(c.post.fields).kind) : c.post.action === 'run-start' ? 'You see what it reads and what it costs before it starts.' : CHANGE_NOTE}</p><div class="assistant-ask-actions">${buttons}</div>`);
}

function reply(m, v) {
  let i = 0;
  return html`<div class="assistant-msg assistant-reply">${replyParts(m.text).map((p) => {
    if (p.type === 'text') return renderMarkdown(p.text);
    if (p.type !== 'card') return html`<p class="assistant-plain">${p.text}</p>`;
    const at = i++;
    return card(p, { ...v, turn: m.runId ?? '', i: at, choice: m.runId ? v.choices[cardKey(m.runId, at)] : '' });
  })}</div>`;
}

// A message Claude could not answer: why, in plain words, and what to do about it. Only the newest message can be sent again.
const stayBtn = (v, verb, id, label, cls) => html`<form method="post" action="/tasks/${verb}/${id}" class="row-form">${csrfInput(v.csrf)}<input type="hidden" name="stay" value="1"><button type="submit" class="btn btn-sm ${cls}">${label}</button></form>`;
function noAnswer(run, m, v) {
  const why = run.status === 'failed' ? runErrorHint(run)?.text ?? plainFiles(run.error ?? '') : '';
  const again = m === v.last && !v.waiting ? stayBtn(v, 'retry', run.id, 'Try again', 'btn-secondary') : '';
  return html`<div class="assistant-msg assistant-reply"><p>${NO_ANSWER[run.status]}</p>${signInBox(v.ctx, run, why ? html`<p class="note">${here(why)}</p>` : '')}${again}</div>`;
}

const bubble = (m, v) => (m.role === 'user' ? html`<div class="assistant-msg assistant-user"><p>${m.text}</p></div>` : NO_ANSWER[v.runs?.get?.(m.runId ?? '')?.status] ? noAnswer(v.runs.get(m.runId), m, v) : reply(m, v));

function chatList(chats, csrf, current) {
  return section('Saved chats', () => (chats.length === 0 ? empty('No saved chats yet.') : html`<ul class="assistant-chats">${chats.map((c) => html`<li><a href="${PATH}/${c.id}"${c.id === current ? raw(' aria-current="page"') : ''}>${c.title}</a><form method="post" action="/career/draft/assistant" class="row-form">${csrfInput(csrf)}<input type="hidden" name="op" value="delete"><input type="hidden" name="chatId" value="${c.id}"><button type="submit" class="btn btn-sm btn-quiet">Delete</button></form></li>`)}</ul>`));
}

export async function render(ctx) {
  // An id that is not a saved chat id (or a chat that is gone) opens a fresh chat.
  const chatId = CHAT_ID.test(String(ctx.params?.chatId ?? '')) ? ctx.params.chatId : null;
  const state = ctx.state ?? null;
  const id = chatId ?? newChatId();
  const mine = ctx.runs ? ctx.runs.list().filter((r) => r.kind === 'assistant' && r.params?.chatId === id) : [];
  let chat = null;
  if (state) {
    try {
      chat = viewChat(state, id, mine.map((r) => ({ id: r.id, status: r.status, params: r.params, reply: r.output ?? r.reply ?? '' })));
      if (!chat.messages?.length) chat = chatId ? readChat(state, id) : null;
    } catch { chat = null; }
  }
  const messages = chat?.messages ?? [];
  const waiting = mine.some((r) => ACTIVE.has(r.status));
  const pageParam = ctx.query?.get('page') ?? '';
  const back = `${PATH}/${id}`;
  const view = { ctx, last: messages.at(-1), waiting, csrf: ctx.csrf, back, chatId: id, runs: ctx.runs, choices: readCardChoices(state), decisions: ctx.dataDir ? createDecisions(join(ctx.dataDir, 'ui-state')).all() : {} };
  const did = ctx.query?.get('did');
  const said = did === 'started' ? notice('Started. You can follow it here and under Tasks.', 'success') : '';
  const chats = state ? (() => { try { return listChats(state); } catch { return []; } })() : [];
  const thread = messages.length === 0 && !waiting ? empty('Ask anything about your job search. The assistant can only suggest: every change is a card that you confirm.')
    : html`${messages.map((m) => bubble(m, view))}${waiting ? html`<p class="note assistant-wait">Claude is working on your message. This page updates by itself.</p>${mine.filter((r) => ACTIVE.has(r.status)).slice(0, 1).map((r) => stayBtn(view, 'cancel', r.id, 'Stop', 'btn-quiet'))}` : ''}`;
  const form = html`<form method="post" action="/career/do/run-start" class="assistant-form">${csrfInput(ctx.csrf)}
<input type="hidden" name="kind" value="assistant"><input type="hidden" name="chatId" value="${id}"><input type="hidden" name="back" value="${back}">${PAGE.test(pageParam) ? html`<input type="hidden" name="page" value="${pageParam}">` : ''}
<label for="message">Your message</label>
<textarea id="message" name="message" rows="3" maxlength="${MAX_MESSAGE}" required placeholder="Say it or type it. For example: which applications need a follow up this week?"></textarea>
<p class="note">Sending asks for your confirmation first. Claude runs on ${sayHere('this computer')} with your own login. It reads your files (what it reads is sent to Anthropic to answer), has no web access, and cannot change anything.</p>
${speakControls('message', { submit: askButton('Send') })}</form>`;
  const refresh = waiting ? raw('<meta http-equiv="refresh" content="3">') : '';
  const body = html`${refresh}${said}${section(messages[0] ? 'Chat' : 'New chat', () => html`<div class="assistant-thread">${thread}</div>${form}`)}<p><a class="btn btn-sm btn-quiet" href="${PATH}${pageParam && PAGE.test(pageParam) ? `?page=${encodeURIComponent(pageParam)}` : ''}">New chat</a></p>${chatList(chats, ctx.csrf, chatId)}`;
  return careerPage(PATH, { title: app('Assistant'), next: trackerStep(ctx), header: pageHeader({ title: app('Assistant'), sub: 'Ask, then confirm what you want done.' }), body });
}
