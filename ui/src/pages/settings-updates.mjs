// Settings > Updates: the version you have, when it was checked, What's new with Update now, Later and Skip, the result
// of the last update and Undo for 7 days. Commit subjects are data: always escaped. Works without JavaScript.
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { readLook, lookNoticeSeen } from '../look/look.mjs';
import { updateView } from '../update-wiring.mjs';
import { lastResult } from '../actions/update.mjs';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { history, notOwnCopy, zipVersion, zipNotice, newNumber, cameFromOldLook } from '../../../scripts/update/update.mjs';

const btn = (ctx, action, label, cls = 'btn btn-secondary') => html`<form method="post" action="/career/do/${action}" class="gr-inline">${csrfInput(ctx.csrf)}<button type="submit" class="${cls}">${label}</button></form>`;
function ago(iso, now) {
  const m = Math.round((now - new Date(iso)) / 60000);
  if (!Number.isFinite(m) || m < 0) return '';
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}
const list = (title, items) => (items.length ? html`<h3>${title}</h3><ul class="blist">${items.map((t) => html`<li>${t}</li>`)}</ul>` : '');

export function updatesCard(ctx, now = new Date()) {
  const v = updateView(ctx.rootDir, ctx.dataDir, now);
  const c = v.cached;
  const q = ctx.query;
  const res = q?.get?.('result') === '1' && lastResult.value && now - lastResult.value.at < 10 * 60000 ? lastResult.value : null;
  const restarting = q?.get?.('restarting') === '1';
  const checked = q?.get?.('checked') === '1' && c?.checkedAt && now - new Date(c.failedAt || c.checkedAt) < 10 * 60000;
  const since = c?.headDate ? html`from ${c.headDate}` : html`<code>${String(c?.head ?? '').slice(0, 7)}</code>`;
  const version = c?.head ? html`<p>You have ${c.version ? html`version ${c.version}, ${since}` : html`the version ${since}`}.${c.checkedAt && q?.get?.('checked') !== '1' ? html` Checked ${ago(c.checkedAt, now)}.` : ''}</p>` : html`<p>Not checked yet.</p>`;
  let state;
  if (restarting) state = html`${raw('<meta http-equiv="refresh" content="6; url=/settings">')}<p class="notice notice-success" role="status">Updated. Ownbuddy is restarting and this page reloads in a few seconds.</p>`;
  else if (c && !c.ok) state = html`<p class="note">${c.reason}</p>`;
  else if (c?.failReason && (!c.behind || c.behind <= 0)) state = html`<p class="note">${c.failReason}</p>`;
  else if (c?.behind > 0) {
    const n = c.behind;
    const next = newNumber(c);
    const commits = html`${list('New', c.changes?.new ?? [])}${list('Fixed', c.changes?.fixed ?? [])}${c.changes?.more ? html`<p class="note">and ${String(c.changes.more)} more</p>` : ''}`;
    // A release with its own words shows them first; the list of commits is folded under it.
    const notes = next && Array.isArray(c.notes) ? c.notes.slice(0, 8) : [];
    state = html`<p><strong>${next ? `Version ${next} is ready` : 'A new version is ready'}</strong>, ${String(n)} ${n === 1 ? 'change' : 'changes'}.${v.show ? '' : ' You chose Later or Skip for it.'}</p>
${notes.length ? html`${list('What is new', notes)}<details class="fold"><summary>All changes</summary>${commits}</details>` : commits}
<p class="note">Your data is never touched: only the Ownbuddy code changes, and you can undo it for 7 days.</p>
<div class="row-actions row-actions-start update-actions">${btn(ctx, 'update-now', 'Update now', 'btn btn-primary')}${v.show ? html`${btn(ctx, 'update-later', 'Later')}${btn(ctx, 'update-skip', 'Skip this version', 'btn btn-quiet')}` : ''}</div>`;
  } else if (c) state = html`<p>You have the latest version.</p>`;
  else state = '';
  const result = res ? (res.ok
    ? html`<p class="notice notice-success" role="status">${res.reason || 'Done.'}</p>`
    : html`<div class="warning" role="alert"><p><strong>${res.cmd === 'connect' ? 'Updates were not turned on.' : `${res.cmd === 'undo' ? 'Undo' : 'The update'} did not start.`}</strong> ${res.problems.length ? res.problems.map((p) => p.text).join(' ') : res.reason}</p></div>`) : '';
  const undo = v.undo && !restarting ? html`<p>Updated ${ago(v.undo.at, now)}. ${btn(ctx, 'update-undo', 'Undo update', 'btn btn-quiet')}</p>` : '';
  const failNote = c?.ok && c.failReason && c.behind > 0 ? html`<p class="note">The last check could not reach GitHub, so this is from the check before.</p>` : '';
  // a failed check with nothing from before shows only its reason (below), never "latest version" too
  const checkedNote = checked && c.ok !== false && !restarting && !res ? html`<p class="notice notice-info" role="status">${c.failReason && c.failedAt && new Date(c.failedAt) >= new Date(c.checkedAt) ? c.failReason : c.behind > 0 ? 'Checked just now. A new version is ready.' : 'Checked just now. You have the latest version.'}</p>` : '';
  if (ctx.rootDir && zipVersion(ctx.rootDir)) return html`<section class="gr-settings" id="updates"><h2>Updates</h2>${result}<p>This copy came as a ZIP file, so it cannot update itself yet.</p><div class="row-actions row-actions-start update-actions">${btn(ctx, 'update-connect', 'Turn on updates', 'btn btn-primary')}</div></section>`;
  const alone = ctx.rootDir && existsSync(join(ctx.rootDir, 'scripts', 'update')) ? notOwnCopy(ctx.rootDir) : '';
  if (alone) return html`<section class="gr-settings" id="updates"><h2>Updates</h2>${result}<p>${alone}</p></section>`;
  const last = history({ root: ctx.rootDir, dataDir: ctx.dataDir })[0];
  const undone = last?.undone && now - new Date(last.undoneAt) < 10 * 60000 && !restarting ? html`<p class="notice notice-success" role="status">The update was undone. You have the version from before it.</p>` : '';
  return html`<section class="gr-settings" id="updates"><h2>Updates${v.show ? html` <span class="tag tag-info">New version</span>` : ''}</h2>${version}${checkedNote}${undone}${undone && res?.ok ? '' : result}${state}${failNote}${undo}
<div class="row-actions row-actions-start update-actions">${btn(ctx, 'update-check', 'Check now')}</div>
<p class="note">Ownbuddy checks for a new version when it starts and every hour. New versions come out about once a week at most, sooner only for an important fix. Automatic updates are off: nothing changes until you press Update now. In Claude, say "update".</p></section>`;
}

// Said once on Home to someone who updated into the new look, until they press Got it. A new person never sees it.
const neverOld = new Map(); // a "no" is kept until the code moves (git's own log file changes), so Home does not ask git each time
const moved = (root) => { try { const s = statSync(join(root, '.git', 'logs', 'HEAD')); return `${s.mtimeMs}/${s.size}`; } catch { return ''; } };
export function homeLookLine(ctx) {
  const key = `${ctx.rootDir}\n${ctx.dataDir}`;
  try {
    if ((ctx.look ?? readLook(ctx.dataDir)) !== 'route' || neverOld.get(key) === moved(ctx.rootDir) || lookNoticeSeen(ctx.dataDir)) return '';
    if (!cameFromOldLook({ root: ctx.rootDir, dataDir: ctx.dataDir })) { neverOld.set(key, moved(ctx.rootDir)); return ''; }
  } catch { return ''; }
  return html`<div class="notice notice-info update-line" role="status"><span>Ownbuddy has a new look. Prefer the old one? <a href="/settings#look">Settings, New look</a></span> ${btn(ctx, 'look-notice-seen', 'Got it', 'btn btn-sm btn-secondary')}</div>`;
}

// The one line on Home when a new version is ready (empty otherwise).
export function homeUpdateLine(ctx) {
  if (ctx.rootDir && zipVersion(ctx.rootDir)) return zipNotice({ root: ctx.rootDir, dataDir: ctx.dataDir }) ? html`<p class="notice notice-info update-line" role="status">Ownbuddy cannot update itself yet. <a href="/settings#updates">Turn on updates</a></p>` : '';
  const v = updateView(ctx.rootDir, ctx.dataDir);
  if (!v.show) return '';
  const n = v.cached.behind;
  const next = newNumber(v.cached);
  return html`<p class="notice notice-info update-line" role="status">${next ? `Ownbuddy version ${next}` : 'A new Ownbuddy version'} is ready, ${String(n)} ${n === 1 ? 'change' : 'changes'}. <a href="/settings#updates">See what's new</a></p>`;
}
