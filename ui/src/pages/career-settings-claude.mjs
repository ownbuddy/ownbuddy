// The Claude section of Settings (C79): where Claude Code is found, the saved choice, how many runs go at once.
// Settings (W4) imports claudeSection by name. The other AIs are named as under development.
import { join } from 'node:path';
import { html, section, details } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { signInButton } from './sign-in-box.mjs';
import { NOT_READY } from './settings-ai.mjs';
import { candidatePaths, lanesFrom, readSettings, resolveClaude, usableBinary, MAX_LANES, MIN_LANES } from '../run/claude.mjs';
import { here } from '../phone/words.mjs';

// ctx: { dataDir, csrf }. Returns safe HTML.
export function claudeSection(ctx, { home } = {}) {
  const stateDir = join(ctx.dataDir, 'ui-state');
  const settings = readSettings(stateDir);
  const places = candidatePaths(home);
  const found = resolveClaude({ stateDir, home, ...(ctx.claudeFind ?? {}) }); // claudeFind: tests only
  const lanes = lanesFrom(settings);
  const lanesOpts = Array.from({ length: MAX_LANES - MIN_LANES + 1 }, (_, i) => MIN_LANES + i);
  return section('Claude Code', () => html`<div class="card claude-choice">
<p>${found.path ? 'Claude Code is ready.' : 'Claude Code was not found in any of the fixed places. Open Getting ready to add it.'}</p>
${found.path ? signInButton(ctx, '', 'btn-secondary') : ''}
<form method="post" action="/career/do/claude-set">${csrfInput(ctx.csrf)}
${details(here('Where Claude Code is on this computer'), html`${found.path ? html`<p>In use: <code>${found.path}</code>${found.source === 'chosen' ? ' (your choice)' : ''}</p>` : ''}<label>Program <select name="claudePath"><option value="">Use the first one found</option>${places.map((p) => (settings.claudePath === p ? html`<option value="${p}" selected>${p}${usableBinary(p) ? '' : ' (not found)'}</option>` : html`<option value="${p}">${p}${usableBinary(p) ? '' : ' (not found)'}</option>`))}</select></label>`)}
<label>Claude runs at the same time <select name="lanes">${lanesOpts.map((n) => (n === lanes ? html`<option value="${n}" selected>${n}</option>` : html`<option value="${n}">${n}</option>`))}</select></label>
<button type="submit" class="btn btn-primary">Save</button></form>
<p class="note">Claude runs use your own Claude sign in and your own plan. They can read files and, for some jobs, the web. They can never change a file.</p>
<p class="note">Other AIs are under development: ${NOT_READY.map(([name]) => name).filter((name) => !(name === 'Codex' && ctx.signIn?.hasCodex)).join(', ')}.</p>
</div>`);
}
