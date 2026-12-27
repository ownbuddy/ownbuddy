// Static files are read once, from a fixed list. No request path reaches the disk.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readText } from './files.mjs';
import { HEADERS } from './routes.mjs';

const JS = 'text/javascript; charset=utf-8';
const CSS = 'text/css; charset=utf-8';

function required(dir, name) {
  const text = readText(join(dir, name));
  if (text === null) throw new Error(`ownbuddy ui: missing static file ${name}`);
  return text;
}

export function loadStatics(dir) {
  const s = {
    '/static/style.css': [CSS, required(dir, 'style.css')],
    '/static/theme.js': [JS, required(dir, 'theme.js')],
    '/static/copy.js': [JS, required(dir, 'copy.js')],
    '/static/form-keep.js': [JS, required(dir, 'form-keep.js')],
  };
  for (const n of ['tray', 'keys', 'mask', 'notes-record', 'tasks-live', 'speak', 'focus', 'report', 'ai-choice', 'refresh', 'restore-wait']) s[`/static/${n}.js`] = [JS, readText(join(dir, `${n}.js`)) ?? ''];
  s['/static/favicon.svg'] = ['image/svg+xml', readText(join(dir, 'favicon.svg')) ?? ''];
  s['/static/mark.svg'] = ['image/svg+xml', readText(join(dir, 'mark.svg')) ?? '']; // the logo in the menu
  for (const n of ['base', 'components', 'career', 'runs', 'scan', 'studio', 'analytics', 'assistant', 'pages', 'design', 'prep', 'life', 'paste', 'route', 'route-focus', 'route-pages']) s[`/static/${n}.css`] = [CSS, readText(join(dir, `${n}.css`)) ?? ''];
  return s;
}

// The files only a phone gets. Kept out of loadStatics, so port 3100 never sends them; the phone door serves them
// before pairing (they hold nothing personal). The worker is at the root, so that it covers every page.
export function loadPhoneStatics(dir) {
  return {
    '/static/phone.css': [CSS, required(dir, 'phone.css')],
    '/static/phone.js': [JS, required(dir, 'phone.js')],
    '/static/phone-app.css': [CSS, required(dir, 'phone-app.css')],
    '/static/icon-180.png': ['image/png', readFileSync(join(dir, 'icon-180.png'))],
    '/static/manifest.webmanifest': ['application/manifest+json; charset=utf-8', required(dir, 'manifest.webmanifest')],
    '/phone-sw.js': [JS, required(dir, 'phone-sw.js')],
  };
}
// The headers of a phone page: the same, and it may load the manifest.
export const PHONE_HEADERS = { ...HEADERS, 'Content-Security-Policy': `${HEADERS['Content-Security-Policy']}; manifest-src 'self'` };

// The shipped design pictures: one PNG per design, named in designs.json. Read once, from that fixed list only.
// Returns { file: the parsed designs.json | null, pictures: { <design name>: Buffer } }.
export function loadShipped(dir) {
  const text = readText(join(dir, 'designs', 'designs.json'));
  let file = null;
  try { file = text ? JSON.parse(text) : null; } catch { file = null; }
  const pictures = {};
  for (const [name, d] of Object.entries(file?.designs ?? {})) {
    if (!/^[a-z0-9-]{1,60}$/.test(name) || d?.picture !== `${name}.png`) continue;
    try { pictures[name] = readFileSync(join(dir, 'designs', d.picture)); } catch { /* a missing picture is left out */ }
  }
  return { file, pictures };
}
