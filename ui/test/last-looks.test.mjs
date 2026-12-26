// Rules behind the last look at the screens: no tab of the top bar can be cut, examples name nobody real, and the
// Earlier questions page of Job hunt has its title above the row of tabs like the other pages. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, startApp, get } from './helpers.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

test('the top bar wraps its tabs and never scrolls or clips them', () => {
  const css = readFileSync(join(UI, 'static', 'base.css'), 'utf8');
  const rule = /^\.modbar \{[^}]*\}/m.exec(css)[0];
  assert.match(rule, /flex-wrap: wrap/);
  assert.doesNotMatch(rule, /overflow/);
  assert.doesNotMatch(/^\.topbar-nav, \.topnav \{[^}]*\}/m.exec(css)[0], /(?<!min-)height:/, 'the bar grows with a second row');
});

test('no real company or product is used as an example', () => {
  for (const f of files(join(UI, 'src'))) assert.doesNotMatch(readFileSync(f, 'utf8'), /Brightpay|Fressnapf|AWS Certified|Django admin/i, f);
});

test('Earlier questions of Job hunt: the title comes before the row of tabs', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const { body } = await get(app.port, '/career/earlier-questions');
    const title = body.indexOf('<h1>Earlier questions</h1>');
    assert.ok(title > 0 && body.indexOf('<nav class="sec"') > title);
    assert.equal(body.split('<nav class="sec"').length, 2, 'one row of tabs');
  } finally { await app.close(); t.cleanup(); }
});

test('fields, their labels and the buttons beside them keep a space and stay inside their card', () => {
  const css = ['components.css', 'pages.css'].map((f) => readFileSync(join(UI, 'static', f), 'utf8')).join('\n');
  for (const rule of [/\.pair \{[^}]*gap/, /\.task-card \.tag \{ white-space: nowrap/, /form\.filters \{[^}]*flex-wrap: wrap[^}]*gap/, /td \.row-form \+ \.row-form \{ margin-left/, /\.morning-form \{[^}]*flex-wrap: wrap[^}]*gap/, /td:has\(> \.row-actions\) \{ flex-wrap: wrap/]) assert.match(css, rule);
});

test('on a phone the buttons of a task card, a notes answer and an unread letter keep their words whole', () => {
  const css = readFileSync(join(UI, 'static', 'components.css'), 'utf8');
  assert.match(css, /@media \(max-width: 767px\) \{(?:(?!\n\})[\s\S])*\n  \.row-actions \.btn, \.row-actions form, \.row-actions details \{(?:(?!\n\})[\s\S])*\n  \.task-card \.row-actions > \*, \.row-actions:has\(> form\[action\$="\/close"\]\) > \*, \.row-actions:has\(> form\[action\^="\/letters\/discard\/"\]\) > \* \{ flex: 1 1 auto; \}/);
});
