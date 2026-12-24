// Update notice in the app: the Updates card, the Home line, the Settings dot and the buttons. Temp folders, fake updater.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { makeTemp } from './helpers.mjs';
import { updatesCard, homeUpdateLine } from '../src/pages/settings-updates.mjs';
import { actions, lastResult } from '../src/actions/update.mjs';
import { DEFINITIONS } from '../src/actions/registry.mjs';
import { ALWAYS_ON_ACTIONS } from '../src/getting-ready-wiring.mjs';
import { refreshBadge } from '../src/update-wiring.mjs';
import { layout } from '../src/shell.mjs';

const CHECK = { ok: true, checkedAt: new Date().toISOString(), head: 'a'.repeat(40), headDate: '2026-12-19', remote: 'b'.repeat(40), behind: 3, ahead: 0, branch: 'main',
  changes: { new: ['Reply watch <b>in the app</b>'], fixed: ['Review CV opens the file'], more: 1, total: 3 }, reason: '', snoozeUntil: '', skipped: '' };
function setup(check = CHECK) {
  const t = makeTemp();
  mkdirSync(join(t.dataDir, 'ui-state'), { recursive: true });
  if (check) writeFileSync(join(t.dataDir, 'ui-state', 'update-check.json'), JSON.stringify(check));
  return { t, ctx: { dataDir: t.dataDir, rootDir: t.rootDir, csrf: 'x', query: new URLSearchParams() } };
}
const s = (h) => String(h?.__html ?? h);

test('the Updates card shows the version, What\'s new escaped, Update now, Later and Skip; Home gets one line', () => {
  const { t, ctx } = setup();
  try {
    const h = s(updatesCard(ctx));
    assert.match(h, /You have the version from 2026-12-19/);
    assert.match(h, /A new version is ready<\/strong>, 3 changes/);
    assert.match(h, /Reply watch &lt;b&gt;in the app/);
    assert.match(h, /Fixed<\/h3><ul class="blist"><li>Review CV opens the file/);
    assert.match(h, /and 1 more/);
    for (const a of ['update-now', 'update-later', 'update-skip', 'update-check']) assert.match(h, new RegExp(`/career/do/${a}`));
    assert.match(h, /Automatic updates are off/);
    assert.match(s(homeUpdateLine(ctx)), /A new Ownbuddy version is ready, 3 changes\. <a href="\/settings#updates">/);
  } finally { t.cleanup(); }
});

test('up to date, offline and never checked each read plainly; no Home line', () => {
  for (const [check, re] of [[{ ...CHECK, behind: 0 }, /You have the latest version/], [{ ...CHECK, ok: false, reason: 'Could not reach GitHub: offline' }, /Could not reach GitHub/], [null, /Not checked yet/]]) {
    const { t, ctx } = setup(check);
    try { assert.match(s(updatesCard(ctx)), re); assert.equal(s(homeUpdateLine(ctx)), ''); } finally { t.cleanup(); }
  }
});

test('the buttons are direct, always on, and Update now restarts only when the code moved', async () => {
  for (const k of ['update-check', 'update-now', 'update-undo', 'update-later', 'update-skip']) { assert.ok(DEFINITIONS[k], k); assert.ok(ALWAYS_ON_ACTIONS.has(`/career/do/${k}`), k); }
  const { t, ctx } = setup();
  try {
    let restarted = 0;
    const calls = [];
    const fake = (answer) => async (root, cmd, o) => { calls.push([cmd, o.tasks]); return answer; };
    const base = { ...ctx, relaunch: () => { restarted += 1; }, runs: { list: () => [{ status: 'running' }, { status: 'done' }] } };
    let r = await actions['update-now'].runDirect({}, { ...base, runUpdater: fake({ ok: false, problems: [{ code: 'tasks', text: 'Wait for 1 Claude task to finish.' }] }) });
    assert.equal(r.redirect, '/settings?result=1#updates'); assert.equal(restarted, 0); assert.deepEqual(calls[0], ['update', 1]);
    assert.match(s(updatesCard({ ...ctx, query: new URLSearchParams('result=1') })), /The update<\/strong> did not start.<\/strong>|did not start\.<\/strong> Wait for 1 Claude task/);
    r = await actions['update-now'].runDirect({}, { ...base, runUpdater: fake({ ok: true, from: 'a', to: 'b' }) });
    assert.equal(r.redirect, '/settings?restarting=1#updates'); assert.equal(restarted, 1);
    assert.match(s(updatesCard({ ...ctx, query: new URLSearchParams('restarting=1') })), /Ownbuddy is restarting/);
    r = await actions['update-check'].runDirect({}, { ...base, runUpdater: fake({ ok: true }) });
    assert.equal(r.redirect, '/settings?checked=1#updates');
    await actions['update-later'].runDirect({}, ctx);
    assert.equal(s(homeUpdateLine(ctx)), '');
    assert.match(s(updatesCard(ctx)), /You chose Later or Skip/);
    assert.equal(lastResult.value.moved, true);
  } finally { t.cleanup(); }
});

test('the Settings icon gets a dot while a new version waits', () => {
  const { t, ctx } = setup();
  try {
    refreshBadge(ctx.rootDir, ctx.dataDir);
    assert.match(s(layout({ title: 'x', body: '', path: '/' })), /Settings, a new version is ready.*dot-badge/s);
    writeFileSync(join(t.dataDir, 'ui-state', 'update-check.json'), JSON.stringify({ ...CHECK, behind: 0 }));
    refreshBadge(ctx.rootDir, ctx.dataDir);
    assert.doesNotMatch(s(layout({ title: 'x', body: '', path: '/' })), /dot-badge/);
  } finally { t.cleanup(); }
});

test('QA fixes: Check now confirms; a failed check keeps the waiting version with a note', () => {
  const { t, ctx } = setup({ ...CHECK, behind: 0 });
  try {
    assert.match(s(updatesCard({ ...ctx, query: new URLSearchParams('checked=1') })), /Checked just now\. You have the latest version\./);
    writeFileSync(join(t.dataDir, 'ui-state', 'update-check.json'), JSON.stringify({ ...CHECK, failedAt: new Date().toISOString(), failReason: 'Could not reach GitHub. Check your internet connection, then press Check now.' }));
    const h = s(updatesCard({ ...ctx, query: new URLSearchParams('checked=1') }));
    assert.match(h, /notice-info[^>]*>Could not reach GitHub/);
    assert.match(h, /A new version is ready<\/strong>, 3 changes/);
    assert.match(h, /The last check could not reach GitHub/);
    assert.match(s(homeUpdateLine(ctx)), /A new Ownbuddy version is ready/);
  } finally { t.cleanup(); }
});

test('after Undo update and the restart, Settings says that it was undone', () => {
  const { t, ctx } = setup();
  const at = new Date().toISOString();
  writeFileSync(join(t.dataDir, 'ui-state', 'update-history.json'), JSON.stringify([{ at, from: 'a'.repeat(40), to: 'b'.repeat(40), undone: true, undoneAt: at }]));
  assert.match(s(updatesCard(ctx)), /The update was undone\. You have the version from before it\./);
});

test('a new version number is said with its release notes, the commit list folded under them', () => {
  const { t, ctx } = setup({ ...CHECK, version: '0.1.0', remoteVersion: '0.2.0', notes: ['A new <i>look</i>'] });
  try {
    const h = s(updatesCard(ctx));
    assert.match(h, /You have version 0\.1\.0, from 2026-12-19\./);
    assert.match(h, /Version 0\.2\.0 is ready<\/strong>, 3 changes/);
    assert.match(h, /What is new<\/h3><ul class="blist"><li>A new &lt;i&gt;look/);
    assert.match(h, /<details class="fold"><summary>All changes<\/summary>[\s\S]*Reply watch/);
    assert.match(s(homeUpdateLine(ctx)), /Ownbuddy version 0\.2\.0 is ready, 3 changes\./);
  } finally { t.cleanup(); }
  const same = setup({ ...CHECK, version: '0.1.0', remoteVersion: '0.1.0', notes: ['x'] });
  try {
    const h = s(updatesCard(same.ctx));
    assert.match(h, /A new version is ready<\/strong>, 3 changes/);
    assert.doesNotMatch(h, /What is new|<details/);
  } finally { same.t.cleanup(); }
});

test('offline with no earlier good check: Check now says only that GitHub could not be reached', () => {
  const { t, ctx } = setup({ ...CHECK, ok: false, head: '', headDate: '', behind: 0, changes: { new: [], fixed: [], more: 0, total: 0 }, reason: 'Could not reach GitHub. Check your internet connection, then press Check now.' });
  try {
    const h = s(updatesCard({ ...ctx, query: new URLSearchParams({ checked: '1' }) }));
    assert.match(h, /Could not reach GitHub/);
    assert.doesNotMatch(h, /latest version/);
  } finally { t.cleanup(); }
});
