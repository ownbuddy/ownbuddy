// The Studio page shell: top module bar with the date line, the Career section links row (with a More fold),
// the phone bottom bar and its drawer. No JavaScript is needed for any of it. The theme button is un-hidden by theme.js.
import { holdsAll } from './run/hold-state.mjs';
import { newNames } from './look/phrases.mjs';
import { hideHeadings } from './safe-headings.mjs';
import { reportHref } from './page-type.mjs';
import { html, raw, icon, CAREER_MENU, mapHtml, escapeHtml } from './html.mjs';
import { localToday, longDate } from './dates.mjs';
import { ROOM_LINKS } from './career-menu.mjs';
import { ALL_ON, isOn } from './modules.mjs';
import { routeFrame } from './look/frame.mjs';
import { placeWord } from './look/words.mjs';
import { CAL_FILE_HREF, CAL_REMINDER } from './routes.mjs';
import { forPhone } from './phone/draw.mjs';

export const labelOf = (key) => NAV.find(([, , k]) => k === key)?.[1] ?? 'This part';

export const NAV = [
  ['/', 'Home', 'home'],
  ['/career', 'Job hunt', 'career'],
  ['/learn', 'Study notes', 'learn'],
  ['/notes', 'Notes', 'notes'],
  ['/letters', 'Documents', 'letters'],
  ['/reminders', 'Reminders', 'reminders'],
  ['/expenses', 'Expenses', 'expenses'],
  ['/people', 'Friends & family', 'people'],
  ['/project', 'Project', 'project'],
];

// Small counts next to a menu item (for example the Runs that are running). Set by the app, never from a request.
const BADGES = new Map();
export function setMenuBadge(href, n) { if (n > 0) BADGES.set(href, Math.floor(n)); else BADGES.delete(href); }

// Home matches only '/'; every other item matches on the first path part.
function isCurrent(href, path) {
  if (href === '/') return path === '/';
  return path === href || path.startsWith(`${href}/`);
}

// The module a path belongs to (the word after mod- on the body, which sets the accent colour).
export function moduleOf(path) {
  const hit = NAV.find(([href]) => isCurrent(href, path));
  return hit ? hit[2] : 'home';
}

// Which Career menu item a path belongs to. Detail pages and anything else
// under /career keep Pipeline; the log of changes is History.
export function careerCurrent(path) {
  if (path === '/career') return '/career';
  if (path === '/career/actions' || path.startsWith('/career/actions/')) return '/career/history';
  for (const [href] of CAREER_MENU.slice(2)) if (isCurrent(href, path)) return href;
  return '/career/applications';
}

const MAIN_LINKS = 6; // Today, Pipeline, Inbox, Follow-ups, Find jobs, Apply for me; the rest sit in the More fold

function careerLink([href, label], current, cls = '') {
  const badge = BADGES.has(href) ? html` <span class="menu-badge">${BADGES.get(href)}</span>` : '';
  return html`<a${cls ? html` class="${cls}"` : ''} href="${href}"${href === current ? raw(' aria-current="page"') : ''}>${label}${badge}</a>`;
}

// The section links row: six links, up to three more when they fit, a More fold made with <details>, and the Ask link.
function careerBar(current, path = current) {
  const main = CAREER_MENU.slice(0, MAIN_LINKS);
  const room = ROOM_LINKS.map((href) => CAREER_MENU.find((m) => m[0] === href));
  const rest = CAREER_MENU.slice(MAIN_LINKS).filter((m) => !room.includes(m));
  const inMore = [...room, ...rest].find(([href]) => href === current);
  const at = ROOM_LINKS.indexOf(current) + 1; // 1 to 3: this page has its own tab when the row is wide enough
  const ask = current === '/career/assistant' ? ''
    : html`<a class="btn btn-quiet btn-sm sec-ask" href="/career/assistant?page=${encodeURIComponent(path)}">${icon('ask')} Ask</a>`;
  return html`<nav class="sec" aria-label="Job hunt">${main.map((m) => careerLink(m, current))}${room.map((m, i) => careerLink(m, current, `row-${i + 1}`))}<details class="more${inMore ? ' cur' : ''}${at ? ` cur-${at}` : ''}"><summary>More${inMore ? html`<span class="more-now">: ${inMore[1]}</span>` : ''}</summary><div class="more-list">${room.map((m, i) => careerLink(m, current, `fold-${i + 1}`))}${rest.map((m) => careerLink(m, current))}</div></details>${ask}</nav>`;
}

// careerPage(current, { title, header, body, next }): the Career page shell. The title block comes first, then the section row,
// then the optional Next step card (safe HTML from next-step.mjs), then the page.
export function careerPage(current, { title, header = '', body = '', path = current, next = '' } = {}) {
  return { title, body: html`<div class="career-shell"><div class="career-main">${header}${careerBar(current, path)}${next}${body}</div></div>` };
}

const modLink = ([href, label, ic], path) => {
  const here = isCurrent(href, path);
  return html`<a class="nav-item m-${ic}${here ? ' is-open' : ''}" href="${href}"${here ? raw(' aria-current="true"') : ''}>${icon(ic)}<span class="label">${label}</span></a>`;
};

// Phone bottom bar: four modules and More (which opens the drawer with all of them). A paired phone has Documents
// where a narrow window on the Mac has Study notes.
const BOTTOM = ['/', '/reminders', '/career', '/learn'];
const PAIRED_BOTTOM = ['/', '/reminders', '/career', '/letters'];
function bottomBar(path, nav = NAV, bottom = BOTTOM) {
  const here = path === '/settings';
  const links = nav.filter(([href]) => bottom.includes(href)).sort((a, b) => bottom.indexOf(a[0]) - bottom.indexOf(b[0]))
    .map(([href, label, ic]) => html`<a href="${href}"${isCurrent(href, path) ? raw(' aria-current="page"') : ''}>${icon(ic)}<span>${label}</span></a>`);
  const moreHere = nav.some(([href]) => !bottom.includes(href) && isCurrent(href, path));
  return html`<nav class="bottombar" aria-label="Quick">${links}<a href="#more-menu" aria-controls="more-menu"${moreHere ? raw(' aria-current="page"') : ''}>${icon('menu')}<span>More</span></a></nav>
<nav class="drawer" id="more-menu" aria-label="All modules"><h2>All modules</h2>${nav.map((n) => modLink(n, path))}<hr><a class="nav-item${here ? ' is-open' : ''}" href="/settings"${here ? raw(' aria-current="page"') : ''}>${icon('gear')}<span class="label">Settings</span></a><a class="btn btn-quiet" href="#">Close</a></nav>
<a class="scrim" href="#" aria-label="Close menu" tabindex="-1"></a>`;
}

// The shortcut help panel. Hidden until keys.js opens it (the page never needs it).
const KEYS = [['g then h', 'Go to Home'], ['g then t', 'Go to Job hunt Today'], ['g then p', 'Go to the Pipeline'], ['g then f', 'Go to Follow-ups'], ['g then s', 'Go to Settings'], ['/', 'Jump to the search box'], ['?', 'Show or hide this list'], ['Esc', 'Close this list']];
const keysHelp = (path, keys = KEYS) => html`<div class="keys-help" id="keys-help" role="dialog" aria-modal="true" aria-labelledby="keys-title" hidden><div class="keys-card"><h2 id="keys-title">Keyboard shortcuts</h2>
<dl>${keys.map(([k, d]) => html`<dt><kbd>${k}</kbd></dt><dd>${d}</dd>`)}</dl>
<p class="note">Shortcuts do not work while you are typing in a box.</p><button type="button" class="btn btn-secondary btn-sm">Close</button><p><a href="${reportHref(path)}">Report a problem</a></p></div></div>`;

// Pages that belong to no part of the menu: the top row of a phone says their own name.
const FRAME_TITLE = { '/tasks': 'Tasks', '/report': 'Report a problem', '/settings': 'Settings', '/settings/ollama': 'Settings', '/getting-ready': 'Getting ready' };

// The same shortcuts, with the new page names.
const ROUTE_KEYS = KEYS.map(([k, d]) => [k, d.replace(/(Today|the Pipeline|Follow-ups)$/, (name) => placeWord(name.replace('the ', '')))]).concat([['a, s, l', 'On Next up: the choices on the card'], ['u', 'On Next up: undo']]);

const STYLES = ['style', 'base', 'components', 'career', 'runs', 'scan', 'studio', 'analytics', 'assistant', 'pages', 'design', 'prep', 'life', 'paste'];

// The menu without the Project tab when the founder's project/ folder is missing (a friend's copy).
// Turned-off modules (see modules.mjs) leave the menu too; Home and Project are never in that list.
export const navFor = (hasProject = true, modules = ALL_ON) =>
  NAV.filter(([href, , key]) => (hasProject || href !== '/project') && isOn(modules, key));

// The Tasks link in the header: a count of tasks that are waiting, working or need you. The number is hidden from
// screen readers; the link's name says it in words.
export function tasksLink(count = 0, path = '') {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const name = n ? `Tasks, ${n} need attention` : 'Tasks';
  return html`<a class="nav-item theme-btn tasks-btn" href="/tasks" aria-label="${name}" title="${name}"${path === '/tasks' || path.startsWith('/tasks/') ? raw(' aria-current="page"') : ''}>${icon('runs')}${n ? html`<span class="task-badge" aria-hidden="true">${n}</span>` : ''}</a>`;
}

// Pages made from the person's own files. With "Hide private details" on, everything in them is unreadable except the app's
// own headings, buttons and labels (base.css). Settings and Getting ready hold the app's text.
const PRIVATE_PAGES = /^\/(?:$|(?:career|people|reminders|notes|letters|expenses|learn|tasks|project|problem)(?:\/|$))/;
export const isPrivatePath = (path) => PRIVATE_PAGES.test(path);

// On a page about one thing (a person, a letter, a topic) the main heading is that thing's name.
const DETAIL_PAGES = /^\/career\/applications\/\d+$|^\/(?:people|reminders|notes|letters|learn|expenses\/t)\/(?!new$|do\/|earlier-questions$)./;

// The page's own address for its refresh tag: GET and HEAD only, without the # part, and only a path on this site
// (//x and /\x would go to another one).
const ON_SITE = /^\/(?![/\\])/;
export function selfAddress(method, url) {
  const self = String(url ?? '').split('#')[0];
  return (method === 'GET' || method === 'HEAD') && ON_SITE.test(self) ? self : '';
}

// A refresh tag without an address does not load the page again when the address has a #. static/refresh.js does it
// instead; without JavaScript the tag inside noscript works, now with the address. Tags with their own address stay.
const REFRESH_TAG = /<meta http-equiv="refresh" content="(\d+)">/g;
const ownRefresh = (s, self) => s.replace(REFRESH_TAG, (tag, n) => `<noscript data-refresh="${n}"><meta http-equiv="refresh" content="${n}; url=${escapeHtml(self)}"></noscript>`);

export function layout({ title, body, place, lights, path = '/', today = localToday(), hasProject = true, modules = ALL_ON, tasks = 0, look = 'classic', otherAi = false, refresh = '', self = '', phone = null }) {
  if (ON_SITE.test(self) && body?.__html !== undefined) body = mapHtml(body, (s) => ownRefresh(s, self));
  const updates = String(body?.__html ?? '').includes('<noscript data-refresh='); // only these pages load refresh.js
  const route = look === 'route';
  if (lights === '/settings') path = lights; // the confirmation of a change made there
  const nav = navFor(hasProject && !phone, modules); // Project is for the Mac
  const paired = phone ? PAIRED_BOTTOM : null;
  // A Career path without the section row (a 404 or an error page) still gets it, so Career is always reachable.
  // It goes under the page's title, as careerPage does.
  const fallback = !route && path.startsWith('/career') && isOn(modules, 'career') && !String(body?.__html ?? '').includes('<nav class="sec"') ? careerBar(careerCurrent(path), path) : '';
  const shown = isPrivatePath(path) && body?.__html !== undefined ? mapHtml(body, hideHeadings) : body;
  const titled = fallback && String(body?.__html ?? '').startsWith('<header class="page-head">');
  const drawnBody = titled ? mapHtml(body, (s) => s.replace('</header>', () => `</header>${fallback.__html}`)) : html`${fallback}${shown}`;
  // While files are being put back every other page says so on top. The restore page itself has the whole story.
  const restoring = holdsAll() && !String(body?.__html ?? '').includes('data-restore-wait');
  const content = restoring ? html`<div class="notice" role="status"><div>A restore is running, so buttons wait until it ends. <a href="/restore">See the restore</a></div></div>${drawnBody}` : drawnBody;
  const pageClass = `page${isPrivatePath(path) ? ' private-page' : ''}${DETAIL_PAGES.test(path) && !CAL_REMINDER.test(path) ? ' detail-page' : ''}`;
  const drawn = html`<!doctype html>
<html lang="en" data-theme="light"${route ? raw(' data-look="route"') : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} - Ownbuddy</title>
${CAL_FILE_HREF.test(refresh) ? html`<meta http-equiv="refresh" content="1; url=${refresh}">
` : ''}<link rel="icon" href="/static/favicon.svg" type="image/svg+xml">
${STYLES.map((n) => html`<link rel="stylesheet" href="/static/${n}.css">
`)}${route ? html`<link rel="stylesheet" href="/static/route.css">
<link rel="stylesheet" href="/static/route-focus.css">
<link rel="stylesheet" href="/static/route-pages.css">
` : ''}<script src="/static/theme.js"></script>
<script src="/static/mask.js"></script>
<script src="/static/copy.js" defer></script>
<script src="/static/form-keep.js" defer></script>
<script src="/static/tray.js" defer></script>
<script src="/static/tasks-live.js" defer></script>
<script src="/static/keys.js" defer></script>${updates ? html`
<script src="/static/refresh.js" defer></script>` : ''}
</head>
<body class="mod-${moduleOf(path)}">
<a class="skip" href="#main">Skip to content</a>
${route ? html`${routeFrame({ otherAi, content, path, today, nav, title: place ?? FRAME_TITLE[path] ?? labelOf(moduleOf(path)), lights, tasksButton: tasksLink(tasks, path), badges: BADGES, rowCurrent: careerCurrent(path), pageClass, paired })}
${keysHelp(path, ROUTE_KEYS)}` : html`<header class="topnav"><a class="brand" href="/"><span class="logo" aria-hidden="true"></span><span class="brand-word">Ownbuddy</span></a>
<nav class="modbar" aria-label="Main">${nav.map((n) => modLink(n, path))}</nav>
<time class="today-d" datetime="${today}">${longDate(today)}</time>
<span class="mask-flag">Masked</span>
<button id="mask-toggle" type="button" hidden class="nav-item theme-btn mask-btn" aria-pressed="false" aria-label="Hide private details" title="Hide private details"><span class="mask-off">${icon('eye')}</span><span class="mask-on">${icon('eye-off')}</span></button>
<button id="theme-toggle" type="button" hidden class="nav-item theme-btn" aria-label="Switch between light and dark">${icon('theme')}<span class="sr-only">Light or dark</span></button>
<button id="keys-open" type="button" hidden class="theme-btn keys-btn" aria-label="Keyboard shortcuts" aria-controls="keys-help">?</button>
${tasksLink(tasks, path)}
<a class="nav-item theme-btn settings-btn" href="/settings" aria-label="${BADGES.has('/settings') ? 'Settings, a new version is ready' : 'Settings'}" title="Settings"${path === '/settings' ? raw(' aria-current="page"') : ''}>${icon('gear')}${BADGES.has('/settings') ? html`<span class="dot-badge" aria-hidden="true"></span>` : ''}</a></header>
<main>
<div class="${pageClass}" id="main">
${content}
</div>
</main>
${bottomBar(path, nav, paired ?? BOTTOM)}
${keysHelp(path)}`}
</body>
</html>
`;
  const named = route ? mapHtml(drawn, (s) => newNames(s, path)) : drawn;
  return phone ? mapHtml(named, (s) => forPhone(s, phone)) : named; // phone: phoneOf(req) and its address
}
