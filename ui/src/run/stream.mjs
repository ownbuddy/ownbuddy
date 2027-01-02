// Reads the stream of a Claude run (one JSON object per line) into plain events, and explains why a run failed.

// Length of the trailing part of buf that could be the start of opener (kept back until more text comes).
export function pendingOpenerLen(buf, opener) {
  const max = Math.min(buf.length, opener.length - 1);
  for (let k = max; k > 0; k -= 1) if (buf.endsWith(opener.slice(0, k))) return k;
  return 0;
}

const cap = (s, n) => String(s ?? '').slice(0, n);

// One line of the stream -> a list of events: { type: 'init'|'text'|'step'|'writing'|'result'|'raw', ... }.
// Partial message deltas are ignored (the full message follows), except that an answer begins: a long one takes minutes.
export function parseStreamLine(line) {
  const text = String(line ?? '').trim();
  if (!text) return [];
  let o;
  try { o = JSON.parse(text); } catch { return [{ type: 'raw', text: cap(text, 500) }]; }
  if (!o || typeof o !== 'object') return [{ type: 'raw', text: cap(text, 500) }];
  if (o.type === 'system' && o.subtype === 'init') return [{ type: 'init', session: cap(o.session_id, 80) }];
  if (o.type === 'stream_event') return o.event?.type === 'content_block_start' && o.event.content_block?.type === 'text' ? [{ type: 'writing' }] : [];
  if (o.type === 'assistant' && Array.isArray(o.message?.content)) {
    const out = [];
    for (const c of o.message.content) {
      if (c?.type === 'text' && typeof c.text === 'string') out.push({ type: 'text', text: cap(c.text, 20000) });
      else if (c?.type === 'tool_use') out.push({ type: 'step', label: `Using ${cap(c.name, 40)}${c.input && typeof c.input === 'object' ? stepTarget(c.input) : ''}` });
    }
    return out;
  }
  if (o.type === 'result') {
    const u = o.usage && typeof o.usage === 'object' ? o.usage : {};
    const tokens = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']
      .reduce((s, k) => s + (Number.isFinite(u[k]) ? u[k] : 0), 0);
    return [{
      type: 'result',
      ok: o.subtype === 'success' && o.is_error !== true,
      subtype: cap(o.subtype, 60),
      text: typeof o.result === 'string' ? cap(o.result, 200000) : '',
      usd: Number.isFinite(o.total_cost_usd) ? o.total_cost_usd : null,
      tokens: tokens > 0 ? tokens : null,
    }];
  }
  return [];
}

function stepTarget(input) {
  const v = input.file_path ?? input.path ?? input.url ?? input.pattern ?? input.query ?? '';
  return typeof v === 'string' && v ? `: ${cap(v, 120)}` : '';
}

// Splits a stream into lines as chunks arrive. push(chunk) -> complete lines; end() -> the last partial line.
export function lineSplitter() {
  let buf = '';
  return {
    push(chunk) {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      return lines;
    },
    end() { const r = buf; buf = ''; return r ? [r] : []; },
  };
}

// Why a run failed: looks only at the final error label (never at what the model wrote).
const AUTH = /authenticat\w*|login|sign[ -]?in|credential|api[ -]?key|unauthorized|not logged in|no claude|oauth|token (has )?expired|\/login/i;
export function runErrorHint(run) {
  if (!run || (run.status !== 'failed' && run.status !== 'interrupted')) return null;
  if (run.status === 'interrupted') return { kind: 'interrupted', text: 'The run was interrupted when the server stopped. Start it again.' };
  const label = String(run.error ?? '');
  if (/not installed on this (?:mac|computer)|was not found on this (?:mac|computer)/i.test(label)) return { kind: 'missing', text: 'Claude Code is not installed on this computer. Open Getting ready to see how to install it.' };
  if (AUTH.test(label)) return { kind: 'auth', text: 'Claude is not signed in. Press Sign in to Claude, then try again.' };
  if (/took too long|timed out/i.test(label)) return { kind: 'timeout', text: 'The run took too long and was stopped. Try again, or ask for a smaller job.' };
  if (/overloaded|API Error:? *5\d\d|internal server error/i.test(label)) return { kind: 'busy', text: 'Claude is very busy or has a problem on its side right now. Try again in a few minutes.' };
  if (/^\W*API Error/i.test(label)) return { kind: 'api', text: 'Claude answered with an error and could not finish. Try again in a few minutes.' };
  return null;
}

// Releases a run's resources after both the process and its follow-up work finish (copy of the old finalizer).
export function createRunFinalizer(child, release) {
  let closed = false;
  let finished = false;
  let released = false;
  const maybe = () => { if (closed && finished && !released) { released = true; release(); } };
  child.once('close', () => { closed = true; maybe(); });
  return () => { finished = true; maybe(); };
}
