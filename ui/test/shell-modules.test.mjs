import test from 'node:test';
import assert from 'node:assert/strict';
import { layout, navFor } from '../src/shell.mjs';
import { html } from '../src/html.mjs';
import { ALL_ON, DEFAULT_MODULES } from '../src/modules.mjs';

const page = (path, modules) => String(layout({ title: 'T', body: html`<p>x</p>`, path, modules }).__html ?? layout({ title: 'T', body: html`<p>x</p>`, path, modules }));
const top = (h) => h.slice(h.indexOf('<nav class="modbar"'), h.indexOf('</nav>', h.indexOf('<nav class="modbar"')));
const bottom = (h) => h.slice(h.indexOf('<nav class="bottombar"'), h.indexOf('</nav>', h.indexOf('<nav class="bottombar"')));

test('gear link is on every layout, aria-current only on /settings', () => {
  for (const p of ['/', '/career', '/nope']) {
    const h = page(p);
    assert.match(h, /href="\/settings" aria-label="Settings" title="Settings"/);
    assert.ok(!/settings-btn[^>]*aria-current/.test(h));
  }
  assert.match(page('/settings'), /settings-btn" href="\/settings" aria-label="Settings" title="Settings" aria-current="page"/);
});

test('navFor drops turned-off modules, keeps Home and Project', () => {
  const names = navFor(true, DEFAULT_MODULES).map((n) => n[1]);
  assert.deepEqual(names, ['Home', 'Job hunt', 'Project']);
  assert.equal(navFor(true).length, 9);
  assert.equal(navFor(false, DEFAULT_MODULES).length, 2);
});

test('only career on: top bar, bottom bar, drawer', () => {
  const h = page('/', DEFAULT_MODULES);
  for (const n of ['Home', 'Job hunt', 'Project']) assert.ok(top(h).includes(n));
  for (const n of ['Study notes', 'Reminders', 'Documents', 'Expenses', 'Friends']) assert.ok(!top(h).includes(n));
  assert.ok(!bottom(h).includes('Reminders') && !bottom(h).includes('Study notes'));
  assert.match(h, /<nav class="drawer"[\s\S]*Settings<\/span>[\s\S]*Close/);
  assert.match(h, /<span class="brand-word">Ownbuddy<\/span>/);
});

test('career off: no section row on /career/x', () => {
  assert.ok(!page('/career/x', { ...ALL_ON, career: false }).includes('class="sec"'));
  assert.ok(page('/career/x', ALL_ON).includes('class="sec"'));
});
