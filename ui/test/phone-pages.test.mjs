// The pages a phone sees from the door (specs/iphone.md, "On the iPhone"): every state, its words and its looks.
import './guard-env.mjs';
import { render as phoneSettings } from '../src/phone/settings-page.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as pages from '../src/phone/pages.mjs';
import { loadStatics, loadPhoneStatics } from '../src/statics.mjs';
import { fileURLToPath } from 'node:url';

const STATIC = fileURLToPath(new URL('../static', import.meta.url));
const read = (name) => readFileSync(`${STATIC}/${name}`, 'utf8');
const csrf = 'f'.repeat(64);
const text = (body) => body.replace(/<(head)>[\s\S]*<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Every state the door can show, with the title and words of the design.
const STATES = [
  ['not connected', pages.notConnected({ csrf, removed: false }), 'This phone is not connected', ['On your Mac, open Ownbuddy, then Settings, then Ownbuddy on your iPhone. Press Connect a phone and type the code here.', 'Code from your Mac', 'Connect']],
  ['removed', pages.notConnected({ csrf, removed: true }), 'This phone is no longer connected', ['It was removed on your Mac, phone access was turned off, or it was not used for a long time. To use it again, make a new code on your Mac.', 'Code from your Mac']],
  ['code box', pages.connect({ csrf }), 'Connect this phone', ['Code from your Mac']],
  ['from the square code', pages.connect({ csrf, code: '482173' }), 'Connect this phone', ['The code from your Mac is filled in.']],
  ['wrong', pages.connect({ csrf, why: 'wrong', left: 4 }), 'Connect this phone', ['That code is not right. 4 tries left.']],
  ['wrong, last', pages.connect({ csrf, why: 'wrong', left: 1 }), 'Connect this phone', ['That code is not right. 1 try left.']],
  ['used', pages.connect({ csrf, why: 'used' }), 'Connect this phone', ['This code was already used. Make a new code on your Mac.']],
  ['old', pages.connect({ csrf, why: 'old' }), 'Connect this phone', ['This code is too old. Make a new code on your Mac.']],
  ['locked', pages.connect({ csrf, why: 'locked' }), 'Connect this phone', ['Too many wrong tries. This code is closed. Wait a minute, then make a new code on your Mac.']],
  ['waiting', pages.waiting({ csrf, number: '7412' }), 'Now say yes on your Mac', ['Your Mac asks: Allow this phone? Check that it shows this number:', '7412', 'Waiting. This page updates by itself.', 'Cancel']],
  ['said no', pages.saidNo(), 'Your Mac said no', ['This phone is not connected. Nothing was shared with it.', 'Try again']],
  ['no answer', pages.late(), 'Your Mac did not answer in time', ['Make a new code on your Mac and try again.', 'Try again']],
  ['not saved', pages.failed(), 'This phone is not connected', ['Make a new code on your Mac and try again.', 'Try again']],
  ['connected', pages.connected(), 'Your iPhone is connected', ['Last step: put the icon on your iPhone', 'Your iPhone does not add it by itself. You do this once, here in your browser.', 'Tap the Share button, a square with an arrow pointing up. In Chrome it is to the right of the address. In Safari, if you do not see it, first tap the three dots or the small lines next to the address.', 'Scroll down, or tap View More, then tap Add to Home Screen .', 'Tap Add . The Ownbuddy icon is now with your other apps.', 'Open it. If it asks for a code, press Connect a phone on your Mac once more and type the new code.', 'You find these steps again in Ownbuddy on your iPhone, under Settings.', 'Open Ownbuddy']],
  ['restoring', pages.busy(), 'Try again in a moment', ['Your files are being put back on your Mac.', 'Try again']],
  ['expired', pages.expired(), 'This has expired', ['Go to Home']],
  ['mac only', pages.macOnly('/settings/jobs'), 'Do this on your Mac', ['This is set up on your Mac.', 'Go to Home']],
];

for (const [name, body, title, words] of STATES) {
  test(`phone page: ${name}`, () => {
    assert.match(body, new RegExp(`<h1>${title}</h1>`));
    for (const w of words) assert.ok(text(body).includes(w), `${w} :: ${text(body)}`);
    // The logo and the name, and no menu.
    assert.match(body, /<p class="ph-brand"><img src="\/static\/favicon\.svg" alt="" width="30" height="30">Ownbuddy<\/p>/);
    assert.doesNotMatch(body, /<nav|<header/);
    // The content policy allows no inline script or style, and the page needs no script.
    assert.doesNotMatch(body, /<style|style=|\son[a-z]+=|<script(?![^>]*\ssrc=)/);
    for (const line of [
      '<html lang="en" data-theme="light" data-look="route">',
      'name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"',
      '<meta name="theme-color" content="#f3f5fa">',
      '<link rel="manifest" href="/static/manifest.webmanifest">',
      '<link rel="apple-touch-icon" href="/static/icon-180.png">',
      '<link rel="stylesheet" href="/static/phone.css">',
      '<script src="/static/theme.js"></script><script src="/static/phone.js" defer></script>',
    ]) assert.ok(body.includes(line), line);
    // Every button and link is a full width button.
    for (const tag of body.match(/<(?:a|button)\b[^>]*>/g) ?? []) assert.match(tag, /class="btn [^"]*ph-wide"/, tag);
  });
}

test('everything the pages load is served to a phone that is not connected', () => {
  const open = { ...loadStatics(STATIC), ...loadPhoneStatics(STATIC) };
  for (const path of STATES[0][1].match(/\/static\/[\w.-]+/g)) assert.ok(open[path], path);
});

test('the code box: one field with a number keypad, and a code from a link only fills it', () => {
  const body = pages.connect({ csrf, code: '482173' });
  assert.equal((body.match(/<input(?![^>]*type="hidden")/g) ?? []).length, 1);
  assert.match(body, /<input class="code-in" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required value="482173">/);
  assert.match(body, /<form method="post" action="\/pair">/);
  assert.match(pages.connect({ csrf, code: '"><b>' }), /value="&quot;&gt;&lt;b&gt;"/);
});

test('only the waiting page reloads by itself, every 5 seconds', () => {
  for (const [name, body] of STATES) assert.equal(/http-equiv="refresh" content="5"/.test(body), name === 'waiting', name);
  assert.match(STATES.find((s) => s[0] === 'waiting')[1], /<form method="post" action="\/pair\/cancel">/);
});

test('"Do this on your Mac" has one line for the page asked for', () => {
  const lines = [
    [['/settings/iphone', '/settings/iphone/remove'], 'Phones can only be managed on your Mac. A lost phone cannot let another one in.'],
    [['/settings/backups', '/restore', '/restore/state?x=1', '/career/do/backup-now', '/career/do/restore-stop', '/career/do/kept-remove'], 'Backups can only be changed on your Mac. This keeps your files safe if your phone is lost.'],
    [['/career/do/update-now', '/career/do/update-check'], 'Ownbuddy can only be updated or stopped on your Mac.'],
    [['/mac-app/state', '/career/do/mac-app-make'], 'The Mac app is made on your Mac.'],
    [['/sign-in', '/sign-in/codex/set-up', '/career/do/signin-start', '/career/do/codex-signin-cancel'], 'Signing in to your AI happens on your Mac.'],
    [['/settings', '/settings/jobs', '/getting-ready', '/project', '/career/do/run-start', '/career/confirm/abc', '/anything', undefined], 'This is set up on your Mac.'],
  ];
  for (const [urls, line] of lines) {
    for (const url of urls) assert.ok(text(pages.macOnly(url)).includes(line), `${url}: ${line}`);
  }
  assert.doesNotMatch(pages.macOnly('/x?<secret>'), /secret/);
});

test('looks: 16 px or more in the box, 56 px high, 44 px buttons, room for the notch', () => {
  const css = read('phone.css');
  assert.match(css, /\.code-in \{[^}]*min-height: 56px;[^}]*var\(--fs-lg\)/);
  assert.match(css, /\.ph-page \.ph-wide \{[^}]*min-height: var\(--hit\)/);
  for (const side of ['top', 'right', 'bottom', 'left']) assert.ok(css.includes(`env(safe-area-inset-${side})`), side);
});

// phone.js against a made-up page.
function run({ dark = false, standalone = false, display = false } = {}) {
  const meta = { content: '#f3f5fa', setAttribute(_n, v) { this.content = v; } };
  const steps = { hidden: false };
  const registered = [];
  vm.runInNewContext(read('phone.js'), {
    navigator: { standalone, serviceWorker: { register: async (p) => registered.push(p) } },
    matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' && display }),
    document: {
      documentElement: { getAttribute: () => (dark ? 'dark' : 'light') },
      querySelector: () => meta,
      querySelectorAll: () => [steps],
    },
  });
  return { meta, steps, registered };
}

test('phone.js: registers the worker, and hides the icon steps only when opened from the icon', () => {
  assert.deepEqual(run().registered, ['/phone-sw.js']);
  assert.equal(run().steps.hidden, false);
  assert.equal(run({ standalone: true }).steps.hidden, true);
  assert.equal(run({ display: true }).steps.hidden, true);
  assert.match(pages.connected(), /<div data-icon-steps>/);
});

test('phone.js: the bar around the page takes the colour of the theme', () => {
  const route = read('route.css');
  const bg = (theme) => new RegExp(`data-theme="${theme}"\\] \\{\\s*--bg: (#[0-9a-f]{6})`).exec(route)[1];
  assert.equal(run().meta.content, bg('light'));
  assert.equal(run({ dark: true }).meta.content, bg('dark'));
});

test('Settings on the phone keeps the icon steps, and the icon itself hides them', () => {
  const body = String(phoneSettings().body.__html);
  assert.match(body, /<section class="card" data-icon-steps><h2>Put the icon on your iPhone<\/h2>/);
  assert.match(text(body), /Your iPhone does not add it by itself\./);
});
