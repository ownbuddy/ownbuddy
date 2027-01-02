// The pages the door draws itself (specs/iphone.md, "On the iPhone"). They are shown to phones that may not be
// connected: nothing about the person may be written here, and notConnected() must not depend on the address asked for.
// Every one works without JavaScript; phone.js only adds the worker, the bar colour and hiding the icon steps.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';

const page = (title, body, refresh = 0) => html`<!doctype html>
<html lang="en" data-theme="light" data-look="route"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${refresh ? html`<meta http-equiv="refresh" content="${refresh}">` : ''}
<meta name="theme-color" content="#f3f5fa">
<title>${title} - Ownbuddy</title><link rel="icon" href="/static/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/static/style.css"><link rel="stylesheet" href="/static/base.css"><link rel="stylesheet" href="/static/components.css"><link rel="stylesheet" href="/static/route.css"><link rel="stylesheet" href="/static/phone.css">
<link rel="manifest" href="/static/manifest.webmanifest"><link rel="apple-touch-icon" href="/static/icon-180.png">
<script src="/static/theme.js"></script><script src="/static/phone.js" defer></script></head>
<body class="ph-page"><main><p class="ph-brand"><img src="/static/favicon.svg" alt="" width="30" height="30">Ownbuddy</p><h1>${title}</h1>${body}</main></body></html>
`.__html;

// A phone the door turns away. The same for every reason, and nothing is loaded with it: that would be refused too.
export const refused = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ownbuddy</title></head>
<body><main><p>This iPhone cannot open Ownbuddy right now. On your Mac, open Settings, iPhone.</p></main></body></html>
`;

const link = (href, words, kind = 'primary') => html`<p><a class="btn btn-${kind} ph-wide" href="${href}">${words}</a></p>`;
const again = (kind) => link('/pair', 'Try again', kind);
const home = link('/', 'Go to Home');
const notice = (kind, body) => html`<div class="${kind}" role="status"><div><p>${body}</p></div></div>`;

const codeForm = (csrf, code = '') => html`<form method="post" action="/pair">${csrfInput(csrf)}
<label>Code from your Mac <input class="code-in" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required value="${code}"></label>
<button type="submit" class="btn btn-primary ph-wide">Connect</button></form>`;

const WHY = {
  wrong: (left) => notice('notice notice-danger', html`<strong>That code is not right.</strong> ${left} ${left === 1 ? 'try' : 'tries'} left.`),
  used: () => notice('warning', html`<strong>This code was already used.</strong> Make a new code on your Mac.`),
  old: () => notice('warning', html`<strong>This code is too old.</strong> Make a new code on your Mac.`),
  locked: () => notice('notice notice-danger', html`<strong>Too many wrong tries.</strong> This code is closed. Wait a minute, then make a new code on your Mac.`),
};

export const notConnected = ({ csrf, removed }) => (removed
  ? page('This phone is no longer connected', html`<p>It was removed on your Mac, phone access was turned off, or it was not used for a long time. To use it again, make a new code on your Mac.</p>${codeForm(csrf)}`)
  : page('This phone is not connected', html`<p>On your Mac, open Ownbuddy, then Settings, then Ownbuddy on your iPhone. Press Connect a phone and type the code here.</p>${codeForm(csrf)}`));
export const connect = ({ csrf, code = '', why = '', left = 0 }) => page('Connect this phone', html`${why ? WHY[why](left) : ''}${code ? html`<p>The code from your Mac is filled in.</p>` : ''}${codeForm(csrf, code)}`);
export const waiting = ({ csrf, number }) => page('Now say yes on your Mac', html`<p>Your Mac asks: Allow this phone? Check that it shows this number:</p>
<p class="code-big">${number}</p>${notice('notice notice-info', 'Waiting. This page updates by itself.')}<form method="post" action="/pair/cancel">${csrfInput(csrf)}<button type="submit" class="btn btn-quiet ph-wide">Cancel</button></form>`, 5);
export const saidNo = () => page('Your Mac said no', html`<p>This phone is not connected. Nothing was shared with it.</p>${again('secondary')}`);
export const late = () => page('Your Mac did not answer in time', html`<p>Make a new code on your Mac and try again.</p>${again()}`);
export const failed = () => page('This phone is not connected', html`<p>Make a new code on your Mac and try again.</p>${again()}`);
// A page cannot add the icon, not in Safari and not in Chrome, so the person does it by hand. Also on the phone's own Settings page.
export const iconSteps = (title) => html`<h2>${title}</h2><p>Your iPhone does not add it by itself. You do this once, here in your browser. Then you open Ownbuddy like an app, without a bookmark.</p>
<ol class="steps"><li>Tap the Share button, a square with an arrow pointing up. In Chrome it is to the right of the address. In Safari, if you do not see it, first tap the three dots or the small lines next to the address.</li><li>Scroll down, or tap View More, then tap <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>. The Ownbuddy icon is now with your other apps.</li><li>Open it. If it asks for a code, press Connect a phone on your Mac once more and type the new code.</li></ol>`;
export const connected = () => page('Your iPhone is connected', html`<div data-icon-steps>${iconSteps('Last step: put the icon on your iPhone')}<p class="note">No time now? You find these steps again in Ownbuddy on your iPhone, under Settings.</p></div>${link('/', 'Open Ownbuddy')}`);
export const busy = () => page('Try again in a moment', html`<p>Your files are being put back on your Mac.</p>${again()}`);
export const expired = () => page('This has expired', home);

// The line of "Do this on your Mac", by how the address asked for starts; the address itself is never written.
const MAC_LINES = [
  [['/settings/iphone'], 'Phones can only be managed on your Mac. A lost phone cannot let another one in.'],
  [['/settings/backups', '/restore', '/career/do/backup-', '/career/do/restore-', '/career/do/kept-'], 'Backups can only be changed on your Mac. This keeps your files safe if your phone is lost.'],
  [['/career/do/update-'], 'Ownbuddy can only be updated or stopped on your Mac.'],
  [['/mac-app', '/career/do/mac-app-'], 'The Mac app is made on your Mac.'],
  [['/sign-in', '/career/do/signin-', '/career/do/codex-signin-'], 'Signing in to your AI happens on your Mac.'],
];
export const macOnly = (url) => {
  const line = MAC_LINES.find(([starts]) => starts.some((s) => String(url).startsWith(s)))?.[1] ?? 'This is set up on your Mac.';
  return page('Do this on your Mac', html`<p>${line}</p>${home}`);
};
