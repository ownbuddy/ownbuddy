// Claude Code as the AI behind a run. Only calls the Claude files beside this folder.
import { planClaudeRun } from '../claude-launch.mjs';
import { resolveClaude } from '../claude.mjs';
import { parseStreamLine, runErrorHint } from '../stream.mjs';

export const provider = Object.freeze({
  id: 'claude', // saved in the run as r.ai and r.cli
  label: 'Claude',
  can: ['text', 'files', 'web'],
  // Fixed places only, never from a request: the three values are named so nothing else in opts reaches the search.
  find: ({ stateDir, claudePath, home }) => resolveClaude({ stateDir, claudePath, home }),
  missing: 'Claude Code is not installed on this Mac. Open Getting ready to see how to install it.',
  plan: planClaudeRun, // (b, opts, runId) -> { argv, cwd, cleanup }; checks its own argv and throws when unsafe
  parseLine: parseStreamLine,
  hint: runErrorHint,
});
