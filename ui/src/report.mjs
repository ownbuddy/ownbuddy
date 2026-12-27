// What goes into a problem report: the technical details, the text, GitHub's "new issue" link and the warnings.
// The app sends nothing: the person presses the link. Nothing is stored and nothing is read from the data folder.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, zipVersion, REPOSITORY } from '../../scripts/update/update.mjs';

export const MAX_LINK = 6000;
export const CUT_NOTE = '[Shortened to fit the link. Use "Copy the text" in Ownbuddy to get all of it, and paste it here.]';
export const PARTS = [
  ['what', 'What happened?'],
  ['expected', 'What did you expect?'],
  ['before', 'What did you do just before?'],
];

export const tidy = (text) => String(text ?? '').replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();

const attempt = (fn) => { try { return fn(); } catch { return ''; } };
const macVersion = () => attempt(() => /<key>ProductVersion<\/key>\s*<string>([^<]*)</.exec(readFileSync('/System/Library/CoreServices/SystemVersion.plist', 'utf8'))?.[1] ?? '');

export function readSystem(rootDir) {
  return {
    version: attempt(() => readFileSync(join(rootDir, 'version.txt'), 'utf8').trim()),
    // local git only (rev-parse reads this folder); a ZIP copy has the version GitHub wrote into it
    commit: attempt(() => (existsSync(join(rootDir, '.git')) ? git(rootDir, ['rev-parse', 'HEAD'], { timeout: 5000 }) : zipVersion(rootDir))).slice(0, 7),
    platform: process.platform,
    macVersion: process.platform === 'darwin' ? macVersion() : '',
    node: process.versions.node,
  };
}

// Only a name from this fixed list, never the user agent text.
export function browserName(agent) {
  const a = String(agent ?? '');
  const hit = [['Edge', /Edg(?:e|A|iOS)?\//], ['Opera', /OPR\//], ['Firefox', /Firefox\/|FxiOS\//], ['Chrome', /Chrome\/|CriOS\//], ['Safari', /Safari\//]].find(([, re]) => re.test(a));
  return hit ? hit[0] : 'unknown';
}

// Every value must have its expected shape, so no name or path can slip in.
const shaped = (value, re) => (re.test(String(value ?? '')) ? String(value) : '');

export function details({ system, agent, page, screen }) {
  const os = system.platform === 'darwin' ? ['macOS version', shaped(system.macVersion, /^\d{1,3}(\.\d{1,3}){0,2}$/) || 'unknown']
    : ['Operating system', { win32: 'Windows', linux: 'Linux' }[system.platform] ?? 'other'];
  return [
    ['Ownbuddy version', shaped(system.version, /^\d{1,4}\.\d{1,4}\.\d{1,4}$/) || 'unknown'],
    ['Ownbuddy commit', shaped(system.commit, /^[0-9a-f]{7}$/) || 'unknown'],
    os,
    ['Node version', shaped(system.node, /^\d{1,3}\.\d{1,3}\.\d{1,3}$/) || 'unknown'],
    ['Browser', browserName(agent)],
    ['Page', `\`${page}\``], // in code marks: GitHub would hide <number> as if it were a tag
    ['Screen size', shaped(screen, /^\d{2,5}x\d{2,5}$/)],
  ].filter(([, v]) => v);
}

const linkFor = (title, body) => `${REPOSITORY}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;

// { title, full, body, link, cut }. body is exactly what the link gives GitHub; full is everything, for Copy.
export function buildReport(typed, list = []) {
  const clean = (s) => String(s).toWellFormed();
  const text = PARTS.filter(([k]) => typed[k]).map(([k, q]) => `### ${q}\n\n${clean(typed[k])}`).join('\n\n');
  const tech = list.length ? `\n\n### Technical details\n\n${list.map(([k, v]) => `- ${k}: ${v}`).join('\n')}` : '';
  const title = Array.from(clean(typed.what ?? '').split('\n')[0]).slice(0, 80).join('');
  const full = `${text}${tech}`;
  let body = full;
  const cut = linkFor(title, full).length > MAX_LINK;
  if (cut) {
    const chars = Array.from(text); // whole characters, so an emoji is never halved
    const short = (n) => `${chars.slice(0, n).join('')}\n\n${CUT_NOTE}${tech}`;
    let low = 0;
    let high = Math.min(chars.length, MAX_LINK);
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (linkFor(title, short(mid)).length <= MAX_LINK) low = mid; else high = mid - 1;
    }
    body = short(low);
  }
  return { title, full, body, link: linkFor(title, body), cut };
}

// Things that look private in the typed text: [[kind, the piece], ...]. Every pattern is bounded, so long text stays fast.
const DAY = String.raw`(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4})`;
// a date, a date with the hour of a time, or a date range
const DATE = new RegExp(`^${DAY}(?:[ -]{1,3}(?:\\d{1,2}|${DAY}))?$`);
const BROWSER = /^[1-9]\d{1,2}\.0\.\d{1,5}\.\d{1,3}$/; // the version of a browser, such as 140.0.7339.80
const PRICE = /^[1-9]\d{0,2}(?:\.\d{3})+$/; // with cents behind it: 1.234.567,00
// Looked for in this order: what one finds, the later ones do not see again.
const PATTERNS = [
  // people paste the address of the page they were on, and it can hold a name
  [/(?:https?:\/\/)?(?<![\w.])(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/[^\s"'<>`]{1,300}/gi, 'address of a page in your Ownbuddy'],
  [/(?<![A-Za-z0-9])(?:(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]{8,200}|AKIA[A-Z0-9]{8,40})/g, 'secret key'],
  // a file inside a backup, wherever the backup lies: the folder is named by date and time, and "files" comes next
  [/(?:(?<![^\s(])(?:~|\/|[A-Za-z]:\\|Ownbuddy(?: |%20)Backups)[^\n"'<>`]{0,300}?)?\d{4}-\d{2}-\d{2}(?: |%20)\d{2}\.\d{2}\.\d{2}(?:(?: |%20)\d{1,4})?(?:[\\/]|%2F|%5C)files(?:[\\/]|%2F|%5C)[^\n]{0,1000}/gi, 'path to your backups'],
  // a backup folder: its name holds a space, and so may the names in it, so the whole rest of the line counts
  [/(?:(?<![^\s(])(?:~|\/|[A-Za-z]:\\)[^\n"'<>`]{0,200}?Ownbuddy(?: |%20)Backups(?![A-Za-z0-9])|Ownbuddy(?: |%20)Backups(?=[\\/]))(?:[\\/][^\n"'<>`]{0,300})?/gi, 'path to your backups'],
  // a home folder path as it looks inside a web address
  [/(?:%(?:25)?(?:2F|5C))(?:Users|home)(?:%(?:25)?(?:2F|5C))[^\s"'<>`]{0,200}/gi, 'home folder path'],
  [/(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\|~\/)[^\s"'<>`]{0,200}/gi, 'home folder path'],
  [/(?<![\w-])data\/(?:(?:career|learning|letters|expenses|people|notes|ui-state)\/|reminders\.md)[^\s"'<>`]{0,200}/g, 'path to your own files'],
  // a disk's name may hold spaces and quotes, so the rest of the line counts
  [/(?:(?:\/|%(?:25)?2[Ff])[Vv][Oo][Ll][Uu][Mm][Ee][Ss](?:\/|%(?:25)?2[Ff])|(?<![\w.:-])\/(?:run\/)?media\/)[^\n<>`]{1,300}/g, 'disk or folder path'],
  [/[^\s@<>()"',;:]{1,64}@[^\s@<>()"',;:]{1,190}\.\p{L}{2,24}/gu, 'email address'],
  [/\+?\(?\d(?:[ ().\/-]{0,3}\d){5,}/g, numberKind],
];

function numberKind(m, after) {
  const digits = m.replace(/\D/g, '').length;
  if (DATE.test(m) || BROWSER.test(m) || (PRICE.test(m) && /^,\d{2}(?!\d)/.test(after))) return '';
  if (/^(?:\+|\(|0)/.test(m) && digits >= 7 && digits <= 15) return 'phone number';
  return digits >= 9 && /[ ().\/-]/.test(m) && digits <= 15 ? 'phone number' : 'long number';
}

export function findPrivate(text) {
  const typed = String(text ?? '');
  // Looked at with plain spaces and dashes. Each one is a single character, so places in the copy match the typed text.
  let rest = typed.replace(/\p{Zs}|\t/gu, ' ').replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, '-');
  const found = [];
  for (const [re, kind] of PATTERNS) {
    rest = rest.replace(re, (m, at, all) => {
      const name = typeof kind === 'function' ? kind(m, all.slice(at + m.length, at + m.length + 4)) : kind;
      if (!name) return m;
      found.push([name, typed.slice(at, at + m.length)]);
      return '\n'.repeat(m.length);
    });
  }
  return found;
}
