// The one call to Ollama, a program on this computer that runs AI models. Started with node by the runs manager: the model name
// is the only argument (without one it only lists the models that are here, and sends nothing), the prompt comes on stdin (so it is not in the Mac's list of running programs), and the answer
// goes to stdout as one JSON event per line. The text is sent to the Ollama address on this Mac: the host and port are
// the constants below, and no setting, argument or environment variable changes them. No proxy is used, no redirect is
// followed, no tools are offered to the model, and this script opens no file. A model that Ollama says it runs on its own
// computers is refused before the text is sent. What Ollama does with the text after that is up to Ollama.
// Ollama does not always keep to num_ctx and truncate: false (its MLX engine ignores both), so the size is checked
// again from Ollama's own token counts. Anything that is not a whole answer is a failure.
import { request } from 'node:http';

const HOST = '127.0.0.1';
const PORT = 11434;
const NUM_CTX = 32768; // room for the longest Ownbuddy prompt, the thinking and the answer; a smaller model limits it more
// A token count below one per this many characters means Ollama read only part of the text. Measured
// on qwen3.6:35b-a3b, after squeezing: English and German letters 4.4 characters per token, long German words 4.8,
// tables under 2, and a made-up list of very long words 10.2 (the worst). 15 leaves room, so honest text is not refused.
const CHARS_PER_TOKEN_AT_MOST = 15;
// Natural text measured at most 4.8 characters per token, so more than this many for each token of the limit cannot fit.
const CHARS_PER_TOKEN_TO_FIT = 5;
// Text cut to fit counts at, or a few tokens under, the limit. Denser text than the estimate above (a table, about 2
// characters per token) gets that far, so a prompt that leaves less than this many tokens free is taken as cut.
const ROOM_AT_LEAST = 32;
const MAX_ANSWER = 200000;
const MAX_REPLY = 10 * 1024 * 1024;

// The name the person chose, and the name Ollama is asked for: with ":local" Ollama itself refuses a model that runs
// somewhere else, before any text is passed on.
const model = String(process.argv[2] ?? '').replace(/:local$/i, '');
const asked = `${model}:local`;
const OLDEST = [0, 18]; // the first Ollama Ownbuddy relies on to know ":local"
const NOT_OPEN = 'Ollama is not open, so nothing was sent. Open the Ollama app, wait a few seconds, then try again.';
const NOT_HERE = `The model "${model}" is not downloaded on this computer, so nothing was sent. Download it in Ollama, or choose a model you already have.`;
const CLOUD = `The model "${model}" runs on Ollama's computers, not on this computer, so nothing was sent. Choose a model that is downloaded on this computer.`;
const WENT_OUT = `Ollama ran the model "${model}" on its own computers, not on this computer, so the answer was thrown away. Choose a model that is downloaded on this computer.`;
const TOO_LONG = 'This is too long for Ollama to read in one go, so there is no answer. Try again with a shorter text.';
const CUT = 'Ollama ran out of room before the answer was finished, so nothing was kept. Try again with a shorter text.';
const STOPPED = 'Ollama stopped before the answer was finished, so nothing was kept. Check that Ollama is still open, then try again.';
const REFUSED = 'Ollama could not answer. Close Ollama, open it again, then try once more.';
const EMPTY = 'Ollama gave no answer. Try again.';
const NOT_SENT = 'This is too long for Ollama to read in one go, so nothing was sent. Try again with a shorter text.';
const UPDATE = 'Ollama needs an update before Ownbuddy can use it, so nothing was sent. Update the Ollama app, then try again.';
const PART_READ = 'Ollama read only part of the text, so nothing was kept. Try again with a shorter text.';
const UNKNOWN = 'Ollama did not describe the model as Ownbuddy expects, so nothing was sent. Update Ollama, then try again.';
const ODD = 'Ollama sent an answer that Ownbuddy could not read, so nothing was kept. Try again.';

let sent = false; // true from the moment the text goes to Ollama
class Plain extends Error {} // its message is the sentence the person reads
const emit = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`);
const remote = (v) => !!(v?.remote_host || v?.remote_model);
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// Ollama's error text can repeat the prompt, so only the status and the kind of error are written down.
const whyRefused = (status, text) => {
  const long = /context|too long|too large|exceed/i.test(String(text));
  process.stderr.write(`Ollama error: status ${Number(status)}, type ${long ? 'too-long' : 'other'}\n`);
  return long ? TOO_LONG : REFUSED;
};

// The length that says something about the token count: white space runs and short repeats ("----", "-+-+") are
// squeezed out, because a model packs thousands of them into a few tokens.
// Qwen's models read every digit as a token of its own, so a long table of numbers fills the limit much sooner.
const tooManyDigits = (prompt, family, limit) => /qwen/i.test(family) && (prompt.match(/\d/g)?.length ?? 0) > limit;
const squeezedLength = (prompt) => prompt.replace(/\s+/g, ' ').replace(/([\s\S]{1,8}?)\1{2,}/g, '$1$1').length;

// One POST. Resolves with the response. A redirect is just a status that is not 200.
function post(path, body) {
  return new Promise((ok, no) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = request({ host: HOST, port: PORT, path, method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': data.length } }, ok);
    req.on('error', no);
    req.end(data);
  });
}

async function readAll(res) {
  let text = '';
  res.setEncoding('utf8');
  for await (const chunk of res) {
    text += chunk;
    if (text.length > MAX_REPLY) throw new Plain(REFUSED);
  }
  return text;
}

// Which Ollama is this, and which models are here? The one GET: it carries nothing.
function ask(path) {
  return new Promise((ok, no) => {
    const req = request({ host: HOST, port: PORT, path, method: 'GET', agent: false }, ok);
    req.on('error', no);
    req.end();
  });
}

async function checkVersion() {
  let status;
  let text;
  try {
    const res = await ask('/api/version');
    status = res.statusCode;
    text = await readAll(res);
  } catch (e) { throw e instanceof Plain ? e : new Plain(NOT_OPEN); }
  let version;
  try { version = JSON.parse(text)?.version; } catch { version = null; }
  const found = status === 200 && typeof version === 'string' ? /^(\d+)\.(\d+)\.\d+/.exec(version) : null;
  if (!found || Number(found[1]) < OLDEST[0] || (Number(found[1]) === OLDEST[0] && Number(found[2]) < OLDEST[1])) throw new Plain(UPDATE);
}

// Right before every run: is the model downloaded here, and does it run here?
async function checkModel() {
  if (/(:|-)cloud$/i.test(model)) throw new Plain(CLOUD);
  await checkVersion();
  let status;
  let text;
  try {
    const res = await post('/api/show', { model: asked });
    status = res.statusCode;
    text = await readAll(res);
  } catch (e) { throw e instanceof Plain ? e : new Plain(NOT_OPEN); }
  if (status === 404) throw new Plain(NOT_HERE);
  let info;
  try { info = JSON.parse(text); } catch { info = null; }
  if (status !== 200) throw new Plain(REFUSED);
  if (remote(info)) throw new Plain(CLOUD);
  const context = info?.model_info?.[`${info?.model_info?.['general.architecture']}.context_length`];
  if (!isMap(info) || !isMap(info.details) || !isMap(info.model_info) || !Array.isArray(info.capabilities) || !Number.isInteger(context) || context < 1) throw new Plain(UNKNOWN);
  return { thinks: info.capabilities.includes('thinking'), numCtx: Math.min(context, NUM_CTX), family: String(info.details.family) };
}

// The models downloaded on this computer that can write text, as JSON: [{ name, size }]. One that runs elsewhere is left out.
async function listModels() {
  await checkVersion();
  let v;
  try {
    const res = await ask('/api/tags');
    v = res.statusCode === 200 ? JSON.parse(await readAll(res)) : null;
  } catch { v = null; }
  if (!Array.isArray(v?.models)) throw new Plain(UNKNOWN);
  const here = v.models.filter((m) => typeof m?.name === 'string' && m.name.length <= 200 && !remote(m) && !/(:|-)cloud$/i.test(m.name) && Number.isSafeInteger(m.size) && m.size > 0
    && (!Array.isArray(m.capabilities) || m.capabilities.includes('completion')));
  emit({ type: 'result', ok: true, subtype: 'success', text: JSON.stringify(here.slice(0, 100).map((m) => ({ name: m.name, size: m.size }))), usd: null, tokens: null });
}

async function chat(prompt, numCtx) {
  const res = await post('/api/chat', { model: asked, messages: [{ role: 'user', content: prompt }], stream: true, truncate: false, shift: false, options: { num_ctx: numCtx } });
  if (res.statusCode !== 200) throw new Plain(whyRefused(res.statusCode, await readAll(res)));
  res.setEncoding('utf8');
  let buf = '';
  let content = '';
  let last = null;
  let thought = false; // thinking that came apart from the answer
  let said = '';
  let beat = 0;
  const step = (label) => { if (said !== label) { said = label; emit({ type: 'step', label }); } };
  for await (const chunk of res) {
    buf += chunk;
    if (buf.length > MAX_REPLY) throw new Plain(REFUSED);
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      if (last) throw new Plain(ODD); // nothing may follow the end
      const o = JSON.parse(line);
      if (o.error) throw new Plain(whyRefused(res.statusCode, o.error));
      if (remote(o)) throw new Plain(WENT_OUT);
      const { content: piece = '', thinking, tool_calls: tools } = o.message ?? {};
      if (typeof piece !== 'string' || tools !== undefined) throw new Plain(ODD);
      // thinking is never kept: only the content is the answer
      if (thinking) { thought = true; step('The model is thinking'); }
      if (piece) { step('Writing the answer'); content += piece; }
      if (content.length > MAX_ANSWER) throw new Plain(CUT);
      if (o.done === true) last = o;
    }
    if (Date.now() - beat > 1000) { beat = Date.now(); emit({ type: 'beat' }); } // a sign of life for the run
  }
  if (last && buf.trim()) throw new Plain(ODD);
  return { content, last, thought };
}

// Some models write their thinking into the answer: between <think> marks, or (when the opening mark was part of the
// question to the model, and no thinking came apart) before a closing mark. Otherwise a mark is just part of the answer.
// Known limit: a thinking model that sent no thinking apart and only mentions </think> in its answer loses the text
// before the mark. It looks exactly like leaked thinking, and showing thinking as the answer would be worse.
function withoutThinking(content, loose) {
  const a = content.trimStart();
  if (!a.startsWith('<think>') && !(loose && a.includes('</think>'))) return a.trim();
  const at = a.indexOf('</think>');
  return at < 0 ? '' : a.slice(at + '</think>'.length).trim();
}

async function main() {
  if (!model) return listModels();
  let prompt = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) prompt += chunk;
  const { thinks, numCtx, family } = await checkModel();
  const length = squeezedLength(prompt);
  if (length / CHARS_PER_TOKEN_TO_FIT > numCtx || tooManyDigits(prompt, family, numCtx)) throw new Plain(NOT_SENT);
  emit({ type: 'step', label: `Asking ${model} through Ollama` });
  sent = true;
  const { content, last, thought } = await chat(prompt, numCtx);
  const read = last?.prompt_eval_count;
  if (!Number.isInteger(read) || read < 1) throw new Plain(STOPPED);
  const { eval_count: written = 0 } = last; // left out when zero
  if (!Number.isInteger(written) || written < 0) throw new Plain(ODD);
  const tokens = read + written;
  if (tokens > numCtx || read > numCtx - ROOM_AT_LEAST) throw new Plain(TOO_LONG);
  if (read < Math.floor(length / CHARS_PER_TOKEN_AT_MOST)) throw new Plain(PART_READ); // the count includes what Ollama had cached
  if (last.done_reason !== 'stop') throw new Plain(last.done_reason === 'length' ? CUT : STOPPED);
  const answer = withoutThinking(content, thinks && !thought);
  if (!answer) throw new Plain(EMPTY);
  emit({ type: 'text', text: answer });
  emit({ type: 'result', ok: true, subtype: 'success', text: answer, usd: null, tokens });
}

main().catch((e) => {
  if (!(e instanceof Plain)) process.stderr.write(`Ollama call failed: ${String(e?.code ?? e?.name).slice(0, 60)}\n`);
  emit({ type: 'result', ok: false, subtype: 'error', text: e instanceof Plain ? e.message : STOPPED, usd: null, tokens: null, ...(!sent && { sent: false }) });
  process.exitCode = 1;
  process.stdin.destroy();
});
