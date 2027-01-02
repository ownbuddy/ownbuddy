// Run kind "copilot-check": the smallest possible Copilot call, to learn whether Copilot is signed in and answers.
// The prompt is one fixed sentence with nothing personal. It must always go to Copilot, whatever the person chose.
// params: none. Only listed where there is a Copilot adapter (index.mjs).
export const CHECK_PROMPT = 'Reply with the single word: ready';

export const runKind = {
  name: 'copilot-check',
  lane: 'claude', // the lane of every AI run
  timeoutMs: 60000,
  build() {
    return { program: 'claude', prompt: CHECK_PROMPT, scope: 'noTools', files: false, tempCwd: true, maxTurns: 1, label: 'Test Copilot' };
  },
  finalize: () => ({}),
};
