// Stages the text a confirmed change pipes to its script: a file in a new folder of ui-state/inputs (UI bookkeeping only).
// Returns { inputId, file }. The text is never put in the action log.
import { newId } from '../state.mjs';

export function stage(ctx, file, text) {
  const inputId = newId();
  ctx.state.writeInput(inputId, file, typeof text === 'string' ? text : JSON.stringify(text));
  return { inputId, file };
}
