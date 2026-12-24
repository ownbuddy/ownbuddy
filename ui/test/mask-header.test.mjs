import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, NAV } from '../src/shell.mjs';
import { ICONS } from '../src/icons.mjs';

test('header has the hidden mask button, the Masked flag and mask.js in head', () => {
  for (const [path] of [...NAV, ['/career/today'], ['/missing']]) {
    const h = layout({ title: 'T', body: '', path }).__html;
    assert.match(h, /<button id="mask-toggle" type="button" hidden [^>]*aria-label="Hide private details" title="Hide private details"/);
    assert.match(h, /<span class="mask-flag">Masked<\/span>/);
    const head = h.slice(0, h.indexOf('</head>'));
    assert.ok(head.includes('<script src="/static/mask.js"></script>'), path);
    assert.ok(head.indexOf('theme.js') < head.indexOf('mask.js'));
  }
});

test('eye and eye-off icons exist', () => {
  assert.ok(ICONS.eye && ICONS['eye-off']);
});
