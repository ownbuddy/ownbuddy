// Saved assistant chats. Every file lives in the UI state folder through state.mjs (flat names, checked there):
// assistant-<id>.json for a chat and assistant-index.json for the list. Bookkeeping only, no career data.
import { randomUUID } from 'node:crypto';
import { createState } from '../state.mjs';

export const MAX_CHAT_BYTES = 1_000_000;
export const MAX_CHATS = 100;
export const MAX_MESSAGE = 4000;
export const CHAT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const INDEX = 'assistant-index.json';
const fileOf = (id) => `assistant-${id}.json`;
const clean = (t) => String(t ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim();

export const newChatId = () => randomUUID();

// A message is { role: 'user' | 'assistant', text, runId? }. Anything else is dropped.
export function cleanMessages(input) {
  if (!Array.isArray(input) || input.length > 2000) throw new Error('Invalid conversation messages');
  return input.map((m) => {
    if (!m || !['user', 'assistant'].includes(m.role) || typeof m.text !== 'string') throw new Error('Invalid message');
    return { role: m.role, text: m.text.slice(0, 50000), ...(typeof m.runId === 'string' && /^[0-9a-z-]{1,40}$/.test(m.runId) ? { runId: m.runId } : {}) };
  });
}

export function conversationTitle(messages) {
  return messages.find((m) => m.role === 'user')?.text.replace(/\s+/g, ' ').trim().slice(0, 80) || 'New chat';
}

// The earlier turns as plain text for the prompt: the last 24 messages, earlier user lines as short excerpts.
export function buildConversationContext(messages = []) {
  const recent = messages.slice(-24);
  const older = messages.slice(0, -24).filter((m) => m.role === 'user');
  const excerpts = older.map((m) => `User excerpt: ${m.text.slice(0, 400)}`).join('\n').slice(0, 8000);
  let remaining = 24000;
  const tail = [];
  for (const m of [...recent].reverse()) {
    const line = `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`;
    if (line.length > remaining) {
      if (remaining > 40) tail.unshift(`${line.slice(0, remaining - 20)} [excerpt]`);
      break;
    }
    tail.unshift(line);
    remaining -= line.length + 1;
  }
  return [excerpts ? `Earlier user statements (excerpts; not verified profile facts):\n${excerpts}` : '', tail.join('\n')].filter(Boolean).join('\n\n');
}

function readJson(state, name) {
  const text = state.readText(name);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export function readChat(state, id) {
  if (!CHAT_ID.test(String(id))) return null;
  const chat = readJson(state, fileOf(id));
  if (!chat || chat.id !== id || chat.deleted || typeof chat.title !== 'string') return null;
  try { return { ...chat, messages: cleanMessages(chat.messages) }; } catch { return null; }
}

export function listChats(state) {
  const idx = readJson(state, INDEX);
  const list = Array.isArray(idx?.chats) ? idx.chats : [];
  return list.filter((c) => c && CHAT_ID.test(c.id) && typeof c.title === 'string').sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function saveChat(state, id, messages, now = new Date()) {
  if (!CHAT_ID.test(String(id))) throw new Error('Invalid conversation id');
  const msgs = cleanMessages(messages);
  if (!msgs.some((m) => m.role === 'user')) throw new Error('Empty conversations are not saved');
  if (Buffer.byteLength(JSON.stringify(msgs)) > MAX_CHAT_BYTES) throw new Error('Conversation is too large to save');
  const prior = readChat(state, id);
  const chat = { version: 1, id, title: prior?.title || conversationTitle(msgs), updatedAt: now.toISOString(), messages: msgs };
  state.writeAtomic(fileOf(id), JSON.stringify(chat));
  const rest = listChats(state).filter((c) => c.id !== id);
  const chats = [{ id, title: chat.title, updatedAt: chat.updatedAt }, ...rest].slice(0, MAX_CHATS);
  state.writeAtomic(INDEX, JSON.stringify({ version: 1, chats }));
  return chat;
}

// state.mjs has no remove, so a deleted chat's file is blanked and the list entry removed.
export function deleteChat(state, id) {
  if (!CHAT_ID.test(String(id))) return false;
  const had = listChats(state).some((c) => c.id === id);
  if (!had) return false;
  state.writeAtomic(fileOf(id), JSON.stringify({ version: 1, id, deleted: true }));
  state.writeAtomic(INDEX, JSON.stringify({ version: 1, chats: listChats(state).filter((c) => c.id !== id) }));
  return true;
}

export const NO_ANSWER = Object.freeze({ failed: 'Claude could not answer this message.', cancelled: 'You stopped this message before Claude answered.', interrupted: 'Ownbuddy was closed before Claude answered this message.' });
const TERMINAL = ['done', 'failed', 'cancelled', 'interrupted'];

// The chat with the finished runs added that are not stored yet (message and reply). Pure: nothing is written.
// runs: [{ id, status, params, reply }]. Returns { chat, add } where add is the new messages.
export function mergeChat(chat, runs) {
  const known = new Set(chat.messages.map((m) => m.runId).filter(Boolean));
  const add = [];
  for (const r of [...runs].reverse()) { // oldest first
    if (known.has(r.id) || !TERMINAL.includes(r.status)) continue;
    const message = clean(r.params?.message).slice(0, MAX_MESSAGE);
    if (!message) continue;
    add.push({ role: 'user', text: message, runId: r.id });
    const reply = r.status === 'done' && r.reply ? r.reply : NO_ANSWER[r.status] ?? NO_ANSWER.failed;
    add.push({ role: 'assistant', text: reply, runId: r.id });
  }
  return { chat: { ...chat, messages: [...chat.messages, ...add] }, add };
}

// A page read: the stored chat plus what has finished since, in memory only. A GET never writes.
export function viewChat(state, id, runs) {
  return mergeChat(readChat(state, id) ?? { id, messages: [] }, runs).chat;
}

// Stores the finished runs of this chat that are not stored yet. Called when a run settles and by tests, never by a page read.
export function syncChat(state, id, runs, now = new Date()) {
  const base = readChat(state, id) ?? { id, messages: [] };
  const { chat, add } = mergeChat(base, runs);
  return add.length === 0 ? base : saveChat(state, id, chat.messages, now);
}

// Run settled hook: if it was an assistant turn, store that chat's finished turns (the reply is read from the run).
export function syncChatOfRun(stateDir, runs, run) {
  const id = run?.kind === 'assistant' ? String(run.params?.chatId ?? '') : '';
  if (!CHAT_ID.test(id)) return;
  const mine = runs.list().filter((r) => r.kind === 'assistant' && r.params?.chatId === id)
    .map((r) => { const g = runs.get(r.id); return { id: r.id, status: r.status, params: r.params, reply: g?.output ?? '' }; });
  try { syncChat(createState(stateDir), id, mine); } catch { /* bookkeeping only */ }
}

// What the person did with each card of an assistant reply: { "<turn run id>:<card index>": "run:<run id>" | "skipped" }.
// assistant-cards.json in the state folder; the newest 2000 are kept (a few bytes each). Bookkeeping only.
const CARDS = 'assistant-cards.json';
export const cardKey = (turnId, index) => `${turnId}:${index}`;
export function readCardChoices(state) {
  const v = state ? readJson(state, CARDS) : null;
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
export function setCardChoice(state, key, value) {
  const all = { ...readCardChoices(state), [key]: value };
  const keep = Object.entries(all).slice(-2000);
  state.writeAtomic(CARDS, JSON.stringify(Object.fromEntries(keep)));
}
