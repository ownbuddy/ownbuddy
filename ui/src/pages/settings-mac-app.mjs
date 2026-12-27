// The "Ownbuddy as a Mac app" card in Settings, and the one-time line on Home. The state comes from mac-app-wiring.mjs; the
// saves are the direct actions of actions/mac-app.mjs. A result shows only when the state just read agrees with it.
// Works without JavaScript.
import { basename } from 'node:path';
import { html, raw, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { reportHref } from '../page-type.mjs';

const MAY_ASK = 'Your Mac may ask again about the microphone and your folders.';
const APP_MANAGEMENT = 'Your Mac did not allow Ownbuddy to change the app. Open System Settings, then Privacy and Security, then App Management, and switch on the program you started Ownbuddy with.';
const REASONS = {
  tools: "Your Mac does not have Apple's developer tools yet.",
  'old-macos': 'The app needs macOS 13 or newer.',
  disk: 'Your Mac does not have enough free space. Free some space, then try again.',
  'no-write': 'Ownbuddy may not save in the Applications folder inside your home folder.',
  'name-taken': 'Something else named Ownbuddy is already in your Applications folder. Rename it, then try again.',
  slow: 'It took too long and was stopped.',
  'not-opened': 'The app is made, but your Mac did not open it. Press Make again.',
};
const OTHER = 'Something went wrong while making it.';

const btn = (ctx, action, label, cls = 'btn btn-secondary') => html`<form method="post" action="/career/do/${action}" class="gr-inline">${csrfInput(ctx.csrf)}<button type="submit" class="${cls}">${label}</button></form>`;
const row = (...items) => (items.some(Boolean) ? html`<div class="row-actions row-actions-start update-actions">${items}</div>` : '');
const box = (cls, body) => html`<div class="${cls}" role="status"><div>${body}</div></div>`;
const success = (text) => box('notice notice-success', html`<p>${text}</p>`);
const card = (body, tag = '') => html`<section class="card" id="mac-app"><h2>Ownbuddy as a Mac app${tag}</h2>${body}</section>`;

// No fragment in the address: a browser would then not give "Keep the app" the focus. The focus brings the card into view.
const removeLink = () => html`<a class="btn btn-quiet" href="/settings?mac=remove">Remove the app</a>`;
const openButton = (ctx, cls) => (ctx.macApp.inApp ? '' : btn(ctx, 'mac-app-open', 'Open the app', cls));

function confirmRemove(ctx) {
  return card(box('warning', html`<p><strong>Remove the app?</strong> Only the app is removed. Your files, letters and jobs stay. You can make it again at any time.</p>${ctx.macApp.inApp ? html`<p>This window stays open until you quit.</p>` : ''}${row(btn(ctx, 'mac-app-remove', 'Remove the app', 'btn btn-danger'), html`<a class="btn btn-secondary" href="/settings#mac-app" autofocus>Keep the app</a>`)}`));
}

// The app could not be made, or did not open. had: an earlier app is still there.
function failure(last, had) {
  const notOpened = last.reason === 'not-opened';
  const reason = last.reason === 'no-write' && had ? APP_MANAGEMENT : Object.hasOwn(REASONS, last.reason) ? REASONS[last.reason] : OTHER;
  const report = reason === OTHER ? html`<p><a href="${reportHref('/settings')}">Report a problem</a></p>` : '';
  const tools = last.reason === 'tools' ? html`<p class="note">Click Install in Apple's window. When it has finished, press Try again.</p>` : '';
  const earlier = had && !notOpened ? html`<p>Your earlier app still works.</p>` : '';
  return box('notice notice-danger', html`<p><strong>${notOpened ? 'The app did not open.' : 'The app could not be made.'}</strong> ${reason} You can go on using Ownbuddy in your browser.</p>${report}${tools}${earlier}`);
}

export function macAppCard(ctx) {
  const mac = ctx.macApp;
  if (!mac?.on) return '';
  if (mac.making()) {
    return card(html`${raw('<meta http-equiv="refresh" content="3">')}${box('notice notice-info', html`<p><strong>Making the app.</strong> You can leave this page. This takes less than a minute.</p>`)}`);
  }
  const s = mac.status();
  if (!s) return '';
  const state = s.state;
  const here = state === 'ready' || state === 'newer';
  const has = here || state === 'other-copy';
  if (has && ctx.query?.get('mac') === 'remove') return confirmRemove(ctx);

  const last = mac.last();
  let said = '';
  let failed = null; // a make that did not work
  let justMade = false; // the box above already says "The app is ready."
  if (last?.ok) {
    if (last.word === 'make' && state === 'ready') {
      const again = last.had && last.inApp && mac.inApp;
      justMade = !again;
      said = success(again ? 'The new app is ready. Quit Ownbuddy and open it again to use it.' : 'The app is ready.');
    }
    if (last.word === 'remove' && state === 'none') said = success('The app is removed. Your files are all still here.');
  } else if (last?.word === 'make') failed = last;
  else if (last?.word === 'open' && has) said = failure(last, true);
  // macOS may forbid taking the app away too.
  else if (last?.word === 'remove' && has) said = box('notice notice-danger', html`<p>${last.reason === 'no-write' ? APP_MANAGEMENT : 'The app could not be removed. Try again.'}</p>`);

  if (failed) {
    const again = failed.reason === 'old-macos' ? '' : btn(ctx, 'mac-app-make', 'Try again');
    const tools = failed.reason === 'tools' ? btn(ctx, 'mac-app-tools', "Get Apple's tools") : '';
    return card(html`${failure(failed, has)}${row(again, tools, here ? openButton(ctx) : '', has ? removeLink() : '')}`);
  }
  if (state === 'other-copy') {
    return card(html`${said}<p>The Ownbuddy app on this Mac opens a different copy of Ownbuddy, in the folder “${sens(basename(s.folderName))}”.</p>${row(btn(ctx, 'mac-app-make', 'Make it open this copy', 'btn btn-primary'))}`);
  }
  if (state === 'newer') {
    return card(html`${said}<p>An update brought a newer app. Your Mac may ask again about the microphone and your folders.</p>${row(btn(ctx, 'mac-app-make', 'Make the newer app', 'btn btn-primary'), openButton(ctx), removeLink())}`, html` <span class="tag tag-info">Newer app ready</span>`);
  }
  if (state === 'ready') {
    const words = mac.inApp ? html`<p>You are using the app now.</p>`
      : html`<p>${justMade ? '' : 'The app is ready. '}It is in the Applications folder inside your home folder. You can also find it with Spotlight, the magnifying glass at the top right of your screen.</p><p class="note">To keep it in the Dock, open it, hold Control and click its icon, then choose Options and Keep in Dock.</p>`;
    return card(html`${said}${words}${row(openButton(ctx, 'btn btn-primary'), btn(ctx, 'mac-app-make', 'Make again'), removeLink())}<p class="note">${MAY_ASK}</p>`);
  }
  // none, or something else has the name (pressing the button then says so)
  return card(html`${said}<p>Open Ownbuddy from its own icon, in its own window. No browser tab. The app is made here on your Mac. It costs nothing, nothing is downloaded, and your files stay where they are.</p><p class="note">This takes less than a minute. You can still use your browser.</p>${row(btn(ctx, 'mac-app-make', 'Make the app', 'btn btn-primary'))}`);
}

// Home: the lines that are there already go first; this one shows only when there is none.
export function withMacAppLine(ctx, lines) {
  const mac = ctx.macApp;
  if (lines.__html || !mac?.on || mac.inApp || !mac.offer()) return lines;
  return html`<div class="notice notice-info update-line" role="status"><span>Ownbuddy can now be a Mac app with its own icon. <a href="/settings#mac-app">See how</a></span> ${btn(ctx, 'mac-app-hide', 'No thanks', 'btn btn-sm btn-secondary')}</div>`;
}
