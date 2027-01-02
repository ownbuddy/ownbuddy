// Settings on a paired phone: light or dark, and hide private details. Both stay on the phone (static/theme.js and
// mask.js keep them in its browser), so nothing on the Mac changes. Everything else is set up on the Mac.
import { html } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { iconSteps } from './pages.mjs';

export function render() {
  return {
    title: 'Settings',
    body: html`${pageHeader({ title: 'Settings' })}<section class="card"><h2>On this phone</h2>
<p><button id="theme-toggle" type="button" hidden class="btn btn-secondary phone-choice">Light or dark</button></p>
<p><button id="mask-toggle" type="button" hidden class="btn btn-secondary phone-choice" aria-pressed="false"><span class="mask-btn"><span class="mask-off">Hide private details</span><span class="mask-on">Show private details</span></span></button></p></section>
<section class="card" data-icon-steps>${iconSteps('Put the icon on your iPhone')}</section>
<p class="note">This is set up on your Mac.</p>`,
  };
}
