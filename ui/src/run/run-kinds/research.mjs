// Run kind "research": look into the user's own work (a link or a short description) and say how to use it in the search.
// Web access and NO personal files: the run gets the target text only (claude-args.mjs gives it no --add-dir). Read only; the answer is shown on the run page and nothing is proposed.
import { cleanText } from '../kinds/common.mjs';
import { TIMEOUT_MS, claudeRun, textOf } from './shared.mjs';

export const runKind = {
  name: 'research',
  lane: 'claude',
  timeoutMs: TIMEOUT_MS,
  // params: { target } (a link or a short description)
  build(params, env) {
    const target = cleanText(params?.target, 500);
    if (!target) return { error: 'Say what to look into' };
    return claudeRun({ scope: 'networkReadOnly', kind: 'research', input: target, env: null, label: 'Research my own work' });
  },
  finalize(output) {
    const text = textOf(output).trim();
    return { artifacts: text ? { 'research.md': text } : {}, proposal: null };
  },
};
