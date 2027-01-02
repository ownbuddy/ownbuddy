// A finished score that is not saved yet: one line on Next up and on Today, so it is not lost when the person left its page.
import { join } from 'node:path';
import { html } from '../html.mjs';
import { attempt } from '../files.mjs';
import { createDecisions, needsYou } from '../tasks/tasks.mjs';

// word: what the page calls a score ("match" in the new look, "score" in the classic one).
export function waitingMatches(ctx, word) {
  const list = attempt(() => { const done = createDecisions(join(ctx.dataDir, 'ui-state')).all(); return (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'evaluate' && needsYou(r, done)); }).value ?? [];
  if (!list.length) return '';
  const many = word === 'match' ? 'matches' : `${word}s`;
  return html`<p class="notice notice-info">${list.length === 1 ? `A ${word} is ready and not saved yet.` : `${list.length} ${many} are ready and not saved yet.`} <a href="${list.length === 1 ? `/career/runs/${list[0].id}` : '/tasks'}">${list.length === 1 ? `See the ${word}` : 'See them'}</a></p>`;
}
