// What Copilot writes (`--output-format json`), one line at a time. Only what is listed here is allowed: anything else,
// known or not, is 'blocked' (the tripwire). Copilot's own words are never passed on, only our fixed sentences.
import { FAILED, LIMIT, NOT_ALLOWED, NO_NETWORK, REJECTED, SIGNED_OUT, TOO_LONG } from './providers/copilot-words.mjs';

// Copilot takes what follows an "@" as a file to attach, in more forms than can be listed. So no "@" reaches it: each one
// goes as the full width sign, and is put back in the answer.
const WIDE_AT = '\uFF20';
export const harmless = (prompt) => String(prompt).replaceAll('@', WIDE_AT);

// Ignored and never saved: seen in a good run, or listed by Copilot itself and only text or numbers.
const IGNORED = new Set(['session.start', 'session.tools_updated', 'session.skills_loaded', 'session.info', 'instruction.update', 'user.message',
  'assistant.turn_start', 'model.call_start', 'assistant.message_start', 'assistant.message_delta', 'model.call_finished', 'model.call_final_result',
  'assistant.turn_end', 'session.usage_checkpoint', 'assistant.idle', 'assistant.reasoning', 'assistant.reasoning_delta', 'assistant.streaming_delta',
  'assistant.usage', 'session.usage_info', 'session.usage_record', 'session.quota_observation', 'session.title_changed', 'session.warning',
  'session.idle', 'session.shutdown']);
const FAILURES = new Set(['model.call_failure', 'session.error', 'assistant.turn_retry']);
// The only fields an answer may have. serverTools, fusion and citations are not among them.
const TOP = new Set(['type', 'data', 'id', 'timestamp', 'parentId', 'ephemeral']);
const PLAIN = new Set(['apiCallId', 'chunkCount', 'chunkIndex', 'clientRequestId', 'content', 'encryptedContent', 'interactionId', 'messageId', 'model',
  'originatingMessageId', 'outputTokens', 'phase', 'providerId', 'reasoningBlocks', 'reasoningOpaque', 'reasoningText', 'reasoningWireField', 'requestId',
  'rte', 'serviceRequestId', 'toolRequests', 'turnId']);
const MUST_BE_EMPTY = ['attachments', 'toolRequests', 'serverTools', 'fusion', 'citations']; // on every line, in its data and beside it

const blocked = () => [{ type: 'blocked' }];
const result = (ok, text = '', more) => ({ type: 'result', ok, text, usd: null, tokens: null, ...more });
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const empty = (v) => v === undefined || v === null || (Array.isArray(v) && v.length === 0);

function why(type, d) {
  const is = (...kinds) => kinds.includes(d.errorType);
  const status = d.statusCode;
  if (status === 429 || status === 402 || is('quota', 'rate_limit') || d.errorCode === 'quota_exceeded' || d.reason === 'rate_limit') return LIMIT;
  if (status === 401 || is('authentication')) return REJECTED;
  if (status === 403 || is('authorization', 'policy')) return NOT_ALLOWED;
  if (status === 413 || is('context_limit')) return TOO_LONG;
  return type === 'model.call_failure' && !status ? NO_NETWORK : FAILED;
}

export function parseCopilotLine(line) {
  if (!String(line).trim()) return [];
  let o;
  try { o = JSON.parse(line); } catch { return blocked(); }
  if (!isMap(o) || (o.data !== undefined && !isMap(o.data))) return blocked();
  const d = o.data ?? {};
  if (Object.hasOwn(o, 'agentId') || Object.hasOwn(d, 'agentId') || (d.turnId !== undefined && d.turnId !== '0')) return blocked();
  if (!MUST_BE_EMPTY.every((k) => empty(d[k]) && empty(o[k]))) return blocked();
  if (IGNORED.has(o.type)) return [];
  if (FAILURES.has(o.type)) return [result(false, why(o.type, d), { stop: true })]; // stopped at the first one
  switch (o.type) {
    case 'session.mcp_servers_loaded':
      return Array.isArray(d.servers) && d.servers.every((s) => s?.status === 'disabled') ? [] : blocked();
    case 'assistant.message': {
      const known = Object.keys(o).every((k) => TOP.has(k)) && Object.keys(d).every((k) => PLAIN.has(k));
      if (!known || typeof d.content !== 'string') return blocked();
      // A long answer comes in parts: every part after the first one adds to it.
      return [{ type: 'text', text: d.content.replaceAll(WIDE_AT, '@').slice(0, 200000), ...(d.chunkIndex > 0 && { more: true }) }];
    }
    case 'result':
      // another exit code says nothing about why: the error output may (heard), else the adapter's sentence
      return typeof o.exitCode === 'number' ? [result(o.exitCode === 0)] : blocked();
    default:
      return blocked();
  }
}

// The fixed sentences Copilot writes on its error output: no sign in, refused by policy, and, when it could not check the
// sign in, a 401 or no network. Gives our sentence, or ''. Only "no sign in" may say that nothing was sent.
export function heardCopilot(text) {
  if (text.includes('No authentication information found')) return SIGNED_OUT;
  if (/Failed to fetch [^\n]*user login \(401\)/.test(text)) return REJECTED;
  if (/Failed to fetch [^\n]*user login: network fetch failed/.test(text)) return NO_NETWORK;
  return text.includes('Access denied by policy settings') ? NOT_ALLOWED : '';
}
