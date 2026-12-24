// Inbox actions: skip a line, restore a skipped line. The form sends the line number only; the address
// comes from the line itself and the plan keeps the line text for the stale check.
import { readInbox, canAct } from '../data/inbox.mjs';
import { one } from '../http.mjs';

function pickLine(fields, ctx, wantSkipped) {
  const n = one(fields, 'line').trim();
  if (!/^\d{1,7}$/.test(n)) return { error: 'The line must be a number.' };
  const inbox = readInbox(ctx.dataDir, ctx.today);
  if (inbox.state !== 'ok') return { error: 'There is no inbox file.' };
  const item = inbox.items.find((i) => i.line === Number(n));
  if (!item) return { error: `There is no inbox line ${n}.` };
  if (item.blocked || !/^https?:\/\//i.test(item.url)) return { error: 'This line has no web address.' };
  if (!canAct(item)) return { error: 'This line cannot be changed from here: its first part is not just a web address, or the address is used more than once in the file.' };
  if (item.skipped !== wantSkipped) return { error: wantSkipped ? 'This line is not skipped.' : 'This line is already skipped.' };
  return { item };
}

const text = (i) => `Line ${i.line}, ${i.company || '(no company)'}, ${i.role || '(no role)'}`;

function make(wantSkipped) {
  return {
    validate(fields, ctx) {
      const r = pickLine(fields, ctx, wantSkipped);
      return r.error ? r : { args: { line: r.item.line, text: r.item.text, url: r.item.url, company: r.item.company, role: r.item.role } };
    },
    plan(a) {
      const item = { line: a.line, text: a.text, company: a.company, role: a.role };
      return {
        sentence: wantSkipped ? `Restore inbox ${text(item)} to the open list.` : `Skip inbox ${text(item)}.`,
        rows: [text(item)],
        warning: null,
        steps: [{ kind: 'inboxSkip', params: { url: a.url, ...(wantSkipped ? { undo: true } : {}) } }],
        dry: null,
        snapshot: { lines: [{ line: a.line, text: a.text }] },
        logArgs: { line: a.line, url: a.url },
        undo: wantSkipped ? null : { action: 'inbox-restore', fields: { line: String(a.line) }, label: 'Undo this skip' },
      };
    },
  };
}

export const actions = { 'inbox-skip': make(false), 'inbox-restore': make(true) };
