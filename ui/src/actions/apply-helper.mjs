// Actions for the form helper. Starting a run (read, draft answers, fill, go through the steps) uses run-start.
// Marking an application Applied uses the status action. Nothing here sends a form.
// drafts: POST /career/draft/apply-helper keeps the answers you type, in the state folder only (no confirmation page).
import { one, HttpError } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { applyUrl, answersKey, answersName, NUM } from '../run/run-kinds/apply-shared.mjs';

export const MAX_ANSWERS = 120;
const MAX_ANSWER = 4000;
const MAX_LABEL = 200;

const clean = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max); // eslint-disable-line no-control-regex

export const backTo = ({ n, url }) => (NUM.test(String(n ?? '')) ? `/career/apply-helper?n=${Number(n)}` : `/career/apply-helper?url=${encodeURIComponent(url)}`);

// The form helper page address this draft belongs to, or an error.
function target(f) {
  const nRaw = one(f, 'n').trim();
  const url = applyUrl(one(f, 'url').trim());
  if (nRaw && !NUM.test(nRaw)) throw new HttpError(400, 'The application number is not a number.');
  if (!nRaw && !url) throw new HttpError(400, 'Give an application number or a web address that starts with https.');
  const key = answersKey({ n: nRaw, url });
  return { n: nRaw, url: url ?? '', key };
}

function load(ctx, key) {
  try {
    const j = JSON.parse(ctx.state.readText(answersName(key)) ?? 'null');
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch { return {}; }
}

async function draft(ctx) {
  if (!ctx.state || typeof ctx.state.writeAtomic !== 'function') throw new HttpError(503, 'The state folder is not available.');
  const f = ctx.fields;
  const t = target(f);
  const op = one(f, 'op');
  let answers = load(ctx, t.key);
  if (op === 'save') {
    // Fields come as pairs lab0/val0, lab1/val1, so a label never has to be a field name.
    const next = {};
    for (let i = 0; i < MAX_ANSWERS; i++) {
      const label = clean(one(f, `lab${i}`), MAX_LABEL).trim();
      if (!label) continue;
      const value = clean(one(f, `val${i}`), MAX_ANSWER).trim();
      if (value) next[label] = value;
    }
    answers = next;
  } else if (op === 'use-run') {
    const runId = one(f, 'runId');
    if (!RUN_ID_RE.test(runId)) throw new HttpError(400, 'That run is not known.');
    const run = ctx.runs?.get(runId);
    if (!run || run.kind !== 'apply-prefill' || run.status !== 'done') throw new HttpError(400, 'That run has no answers.');
    let got = null;
    try { got = JSON.parse(ctx.runs.readFile(runId, 'answers.json') ?? 'null'); } catch { got = null; }
    if (!got || typeof got !== 'object' || Array.isArray(got)) throw new HttpError(400, 'That run has no answers.');
    // Answers you already wrote win over the draft.
    answers = { ...Object.fromEntries(Object.entries(got).slice(0, MAX_ANSWERS).map(([k, v]) => [clean(k, MAX_LABEL), clean(v, MAX_ANSWER)])), ...answers };
  } else if (op === 'clear') {
    answers = {};
  } else {
    throw new HttpError(400, 'That change is not on the list.');
  }
  ctx.state.writeAtomic(answersName(t.key), `${JSON.stringify(answers, null, 2)}\n`);
  return { redirect: backTo(t) };
}

export const actions = {};
export const drafts = { 'apply-helper': draft };
