// "Ownbuddy on your iPhone": the card in Settings and the page /settings/iphone (specs/iphone.md). Every action is a
// form; the pages that wait load again by themselves. A GET changes nothing. The words that depend on the connection
// method come from connection.words, else they are Tailscale's (phone/tailscale-words.mjs, which shows the shape).
// The code is shown on the page and in the square only: never in a title or an address of this Mac.
import { html, raw, sens, badge } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { reportHref } from '../page-type.mjs';
import { qrHtml } from '../phone/qr.mjs';
import { MAX_PHONES } from '../phone/store.mjs';
import { WORDS } from '../phone/tailscale-words.mjs';

const PAGE = '/settings/iphone';
// What can be wrong. Only these reach the page's address, so nothing a request says is ever written into it (wiring.mjs).
export const FAILED = new Set(['missing', 'signed-out', 'off', 'no-certificate', 'public', 'old', 'other', 'renamed', 'port', 'failed']);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n) => String(n).padStart(2, '0');
const clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const day = (d, now) => `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;

const form = (csrf, to, label, kind = 'secondary', hidden = [], safe = false) => html`<form method="post" action="${PAGE}/${to}" class="gr-inline">${csrfInput(csrf)}${hidden.map(([n, v]) => html`<input type="hidden" name="${n}" value="${v}">`)}<button type="submit" class="btn btn-${kind}"${safe ? raw(' autofocus') : ''}>${label}</button></form>`;
const link = (href, label, kind = 'secondary') => html`<a class="btn btn-${kind}" href="${href}">${label}</a>`;
// The safe way out of a question: it comes first and has the focus.
const stay = (label) => html`<a class="btn btn-secondary" href="${PAGE}" autofocus>${label}</a>`;
const row = (...items) => html`<div class="row-actions row-actions-start update-actions">${items}</div>`;
const box = (cls, body) => html`<div class="${cls}" role="status"><div>${body}</div></div>`;
const told = (cls, first, rest = '', more = '') => box(cls, html`<p><strong>${first}</strong> ${rest}</p>${more}`);
// A page of the connection's company, in a new tab.
const outside = (to) => (to ? html`<a class="btn btn-quiet" href="${to[0]}" target="_blank" rel="noopener noreferrer">${to[1]}</a>` : '');
// Serve goes on without Ownbuddy (specs/iphone.md, task 12, F): said where it is turned on and off.
const STAYS = html`<p class="note">The connection stays on when Ownbuddy is closed. If other people have an account on this Mac, or before you delete Ownbuddy, turn phone access off first.</p>`;
const BETA = badge('Beta', 'warn'); // new, like the other new parts
const reload = (seconds) => html`<meta http-equiv="refresh" content="${Math.max(1, Math.round(seconds))}">`;

// What is wrong, in the connection's words. on: the feature is on already, so nothing was "not turned on".
function failure(words, code, on) {
  if (code === 'port') return told('warning', 'Another program is in the way.', 'Press Check again.');
  const own = words?.failures?.[code];
  if (own) return told(code === 'public' ? 'notice notice-danger' : 'warning', own[0], own[1], own[2] ? row(outside(own[2])) : '');
  const report = html`<p><a href="${reportHref('/settings')}">Report a problem</a></p>`;
  return on ? told('notice notice-danger', 'Your iPhone cannot reach this Mac right now.', 'Press Check again.', report)
    : told('notice notice-danger', 'Phone access could not be turned on.', 'Nothing was changed. Try again.', report);
}

// The card in Settings; nothing at all without a connection.
export function phoneCard(ctx) {
  if (!ctx.phones) return '';
  const s = ctx.phones.status();
  const card = (kind, tag, body) => html`<section class="card" id="iphone"><h2>Ownbuddy on your iPhone ${BETA} <span class="tag tag-${kind}">${tag}</span></h2>${body}</section>`;
  if (s.state === 'broken' || (s.on && s.problem)) {
    return card('warning', 'Needs a fix', html`${told('notice notice-danger', 'Your iPhone cannot reach this Mac right now.', 'Open this page to see why.')}${row(link(PAGE, 'See what is wrong', 'primary'))}`);
  }
  if (!s.on) {
    return card('neutral', 'Off', html`<p>Open your Ownbuddy on your iPhone. Your files stay on this Mac. The iPhone only shows them.</p><p class="note">Your Mac must be switched on and awake.</p>${row(link(PAGE, 'Set it up', 'primary'))}`);
  }
  const n = s.phones.filter((p) => !p.again).length;
  if (!n) return card('success', 'On', html`<p>No phone is connected yet.</p>${row(form(ctx.csrf, 'code', 'Connect a phone', 'primary'))}`);
  return card('success', 'On', html`<p>${n === 1 ? '1 phone is connected.' : `${n} phones are connected.`}</p>${row(link(PAGE, 'Manage phones'))}`);
}

// Home on the Mac, after a phone was connected: it stays until the person says they saw it.
export function phoneLine(ctx) {
  const n = ctx.phones && !ctx.phone ? ctx.phones.unseen() : 0;
  if (!n) return '';
  return html`${told('warning', n === 1 ? 'A phone was connected to your Ownbuddy.' : `${n} phones were connected to your Ownbuddy.`, 'If this was not you, remove it.', row(link(PAGE, 'See your phones'), form(ctx.csrf, 'seen', 'I saw this', 'quiet')))}`;
}

const view = (title, body) => ({ title, lights: '/settings', body: html`${pageHeader({ title, back: ['/settings', 'Settings'] })}${body}` });

function setUp({ words, csrf }, failed) {
  if (failed) {
    return view('Set up your iPhone', html`<section class="card">${failure(words, failed, false)}${row(form(csrf, 'on', failed === 'failed' ? 'Try again' : 'Check again', 'primary'), link('/settings', 'Back', 'quiet'))}</section>`);
  }
  const step = words?.step;
  const links = step?.links ? row(...step.links.map(outside)) : '';
  const warning = step?.warning ? told('warning', step.warning[0], step.warning[1]) : '';
  const method = step ? html`<h2>2. ${step.title}</h2><p>${step.text}</p><ol class="steps">${(step.steps ?? []).map((t) => html`<li>${t}</li>`)}</ol>${links}${step.note ? html`<p class="note">${step.note}</p>` : ''}${warning}` : '';
  return view('Set up your iPhone', html`<section class="card"><p>${BETA} This part of Ownbuddy is new.</p><h2>1. Know what you need</h2><p>Your Mac, your iPhone, and about 10 minutes. Your Mac must be on and awake when you use Ownbuddy on the iPhone.</p>${method}<h2>${step ? 3 : 2}. Turn it on</h2>${STAYS}${row(form(csrf, 'on', 'Turn on', 'primary'), link('/settings', 'Not now', 'quiet'))}</section>`);
}

// Before the name goes public. The name is the one the door was told, never one from the address bar.
// to: 'on' or 'check', where the answer goes.
function nameScreen({ words, csrf }, offered, to) {
  const w = words.name ?? WORDS.name;
  const again = to === 'on' ? form(csrf, 'on', 'Look again', 'secondary', [], true) : form(csrf, 'check', 'Look again', 'secondary', [], true);
  const name = [['name', offered]];
  const use = to === 'on' ? form(csrf, 'on', 'Use this name', 'primary', name) : form(csrf, 'check', 'Use this name', 'primary', name);
  return view('Set up your iPhone', html`<section class="card">${box('warning', html`<p><strong>${w.first}</strong> ${w.lead}</p><p class="addr">${sens(offered)}</p><p>${w.after}</p>`)}<p>${w.change}</p><p class="note">${w.network}</p>${row(again, use, link(to === 'on' ? '/settings' : PAGE, 'Back', 'quiet'), outside(w.link))}</section>`);
}

// The code, shown to be scanned or typed.
function codeScreen({ csrf, origin }, at) {
  const square = qrHtml(`${origin}/pair?code=${at.code}`); // null for a very long address: typing still works
  return view('Connect a phone', html`${reload(5)}<section class="card">${square ? html`<p>On your iPhone, open the Camera and point it at this square. Tap the yellow link that appears. The first time, the page can take half a minute to open.</p>` : ''}<div class="pair-grid">${square ?? ''}<div><p><strong>${square ? 'No camera?' : 'On your iPhone:'}</strong> Type this address in Safari:</p><p class="addr">${sens(origin)}</p><p>Then type this code:</p><p class="code-big">${at.code.slice(0, 3)} ${at.code.slice(3)}</p><p class="note">Works once. Use it before ${clock(new Date(at.until))}.</p></div></div>${box('notice notice-info', html`<p>Waiting for your iPhone. This page updates by itself.</p>`)}${row(form(csrf, 'cancel', 'Cancel'))}</section>`);
}

// Loads again only when the time to answer is over: a reload every few seconds could swallow the press.
function askScreen({ csrf, now }, at) {
  const answer = (allow, label, kind, safe) => form(csrf, 'answer', label, kind, [['request', at.request], ['allow', allow]], safe);
  return view('Connect a phone', html`${reload((Date.parse(at.until) - now.getTime()) / 1000 + 1)}<section class="card">${box('warning', html`<p><strong>Allow this phone?</strong> An iPhone typed your code. It will be able to read and change what is in your Ownbuddy.</p><p>Your iPhone shows this number too:</p><p class="code-big">${at.number}</p><p class="note">A different number, or you did not start this? Say no.</p><div class="confirm-buttons">${answer('no', 'No, do not allow', 'secondary', true)}${answer('yes', 'Yes, allow this phone', 'primary')}</div>`)}</section>`);
}

function lastUsed(phone, now) {
  if (!phone.last) return 'Not used yet.';
  const last = new Date(phone.last);
  return last.toDateString() === now.toDateString() ? `Last used today at ${clock(last)}.` : `Last used ${day(last, now)}.`;
}
const phoneList = (list, now) => html`<ul class="list-card">${list.map((p) => html`<li class="list-row"><div class="row-main"><p class="row-title"><strong>${p.name}</strong></p><p class="row-meta">Connected ${day(new Date(p.added), now)}. ${p.again ? 'Needs to connect again.' : lastUsed(p, now)}</p></div><div class="row-actions">${link(`${PAGE}?remove=${p.id}`, 'Remove', 'danger')}</div></li>`)}</ul>`;

// On, with no code on the screen: what just happened, then the phones.
function manage({ words, csrf, query, now }, s, at) {
  const done = query.get('done');
  const name = query.get('name') ?? '';
  const phones = s.phones;
  const full = phones.length >= MAX_PHONES;
  const newCode = (kind = 'primary') => (full ? '' : form(csrf, 'code', 'Make a new code', kind));
  // After 5 wrong codes the box above has its own, stronger "Turn off": only one is drawn.
  const turnOff = at.state === 'locked' ? '' : link(`${PAGE}?ask=off`, 'Turn off', 'quiet');

  let note = '';
  if (done === 'removed' && /^iPhone( \d{1,6})?$/.test(name)) note = box('notice notice-success', html`<p>${name} is removed. It can no longer open your Ownbuddy.</p>`);
  if (done === 'remove-failed') note = told('notice notice-danger', 'The phone was not removed.', 'Try again. If it still fails, press Turn off.');
  if (done === 'gone') note = told('warning', 'That phone is no longer waiting.', 'Nothing was connected.');

  // How the last code ended. "Connected" is said for ten minutes, and only while that phone is still listed.
  let ended = '';
  if (done !== 'removed' && at.state === 'connected' && phones.some((p) => p.id === at.phone.id && now - new Date(p.added) < 10 * 60000)) {
    ended = told('notice notice-success', 'Your iPhone is connected.', 'One step is left: put the icon on your iPhone. The iPhone shows how.');
  }
  if (at.state === 'no' || at.state === 'unanswered') ended = html`${told('notice notice-info', 'That phone was not allowed.', 'It can see nothing.')}${row(newCode('secondary'))}`;
  if (at.state === 'old') ended = html`${told('warning', 'The code is too old.', 'Nothing was connected.')}${row(newCode())}`;
  if (at.state === 'failed') ended = html`${told('notice notice-danger', 'The phone was not connected.', 'It could not be saved. Make a new code.')}${row(newCode())}`;
  if (at.state === 'locked') {
    const early = done === 'wait' && now.getTime() < Date.parse(at.until);
    ended = html`${told('notice notice-danger', 'Someone typed a wrong code 5 times.', 'The code is closed and nothing was connected. If this was not you, press Turn off.', early ? html`<p>Wait a minute, then press Make a new code.</p>` : '')}${row(newCode(), link(`${PAGE}?ask=off`, 'Turn off', 'danger'))}`;
  }

  const wrong = s.problem ? html`${failure(words, s.problem, true)}${row(form(csrf, 'check', 'Check again', 'primary'))}` : '';
  const offers = ended && at.state !== 'connected'; // that box has its own buttons
  let body;
  if (phones.length) {
    const again = phones.some((p) => p.again) ? box('warning', html`<p>Your Mac has a new name, so a phone marked below must be connected again.</p>`) : '';
    body = html`${again}${phoneList(phones, now)}${row(offers || full ? '' : form(csrf, 'code', 'Connect a phone', 'primary'), turnOff)}<p class="note">Lost a phone? Remove it here.</p>${full ? html`<p class="note">${MAX_PHONES} phones are connected, the most there can be. Remove one to connect another.</p>` : ''}`;
  } else if (offers) body = turnOff ? row(turnOff) : '';
  else body = html`<div class="empty-state"><p class="empty-title">No phone is connected yet.</p><p class="empty-text">Have your iPhone next to you.</p>${form(csrf, 'code', 'Connect a phone', 'primary')}</div>${row(turnOff)}`;
  return view('Ownbuddy on your iPhone', html`${note}${wrong}${ended}${body}`);
}

// ctx: { phones, csrf, query, now }. One screen, chosen from what is true now; the address only adds a question or a result.
export function phonePage({ phones, csrf, query, now }) {
  const s = phones.status();
  const words = phones.connection.words ?? WORDS;
  const base = { words, csrf, query, now, origin: s.origin };
  const done = query.get('done');
  const offered = query.get('ask') === 'name' ? phones.offered() : null;

  // It could not be saved, so after a restart it would be on again.
  if (done === 'off-failed') {
    return view('Ownbuddy on your iPhone', html`${told('notice notice-danger', 'Phone access is still on.', 'It could not be turned off. Quit Ownbuddy to stop all access, then try again.')}${row(form(csrf, 'off', 'Turn off', 'danger'))}`);
  }
  if (offered && !(s.on && offered === s.origin)) return nameScreen(base, offered, s.on ? 'check' : 'on');
  if (s.state === 'broken') {
    return view('Ownbuddy on your iPhone', html`${told('notice notice-danger', 'The list of phones could not be read.', 'No phone can get in. Turn it on again, then connect your phones again.')}${row(form(csrf, 'on', 'Turn on again', 'primary'))}`);
  }
  if (!s.on) {
    if (done === 'off-open' || s.closing) { // for as long as the connection may still be there
      return view('Ownbuddy on your iPhone', html`${told('warning', 'Phone access is off, but the connection to your iPhone could not be closed.', 'No phone can open your Ownbuddy. Press the button to try to close it again.')}${words?.offNote ? html`<p class="note">${words.offNote}</p>` : ''}${row(form(csrf, 'off', 'Close the connection', 'primary'))}`);
    }
    if (done === 'off') return view('Ownbuddy on your iPhone', box('notice notice-success', html`<p>Phone access is off. No phone can open your Ownbuddy.</p>${words?.offNote ? html`<p class="note">${words.offNote}</p>` : ''}`));
    const failed = query.get('failed') ?? '';
    return setUp(base, FAILED.has(failed) ? failed : '');
  }

  if (query.get('ask') === 'off') {
    return view('Ownbuddy on your iPhone', box('warning', html`<p><strong>Turn off Ownbuddy on your iPhone?</strong> All phones lose access at once and are removed from the list. Your files do not change.</p><div class="confirm-buttons">${stay('Keep it on')}${form(csrf, 'off', 'Turn off', 'danger')}</div>${STAYS}`));
  }
  const removing = s.phones.find((p) => p.id === query.get('remove'));
  if (removing) {
    return view('Ownbuddy on your iPhone', box('warning', html`<p><strong>Remove ${removing.name}?</strong> It loses access at once. To use it again you connect it again.</p><div class="confirm-buttons">${stay('Keep the phone')}${form(csrf, 'remove', 'Remove the phone', 'danger', [['id', removing.id]])}</div>`));
  }

  const at = phones.pairing.mac();
  if (at.state === 'code') return codeScreen(base, at);
  if (at.state === 'ask') return askScreen(base, at);
  // Said yes; the phone has not fetched its key yet.
  if (at.state === 'allowed') return view('Connect a phone', html`${reload(5)}<section class="card">${box('notice notice-info', html`<p>Waiting for your iPhone. This page updates by itself.</p>`)}${row(form(csrf, 'cancel', 'Cancel'))}</section>`);
  return manage(base, s, at);
}
