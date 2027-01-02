// A page as a paired phone gets it: what rules.mjs would refuse is not drawn. A form or button goes; a link drawn as a
// button goes too; a plain link leaves its words. Only the phone's copy of the drawn page is changed, so the Mac's pages
// stay as they are. The server refuses these things all the same (gate.mjs): this only keeps them off the screen.
// The page is built by the html helper, which escapes "<", ">" and quotes in every value, so tags can be matched as text.
import { html } from '../html.mjs';
import { ruleFor, ruleForFields } from './rules.mjs';

// The one box for set-up that is not finished (Home, and Job hunt's "Finish your setup").
export const FINISH = html`<div class="notice notice-info" role="status"><div><p>Finish setting up on your Mac. Some things do not work until then.</p></div></div>`;

// What makes a page the Home Screen app's, as on the door's own pages (pages.mjs). phone.js sets the dark bar colour.
const HEAD = `<meta name="theme-color" content="#f3f5fa">
<link rel="manifest" href="/static/manifest.webmanifest"><link rel="apple-touch-icon" href="/static/icon-180.png">
<script src="/static/phone.js" defer></script><link rel="stylesheet" href="/static/phone-app.css">
`;
const ON_MAC = 'Do this on your Mac';
// The same, for a page that leaves a Mac only part out by itself.
export const ON_MAC_NOTE = html`<p class="note">${ON_MAC}.</p>`;
const GONE = '\u0000'; // where a form stood, until the folds left empty by it are taken away
const BASE = 'http://localhost'; // only to take a link apart
const CONTROL = /\sclass="[^"]*(?:\bbtn\b|\btile\b|\bnav-item\b|\brt-)/;
const PLAIN = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };

const attr = (tag, name) => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return found === undefined ? null : found.replace(/&(?:amp|quot|#39|lt|gt);/g, (e) => PLAIN[e]);
};

// An address of this page as { path, url, hash }, or null for one that leaves Ownbuddy.
function inside(href, here) {
  try {
    const u = new URL(href, `${BASE}${here}`);
    return u.origin === BASE ? { path: u.pathname, url: `${u.pathname}${u.search}`, hash: u.hash } : null;
  } catch { return null; }
}

// phone: the request's mark, with its address: { url, runKind, plan }.
export function forPhone(page, { url: here = '/', runKind, plan }) {
  const verdict = (method, url, fields) => {
    const said = ruleFor({ method, url, runKind, plan });
    return said === 'fields' ? ruleForFields({ url, fields, runKind }) : said;
  };
  // A form posts or asks; its hidden values and the pressed button say what for.
  const allowed = (formTag, inner, button = '') => {
    const to = inside(attr(button, 'formaction') || attr(formTag, 'action') || here, here);
    if (!to) return true;
    const method = String(attr(button, 'formmethod') || attr(formTag, 'method') || 'get').toUpperCase();
    const fields = new URLSearchParams();
    for (const [tag] of `${inner.match(/<input\b[^>]*\stype="hidden"[^>]*>/g)?.join('') ?? ''}${button}`.matchAll(/<(?:input|button)\b[^>]*>/g)) {
      if (attr(tag, 'name')) fields.append(attr(tag, 'name'), attr(tag, 'value') ?? '');
    }
    return verdict(method, to.url, fields) === 'phone';
  };

  const goneForms = [];
  let s = String(page).replace(/(<form\b[^>]*>)([\s\S]*?)<\/form>/g, (all, tag, inner) => {
    if (!allowed(tag, inner)) {
      if (attr(tag, 'id')) goneForms.push(attr(tag, 'id'));
      return GONE;
    }
    return all.replace(/<button\b[^>]*\sformaction="[^>]*>[\s\S]*?<\/button>/g, (b) => (allowed(tag, inner, /^<button\b[^>]*>/.exec(b)[0]) ? b : ''));
  });
  // Buttons that stand outside a form that is gone.
  for (const id of goneForms) s = s.replace(/<button\b[^>]*>[\s\S]*?<\/button>/g, (b) => (attr(/^<button\b[^>]*>/.exec(b)[0], 'form') === id ? '' : b));

  s = s.replace(/(<a\b[^>]*>)([\s\S]*?)<\/a>/g, (all, tag, words) => {
    const href = attr(tag, 'href');
    const to = href === null || href.startsWith('#') ? null : inside(href, here);
    if (!to) return all;
    // The phone's Settings has none of the Mac's parts, so a way to one of them says where it is.
    // Draft form answers is not offered on a phone: reading the form and filling it happen on the Mac.
    if (to.path === '/career/apply-helper') return `<span class="note">Draft form answers: do this on your Mac</span>`;
    const macPart = to.path === '/settings' && (to.hash !== '' || !/\sclass="/.test(tag));
    if (!macPart && verdict('GET', to.url) === 'phone') return all;
    if (/^\/(?:getting-ready|sign-in)(?:\/|$)/.test(to.path)) return ON_MAC;
    if (to.path === '/restore' || CONTROL.test(tag)) return GONE;
    return macPart ? words.replace(/\.?$/, (dot) => ` on your Mac${dot}`) : words;
  });

  // A fold that held only what is gone.
  s = s.replace(/<details\b[^>]*>\s*<summary\b[^>]*>(?:(?!<\/summary>)[\s\S])*<\/summary>((?:(?!<\/?details\b)[\s\S])*)<\/details>/g,
    (all, rest) => (rest.includes(GONE) && !/<(?:input|select|textarea|button|img|a)\b/.test(rest) && !rest.replace(/<[^>]*>|\s|\u0000/g, '') ? '' : all));

  // A section whose every control is gone says where they are.
  s = s.replace(/<section\b[^>]*>(?:(?!<\/?section\b)[\s\S])*<\/section>/g, (all) => (all.includes(GONE) && !all.includes(`${ON_MAC}.`) && !/<(?:form|button|input|select|textarea)\b/.test(all)
    ? all.replace(/<\/section>$/, `<p class="note">${ON_MAC}.</p></section>`) : all));

  // Settings on a phone has no updates, so no mark that one is waiting.
  s = s.replaceAll(', a new version is ready"', '"').replace(/<span class="(?:dot-badge|rt-dot)"[^>]*><\/span>/g, '');
  // The small Settings page has these two buttons itself: the ones of the frame would take their place.
  if (inside(here, here)?.path.replace(/\/$/, '') === '/settings') {
    s = s.replace(/<button\b[^>]*\sid="(?:theme|mask)-toggle"[^>]*>[\s\S]*?<\/button>/g, (b) => (b.includes('phone-choice') ? b : ''));
  }
  return s.replaceAll(GONE, '').replace('</head>', () => `${HEAD}</head>`);
}
