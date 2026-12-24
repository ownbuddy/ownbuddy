// Run kind "claude-check": the smallest possible Claude call, to learn whether Claude is signed in.
// The prompt is one fixed sentence with nothing personal. The run reads no file and uses no tool (scope noTools, no data folder),
// starts in a fresh empty temp folder, and uses the small model for one turn. The result comes only from how the run ends
// (see recordClaudeRun), never from what the model wrote. params: none. Started only by the "Check Claude" button.
export const CHECK_PROMPT = 'Reply with the single word: ready';

export const runKind = {
  name: 'claude-check',
  lane: 'claude',
  timeoutMs: 60000,
  build() {
    return { program: 'claude', prompt: CHECK_PROMPT, scope: 'noTools', files: false, tempCwd: true, model: 'haiku', maxTurns: 1, label: 'Check that Claude is signed in' };
  },
  finalize: () => ({}),
};
