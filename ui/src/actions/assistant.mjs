// Actions for the assistant and the inbox shortlist. An action is { validate(fields, ctx), plan(args, ctx) }.
// drafts: POST /career/draft/<name> handlers (UI bookkeeping only, inside the state folder, no confirmation page):
//   assistant: op=delete (chatId) | allow | skip (chatId, turn, card)        shortlist: op=add (line) | remove (url) | clear
// shortlist-score is the one action here: a confirmation page that lists the jobs and the summed cost.
import { scoreNeeds, NEED_PAGE } from '../data/score-ready.mjs';
import { scoredRow, scoredText, scoredLink } from '../data/scored.mjs';
import { one, HttpError } from '../http.mjs';
import { deleteChat, readChat, readCardChoices, setCardChoice, cardKey, CHAT_ID } from '../data/assistant-chats.mjs';
import { replyParts } from '../data/assistant-actions.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { estimateUsd } from '../run/cost.mjs';
import { readInbox } from '../data/inbox.mjs';
import { readShortlist, addToShortlist, removeFromShortlist, clearShortlist, scoreBatch, MAX_SCORE } from '../data/shortlist.mjs';
import { here } from '../phone/words.mjs';

// Cost of one evaluation run when there is no finished run to learn from (the estimate uses the founder's own runs first).
export const EVAL_COST_USD = 0.5;
const needState = (ctx) => { if (!ctx.state) throw new HttpError(503, 'The state folder is not available.'); return ctx.state; };

export const actions = {
  'shortlist-score': {
    scores: () => true,
    validate(fields, ctx) {
      const inbox = readInbox(ctx.dataDir, ctx.today);
      if (inbox.state !== 'ok') return { error: 'There is no inbox file.' };
      const batch = scoreBatch(readShortlist(ctx.state), inbox.items);
      if (batch.length === 0) return { error: 'No shortlisted job is waiting in the inbox.' };
      return { args: { jobs: batch } };
    },
    plan(args, ctx) {
      const n = args.jobs.length;
      const cost = estimateUsd(ctx?.runs?.list?.() ?? [], 'evaluate', n, EVAL_COST_USD);
      const done = args.jobs.map((j) => scoredRow(ctx?.dataDir, j.url)).filter(Boolean);
      return {
        ...(done.length ? { links: done.map(scoredLink) } : {}),
        sentence: `${done.map((d) => `${scoredText(d)} `).join('')}Queue ${n} evaluation ${n === 1 ? 'run' : 'runs'}, one for each shortlisted job (at most ${MAX_SCORE} at a time).`,
        rows: args.jobs.map((j) => `${j.company || '(no company)'}, ${j.role || '(no role)'}`),
        warning: `Each run uses Claude Code on ${here('this computer')}, calls Anthropic over the internet and uses your Claude plan. Estimated cost for all ${n}: about $${cost.toFixed(2)}. The runs only read and the results are proposals you confirm later.`,
        steps: [],
        startRuns: args.jobs.map((j) => ({ kind: 'evaluate', params: { url: j.url } })),
        cost,
        dry: null,
        snapshot: null,
        logArgs: { count: n },
      };
    },
  },
};

// Queues the runs of a shortlist-score plan on a runs manager. Returns { started, failed }.
export function startShortlistRuns(runs, plan) {
  let started = 0;
  let failed = 0;
  for (const r of plan.startRuns ?? []) { if (runs.start(r.kind, r.params).ok) started++; else failed++; }
  return { started, failed };
}

export const drafts = {
  async assistant(ctx) {
    const state = needState(ctx);
    const op = one(ctx.fields, 'op');
    const id = one(ctx.fields, 'chatId');
    if (!CHAT_ID.test(id)) throw new HttpError(400, 'That chat is not known.');
    if (op === 'allow' || op === 'skip') return cardChoice(ctx, state, id, op);
    if (op !== 'delete') throw new HttpError(400, 'That change is not known.');
    deleteChat(state, id);
    return { redirect: '/career/assistant' };
  },
  async shortlist(ctx) {
    const state = needState(ctx);
    const op = one(ctx.fields, 'op');
    if (op === 'clear') clearShortlist(state);
    else if (op === 'remove') removeFromShortlist(state, one(ctx.fields, 'url'));
    else if (op === 'add') {
      const line = one(ctx.fields, 'line').trim();
      if (!/^\d{1,7}$/.test(line)) throw new HttpError(400, 'The line must be a number.');
      const inbox = readInbox(ctx.dataDir, ctx.today);
      const item = inbox.items?.find((i) => i.line === Number(line) && !i.skipped && !i.blocked);
      if (!item) throw new HttpError(400, 'That job is not waiting in the inbox.');
      const r = addToShortlist(state, item);
      if (!r.ok) throw new HttpError(400, r.error);
    } else throw new HttpError(400, 'That change is not known.');
    return { redirect: '/career/inbox' };
  },
};

// The card at index of one assistant reply in a chat, read again on the server (the form only names it), or null.
// The reply comes from the finished run, or from the saved chat once the run is gone.
export function cardOfTurn(state, runs, chatId, turnId, index) {
  if (!RUN_ID_RE.test(String(turnId)) || !/^\d{1,2}$/.test(String(index))) return null;
  const run = runs?.get?.(turnId);
  let text = '';
  if (run) text = run.kind === 'assistant' && run.params?.chatId === chatId && run.status === 'done' ? String(run.output ?? run.reply ?? '') : '';
  else text = readChat(state, chatId)?.messages.find((m) => m.role === 'assistant' && m.runId === turnId)?.text ?? '';
  return replyParts(text).filter((p) => p.type === 'card')[Number(index)] ?? null;
}

// Allow starts at once only a run that reads local files and has no web access (evaluate a public https job link, a
// tailored CV file). Research has the web, so it keeps its confirmation page, like every change card.
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|\[.*\]|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i;
export function allowsAtOnce(card) {
  if (card?.post?.action !== 'run-start') return false;
  const f = Object.fromEntries(card.post.fields);
  if (f.kind === 'pdf') return true;
  if (f.kind !== 'evaluate') return false;
  try { const u = new URL(f.url); return u.protocol === 'https:' && u.hostname.includes('.') && !PRIVATE_HOST.test(u.hostname); } catch { return false; }
}

// Allow on a run card starts that task at once (the run only reads; its result waits for the person); Skip hides the card.
// A change card is allowed on its own confirmation page, so only Skip is taken for it here. Each card is decided once.
function cardChoice(ctx, state, chatId, op) {
  const turn = one(ctx.fields, 'turn');
  const raw = one(ctx.fields, 'card') ?? '';
  const index = /^\d{1,2}$/.test(raw) ? String(Number(raw)) : ''; // "01" and "1" are the same card and the same key
  const card = cardOfTurn(state, ctx.runs, chatId, turn, index);
  if (!card || card.link) throw new HttpError(404, 'This suggestion is not known.');
  const key = cardKey(turn, index);
  if (readCardChoices(state)[key]) throw new HttpError(409, 'This suggestion was handled already.');
  const back = `/career/assistant/${chatId}`;
  if (op === 'skip') { setCardChoice(state, key, 'skipped'); return { redirect: back }; }
  if (!allowsAtOnce(card)) throw new HttpError(400, 'This one opens its own confirmation page.');
  const { kind, ...params } = Object.fromEntries(card.post.fields);
  const done = kind === 'evaluate' ? scoredRow(ctx.dataDir, params.url) : null;
  if (done) throw new HttpError(409, scoredText(done)); // nothing is paid for twice without being asked
  const need = kind === 'evaluate' ? scoreNeeds(ctx.dataDir) : '';
  if (need) return { redirect: NEED_PAGE[need] };
  setCardChoice(state, key, 'starting'); // first, so a second click cannot start it twice
  let r = null;
  try { r = ctx.runs?.start(kind, params); } catch { r = null; }
  if (!r || !r.ok) { setCardChoice(state, key, ''); throw new HttpError(409, r?.error || 'Runs are not available.'); }
  setCardChoice(state, key, `run:${r.run.id}`);
  return { redirect: `${back}?did=started&run=${r.run.id}` };
}
