// Run kind "codex-check": the smallest possible Codex call, to learn whether Codex is signed in and answers.
// The prompt is one fixed sentence with nothing personal. It always goes to Codex (ALWAYS in ../ai-choice.mjs), whatever the
// person chose. The result comes only from how the run ends (../../data/codex-state.mjs), never from what Codex wrote.
// params: none. Started by the "Test Codex" button and after a sign in that worked.
export const CHECK_PROMPT = 'Reply with the single word: ready';

export const runKind = {
  name: 'codex-check',
  lane: 'claude', // the lane of every AI run
  timeoutMs: 60000,
  build() {
    return { program: 'claude', prompt: CHECK_PROMPT, scope: 'noTools', files: false, tempCwd: true, maxTurns: 1, label: 'Test Codex' };
  },
  finalize: () => ({}),
};
