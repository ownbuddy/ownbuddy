// The pages the door draws itself. TASK 8 REPLACES THE DRAWING HERE (layout, style, icon steps, worker) and keeps the
// names and what each is given. They are shown to phones that may not be connected: nothing about the person may be
// written here, and notConnected() must not depend on the address asked for.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';

const page = (title, body, refresh = 0) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${refresh ? html`<meta http-equiv="refresh" content="${refresh}">` : ''}
<title>${title} - Ownbuddy</title><link rel="stylesheet" href="/static/style.css"><link rel="manifest" href="/static/manifest.webmanifest"></head>
<body><main><h1>${title}</h1>${body}</main></body></html>
`.__html;

const codeForm = (csrf, code = '') => html`<form method="post" action="/pair">${csrfInput(csrf)}
<label>Code from your Mac <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" value="${code}"></label>
<button type="submit">Connect</button></form>`;

const WHY = {
  wrong: (left) => `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
  used: () => 'This code was already used. Make a new code on your Mac.',
  old: () => 'This code is too old. Make a new code on your Mac.',
  locked: () => 'Too many wrong tries. This code is closed. Wait a minute, then make a new code on your Mac.',
};
const again = html`<p><a href="/pair">Try again</a></p>`;

export const notConnected = ({ csrf, removed }) => (removed
  ? page('This phone is no longer connected', html`<p>It was removed on your Mac, or phone access was turned off. To use it again, make a new code on your Mac.</p>${codeForm(csrf)}`)
  : page('This phone is not connected', html`<p>On your Mac, open Ownbuddy, then Settings, then Ownbuddy on your iPhone. Press Connect a phone and type the code here.</p>${codeForm(csrf)}`));
export const connect = ({ csrf, code = '', why = '', left = 0 }) => page('Connect this phone', html`${why ? html`<p role="alert">${WHY[why](left)}</p>` : ''}${code ? html`<p>The code from your Mac is filled in.</p>` : ''}${codeForm(csrf, code)}`);
export const waiting = ({ csrf, number }) => page('Now say yes on your Mac', html`<p>Your Mac asks: Allow this phone? Check that it shows this number: <strong>${number}</strong></p>
<p>Waiting. This page updates by itself.</p><form method="post" action="/pair/cancel">${csrfInput(csrf)}<button type="submit">Cancel</button></form>`, 2);
export const saidNo = () => page('Your Mac said no', html`<p>This phone is not connected. Nothing was shared with it.</p>${again}`);
export const late = () => page('Your Mac did not answer in time', html`<p>Make a new code on your Mac and try again.</p>${again}`);
export const failed = () => page('This phone is not connected', html`<p>Make a new code on your Mac and try again.</p>${again}`);
export const connected = () => page('Your iPhone is connected', html`<p><a href="/">Open Ownbuddy</a></p>`);
export const busy = () => page('Try again in a moment', html`<p>Your files are being put back on your Mac.</p>${again}`);
export const expired = () => page('This has expired', html`<p><a href="/">Go to Home</a></p>`);
// path: task 8 picks the line for it ("Do this on your Mac" lines in the design).
export const macOnly = () => page('Do this on your Mac', html`<p>This is set up on your Mac.</p><p><a href="/">Go to Home</a></p>`);
