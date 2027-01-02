// The Settings page: one switch per module. Each switch is its own small form (no JavaScript needed).
// The save itself is the direct action modules-set (actions/modules.mjs).
import { app, html, icon, badge } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { labelOf } from '../shell.mjs';
import { isPreview } from '../preview.mjs';
import { MODULE_KEYS, ALL_ON, DESCRIPTIONS } from '../modules.mjs';
import { readMorning, HOURS } from '../today/today.mjs';
import { updatesCard } from './settings-updates.mjs';
import { macAppCard } from './settings-mac-app.mjs';
import { phoneCard } from './settings-phone.mjs';
import { aiCard } from './settings-ai.mjs';
import { readAlerts } from '../tasks/alerts.mjs';
import { readLook } from '../look/look.mjs';
import { reportHref } from '../page-type.mjs';
import { backupsCard } from './settings-backups.mjs';
import { checkCard } from './settings-check.mjs';

const SUB = 'Choose which parts of Ownbuddy you use. A part you turn off leaves the menu and Home. Its files stay on this computer, untouched.';
const LAST = 'At least one part must stay on. Turn on another part first, then turn this one off.';

function row(key, on, onlyOne, csrf) {
  const id = `m-${key}`;
  const lock = on && onlyOne;
  const by = lock ? `${id}-desc ${id}-lock` : `${id}-desc`;
  const inner = html`<span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span><span class="switch-word" aria-hidden="true">${on ? 'On' : 'Off'}</span>`;
  const control = lock
    ? html`<button type="button" class="switch" role="switch" aria-checked="true" aria-disabled="true" aria-labelledby="${id}-name" aria-describedby="${by}">${inner}</button>`
    : html`<form method="post" action="/career/do/modules-set" class="switch-form">${csrfInput(csrf)}<input type="hidden" name="module" value="${key}"><input type="hidden" name="on" value="${on ? '0' : '1'}"><button type="submit" class="switch" role="switch" aria-checked="${on ? 'true' : 'false'}" aria-labelledby="${id}-name" aria-describedby="${by}">${inner}</button></form>`;
  return html`<li class="mod-row" id="${id}"><span class="mod-ic m-${key}">${icon(key)}</span><div class="mod-text"><strong id="${id}-name">${labelOf(key)}</strong>${isPreview(key) ? html` ${badge('Preview', 'warn')}` : ''}<p class="note" id="${id}-desc">${app(DESCRIPTIONS[key])}</p>${lock ? html`<p class="note" id="${id}-lock">${LAST}</p>` : ''}</div>${lock ? html`<div class="switch-form">${control}</div>` : control}</li>`;
}

// The morning Today card: on or off, and the hour it is written. One plain form, saved by the direct action morning-set.
function morningRow(ctx) {
  let m;
  try { m = readMorning(ctx.dataDir); } catch { m = { on: true, hour: 7 }; }
  const saved = (ctx.query ?? new URLSearchParams()).get('saved') === 'morning'
    ? html`<p class="notice notice-success" role="status">Saved. The morning card is ${m.on ? `on, at ${m.hour}:00` : 'off'}.</p>` : '';
  return html`<section class="gr-settings" id="morning"><h2>Morning Today card</h2>${saved}
<form method="post" action="/career/do/morning-set" class="morning-form">${csrfInput(ctx.csrf)}
<label><input type="checkbox" name="daily" value="1"${m.on ? html` checked` : ''}> Write my Today card every morning</label>
<span class="pair"><label for="morning-hour">Time</label><select id="morning-hour" name="hour">${HOURS.map((h) => html`<option value="${h}"${h === m.hour ? html` selected` : ''}>${h}:00</option>`)}</select></span>
<button type="submit" class="btn btn-secondary">Save</button></form>
<p class="note">Uses only files on this Mac. Free, no Claude usage. If the Mac is asleep at that time, the card is written the next time Ownbuddy starts.</p></section>`;
}

// The jobs that run by themselves: how many are on. The list and the switches are on /settings/jobs.
// No numbers when a job cannot be read or belongs to another copy, or when the computer was too slow to say.
function jobsCard(states) {
  const jobs = (states ?? []).filter((s) => s.shown && s.supported);
  const known = jobs.length > 0 && jobs.every((s) => s.on !== null && s.owner !== 'other' && s.owner !== 'unknown');
  const on = jobs.filter((s) => s.on).length;
  const tag = jobs.some((s) => s.owner === 'moved') ? badge('Needs a fix', 'warn') : jobs.some((s) => s.reasons.includes('last-run-failed')) ? badge('Did not work', 'bad') : '';
  return html`<section class="card" id="jobs"><h2>Runs by itself</h2>${known ? html`<p>${on} of ${jobs.length} ${jobs.length === 1 ? 'job is' : 'jobs are'} on. ${tag}</p>` : tag ? html`<p>${tag}</p>` : ''}
<p class="note">Jobs that work on this computer even when Ownbuddy is closed.</p>
<p><a class="btn btn-secondary" href="/settings/jobs">See and change</a></p></section>`;
}

// Jumps to the cards of this page.
const ON_THIS_PAGE = [['parts', 'Parts'], ['ai', 'AI'], ['morning', 'Morning card'], ['jobs', 'Runs by itself'], ['backups', 'Backups'], ['check', 'Check'], ['mac-app', 'Mac app'], ['iphone', 'iPhone'], ['updates', 'Updates']];
const onThisPage = (mac, phones) => html`<nav class="subnav rt-places" aria-label="On this page">${ON_THIS_PAGE.filter(([id]) => (mac || id !== 'mac-app') && (phones || id !== 'iphone')).map(([id, label]) => html`<a href="#${id}">${label}</a>`)}</nav>`;

// Mac alerts: one checkbox, saved by the direct action alerts-set.
function alertsRow(ctx) {
  const on = readAlerts(ctx.dataDir);
  const saved = (ctx.query ?? new URLSearchParams()).get('saved') === 'alerts'
    ? html`<p class="notice notice-success" role="status">Saved. Mac alerts are ${on ? 'on' : 'off'}.</p>` : '';
  return html`<section class="gr-settings" id="alerts"><h2>Mac alerts</h2>${saved}
<form method="post" action="/career/do/alerts-set" class="morning-form">${csrfInput(ctx.csrf)}
<label><input type="checkbox" name="alerts" value="1"${on ? html` checked` : ''}> Tell me on this Mac when a task needs me or did not finish</label>
<button type="submit" class="btn btn-secondary">Save</button></form>
<p class="note">An alert shows only when a task needs you or did not finish. Alerts of one minute come as one, and none shows while an Ownbuddy page is open in front of you. Click one to open Tasks. It says only which part of Ownbuddy the task belongs to, never its name or content.</p>
<p class="note">If no alert shows, allow notifications for Ownbuddy in System Settings.</p></section>`;
}

// The new look: one button, saved by the direct action look-set.
function lookRow(ctx) {
  const on = (ctx.look ?? (ctx.dataDir ? readLook(ctx.dataDir) : 'route')) === 'route';
  const saved = (ctx.query ?? new URLSearchParams()).get('saved') === 'look'
    ? html`<p class="notice notice-success" role="status">Saved. You see the ${on ? 'new' : 'classic'} look.</p>` : '';
  return html`<section class="gr-settings" id="look"><h2>New look</h2>${saved}
<p class="note">${on ? 'You see the new look: a side menu and new colours for all of Ownbuddy. Prefer the old one? Press Go back to the classic look. Your files do not change, and you can switch again here at any time.' : 'A side menu and new colours for all of Ownbuddy. Your files do not change, and you can switch back here at any time.'}</p>
<form method="post" action="/career/do/look-set" class="gr-inline">${csrfInput(ctx.csrf)}<input type="hidden" name="look" value="${on ? 'classic' : 'route'}"><button type="submit" class="btn btn-secondary">${on ? 'Go back to the classic look' : 'Use the new look'}</button></form></section>`;
}

export function render(ctx) {
  const modules = ctx.modules ?? ALL_ON;
  const query = ctx.query ?? new URLSearchParams();
  const onCount = MODULE_KEYS.filter((k) => modules[k] === true).length;
  const saved = query.get('saved');
  const savedKey = MODULE_KEYS.includes(saved) ? saved : null;
  let note = '';
  if (savedKey) {
    const now = modules[savedKey] === true;
    note = html`<div class="notice notice-success" role="status"><p>Saved. ${labelOf(savedKey)} is now ${now ? 'on' : 'off'}.${now ? '' : ' Its files are kept.'}</p></div>`;
  } else if (query.get('error') === 'last') {
    note = html`<div class="notice notice-danger" role="status"><p>Keep at least one part on. Turn on another part first.</p></div>`;
  }
  const home = html`<li class="mod-row" id="m-home"><span class="mod-ic m-home">${icon('home')}</span><div class="mod-text"><strong>Home</strong><p class="note">Your day at a glance. Always on.</p></div><span class="switch-word always">Always on</span></li>`;
  return {
    title: savedKey ? 'Saved: Settings' : 'Settings',
    body: html`${pageHeader({ title: 'Settings', sub: SUB })}${onThisPage(ctx.macApp?.on, ctx.phones)}${note}<ul class="mod-list" id="parts">${home}${MODULE_KEYS.map((k) => row(k, modules[k] === true, onCount === 1, ctx.csrf))}</ul>${aiCard(ctx)}${morningRow(ctx)}${alertsRow(ctx)}${jobsCard(ctx.jobStates)}${backupsCard(ctx, ctx.careState)}${checkCard(ctx)}${macAppCard(ctx)}${phoneCard(ctx)}${lookRow(ctx)}${updatesCard(ctx)}${ctx.hasProject ? html`<p class="note">Project shows because your project folder is here. It has no switch.</p>` : ''}<section class="gr-settings"><h2>Getting ready</h2><p class="note">A short checklist of what is needed before Ownbuddy works for you.</p><p><a class="btn btn-secondary" href="/getting-ready">Open Getting ready</a></p><form method="post" action="/career/do/getting-ready-show" class="gr-inline">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="/settings"><button type="submit" class="btn btn-quiet">Show Getting ready on Home again</button></form></section><section class="gr-settings" id="report"><h2>Something not working?</h2><div class="row-actions row-actions-start check-actions"><a class="btn btn-secondary" href="/settings/check">Check everything works</a><a class="btn btn-secondary" href="${reportHref('/settings')}">Report a problem</a></div></section>${modules.career === true ? html`<p class="note">Job hunt has its own settings: <a href="/career/settings">Open Job hunt settings</a>.</p>` : ''}`,
  };
}
