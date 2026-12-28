// The frame of the new look: a side menu, a top row and, on a phone, a bottom row with the five places. The page inside it
// is the classic one until it has a new version. No JavaScript is needed: the phone menu opens by :target.
import { html, raw, icon, mapHtml } from '../html.mjs';
import { longDate } from '../dates.mjs';
import { PLACES, TASK_PAGES, placeOf, under } from './places.mjs';

// The classic section row. It is app text only (no words from the person's files).
const ROW = /<nav class="sec" aria-label="Job hunt">[\s\S]*?<\/nav>/;
const current = (on, exact) => (!on ? '' : exact ? raw(' aria-current="page"') : raw(' aria-current="true"'));

function tabs(label, pages, path, badges) {
  return html`<nav class="subnav rt-places" aria-label="${label}">${pages.map(([href, text]) => html`<a href="${href}"${current(under(href, path), path === href)}>${text}${badges.get(href) ? html` <span class="menu-badge">${badges.get(href)}</span>` : ''}</a>`)}</nav>`;
}

// The place the classic section row marks (a confirm page has no place of its own in its address).
const markedIn = (row) => (row && /<a(?![^>]*sec-ask)[^>]*href="([^"]+)" aria-current="page"/.exec(row)?.[1]) || '';
// A job page has its own way back to My jobs, so no tabs.
const JOB_PAGE = /^\/career\/applications\/\d+$/;

// Puts the current place's own pages where the section row was. A Job hunt page without a row gets it under its title.
function withPlaceTabs(content, path, rowCurrent, badges, career, lights, otherAi) {
  const s = String(content.__html);
  const row = ROW.exec(s)?.[0];
  let bar = '';
  if (career && TASK_PAGES.some(([href]) => under(href, path))) bar = tabs('Tasks', otherAi ? TASK_PAGES.map(([href, text]) => [href, text.replace('Claude', 'AI')]) : TASK_PAGES, path, badges);
  else if (career && (row !== undefined || path.startsWith('/career')) && !JOB_PAGE.test(path)) {
    const place = lights ? placeOf(lights) : placeOf(path) ?? placeOf(markedIn(row) || rowCurrent);
    // a tab that is a page of the place (Automatic searches) marks that page, not the one without a tab
    const open = place?.pages.find(([h]) => h.includes('?') && String(content?.__html ?? '').includes(`href="${h}" aria-current="page"`))?.[0];
    if (place && place.pages.length > 1) bar = tabs(place.label, place.pages, open ?? path, badges);
  }
  if (row !== undefined) return mapHtml(content, (t) => t.replace(ROW, () => bar.__html ?? ''));
  if (!bar) return content;
  return s.startsWith('<header class="page-head">') ? mapHtml(content, (t) => t.replace('</header>', () => `</header>${bar.__html}`)) : html`${bar}${content}`;
}

export function routeFrame({ content, path, today, nav, title, tasksButton, badges, rowCurrent, pageClass, lights, otherAi, paired }) {
  const career = nav.some(([, , key]) => key === 'career');
  const here = career && path.startsWith('/career') ? lights ? placeOf(lights) : (placeOf(path) ?? placeOf(markedIn(ROW.exec(String(content.__html))?.[0]) || rowCurrent)) : null;
  const top = ['/career/assistant', '/career/settings', '/career/runs'].some((h) => under(h, path));
  const place = top ? null : here;
  const link = (href, label, ic, on, exact, cls = 'rt-link') => html`<a class="${cls}" href="${href}"${current(on, exact)}>${icon(ic)}<span class="rt-label">${label}</span></a>`;
  const five = (cls) => PLACES.map((p) => link(p.pages[0][0], p.label, p.icon, place?.key === p.key, path === p.pages[0][0], cls));
  const module = ([href, label, ic], cls) => link(href, label, ic, href === '/' ? path === '/' : under(href, path), path === href, cls);
  const home = nav.find(([href]) => href === '/');
  const others = nav.filter(([href]) => href !== '/' && href !== '/career');
  const update = badges.has('/settings');
  const settingsName = update ? 'Settings, a new version is ready' : 'Settings';
  const ask = path.startsWith('/career') && !under('/career/assistant', path) ? `/career/assistant?page=${encodeURIComponent(path)}` : '/career/assistant';
  const prefs = career && path.startsWith('/career') ? ['/career/settings', 'Preferences'] : ['/settings', settingsName];
  const tabsOf = (list) => list.map((h) => nav.find(([href]) => href === h)).filter(Boolean).map((n) => module(n, 'rt-tab'));
  // Job hunt's tab on a phone stays marked on all of its pages (under() leaves them to the five places, which a phone has in More).
  const phoneTabs = (list) => list.map((h) => nav.find(([href]) => href === h)).filter(Boolean)
    .map(([href, label, ic]) => link(href, label, ic, href === '/career' ? path === href || path.startsWith('/career/') : href === '/' ? path === '/' : under(href, path), path === href, 'rt-tab'));
  // A paired phone has the parts, and More for the side menu (where Job hunt's five places are).
  const moreHere = paired && nav.some(([href]) => !paired.includes(href) && under(href, path));
  const bottom = paired ? [...phoneTabs(paired), html`<a class="rt-tab" href="#more-menu" aria-controls="more-menu"${current(moreHere, false)}>${icon('menu')}<span class="rt-label">More</span></a>`]
    : career ? five('rt-tab') : tabsOf(['/', '/reminders', '/learn']);
  return html`<div class="rt-frame">
<nav class="rt-side" id="more-menu" aria-label="Main"><a class="rt-brand" href="/"><span class="rt-logo" aria-hidden="true"></span><span class="rt-brand-word">Ownbuddy</span></a>
<a class="rt-link rt-close" href="#">${icon('close')}<span class="rt-label">Close menu</span></a>
${module(home, 'rt-link')}
${career ? html`<p class="rt-sec">Job hunt</p><div class="rt-core" role="group" aria-label="Job hunt">${five('rt-link')}</div><hr>` : ''}
${others.map((n) => module(n, 'rt-link rt-other'))}
<span class="rt-spacer"></span>
${update ? html`<a class="rt-link rt-update" href="/settings#updates">${icon('download')}<span class="rt-label">New version</span></a>` : ''}
<a class="rt-link rt-other settings-btn" href="/settings" aria-label="${settingsName}"${current(path === '/settings', true)}>${icon('gear')}<span class="rt-label">Settings</span></a>
<button id="mask-toggle" type="button" hidden class="rt-link mask-btn" aria-pressed="false" aria-label="Hide private details" title="Hide private details"><span class="mask-off">${icon('eye')}</span><span class="mask-on">${icon('eye-off')}</span><span class="rt-label">Hide private</span></button>
<button id="keys-open" type="button" hidden class="rt-link rt-keys" aria-label="Keyboard shortcuts" aria-controls="keys-help"><span class="rt-q" aria-hidden="true">?</span><span class="rt-label">Keyboard keys</span></button>
<button id="theme-toggle" type="button" hidden class="rt-link" aria-label="Switch between light and dark">${icon('theme')}<span class="rt-label">Light or dark</span></button></nav>
<a class="rt-scrim" href="#" aria-label="Close menu" tabindex="-1"></a>
<div class="rt-col">
<header class="rt-top"><a class="rt-sq rt-menu" href="#more-menu" aria-controls="more-menu" aria-label="${update ? 'All of Ownbuddy, a new version is ready' : 'All of Ownbuddy'}">${icon('menu')}${update ? html`<span class="rt-dot" aria-hidden="true"></span>` : ''}</a>
<span class="rt-title">${title}</span>
<time class="today-d" datetime="${today}">${longDate(today)}</time>
<span class="mask-flag">Masked</span>
<span class="rt-gap"></span>
${career ? html`<a class="rt-sq rt-ask" href="${ask}"${current(under('/career/assistant', path), true)}>${icon('assistant')}<span class="rt-ask-word">Ask</span></a>` : ''}
${tasksButton}
<a class="rt-sq rt-prefs" href="${prefs[0]}" aria-label="${prefs[1]}" title="${prefs[1]}"${current(path === prefs[0], true)}>${icon('settings')}</a></header>
<main>
<div class="${pageClass}" id="main">
${withPlaceTabs(content, path, rowCurrent, badges, career, lights, otherAi)}
</div>
</main>
</div>
</div>
<nav class="rt-bottom" aria-label="${career && !paired ? 'Job hunt' : 'Quick'}">${bottom}</nav>`;
}
