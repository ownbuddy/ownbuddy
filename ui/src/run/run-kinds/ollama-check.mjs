// The two run kinds of the "Set up Ollama" page. Both always go to Ollama (ALWAYS in ../ai-choice.mjs), whatever the person
// chose, and hold nothing personal.
//   ollama-look: which models are on this computer? No text is sent and no model is started. params: none.
//   ollama-check: a small real task with a made-up bill, because a model can say "ready" and still fail at a letter.
//     params: { model }. It passes only when the amount and the day are right.
import { textOf } from './shared.mjs';

export const CHECK_PROMPT = `Read this made-up bill and answer with one line of JSON and nothing else: {"amount":"the amount to pay as a number, like 12.50","date":"YYYY-MM-DD the last day to pay"}
BILL:
"""
Example Water Works, 21 December 2026
Customer number 000-EXAMPLE. Already paid this year: 310.00 euros.
Your yearly bill is now 84.20 euros. Please pay by 15 January 2027.
"""`;
export const WRONG = 'This model answered, but it got a small test bill wrong. It would make mistakes with your letters too. Choose a bigger model.';

const base = { program: 'claude', scope: 'noTools', files: false, tempCwd: true, maxTurns: 1 };

export const lookKind = {
  name: 'ollama-look',
  lane: 'claude', // the lane of every AI run
  timeoutMs: 20000,
  build: () => ({ ...base, list: true, prompt: 'Which models are on this computer?', label: 'Look for Ollama' }), // the prompt is never sent
  finalize: (output) => ({ artifacts: { 'models.json': textOf(output) } }),
};

export const checkKind = {
  name: 'ollama-check',
  lane: 'claude',
  timeoutMs: 300000, // the first answer also loads the model
  build: (params) => (params?.model ? { ...base, ollamaModel: String(params.model), prompt: CHECK_PROMPT, label: 'Test Ollama' } : { error: 'Choose a model first.' }),
  finalize(output) {
    let v = null;
    try { v = JSON.parse(/\{[\s\S]*\}/.exec(textOf(output))?.[0] ?? 'null'); } catch { v = null; }
    return Number(String(v?.amount ?? '').replace(',', '.').replace(/[^\d.]/g, '')) === 84.2 && v?.date === '2027-01-15' ? {} : { error: WRONG };
  },
};
