// Contrast check for the colour tokens in static/style.css. Every text colour must reach 4.5 against
// the backgrounds it is used on, in both themes. Run: node tools/contrast.mjs (exit 1 on a failure).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIN = 4.5;
const TEXT = ['text', 'muted', 'faint', 'accent', 'accent-hover', 'success', 'warning', 'danger', 'info', 'violet', 'teal',
  'mod-home', 'mod-career', 'mod-learn', 'mod-letters', 'mod-reminders', 'mod-expenses', 'mod-people'];
const SURFACES = ['bg', 'surface', 'raised', 'hover'];
const SOFT = [['success', 'success-soft'], ['warning', 'warning-soft'], ['danger', 'danger-soft'], ['info', 'info-soft'],
  ['violet', 'violet-soft'], ['accent', 'accent-soft'], ['text', 'accent-soft'], ['muted', 'accent-soft']];

// Reads --name: value pairs per theme. :root and the light selector are light; the dark selector is dark.
export function readTokens(css) {
  const out = { light: {}, dark: {} };
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, sel, body] of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const theme = sel.includes('[data-theme="dark"]') ? 'dark' : (sel.includes(':root') || sel.includes('[data-theme="light"]')) ? 'light' : null;
    if (!theme) continue;
    for (const [, k, v] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[theme][k] = v.trim();
  }
  for (const k of Object.keys(out.light)) if (!(k in out.dark)) out.dark[k] = out.light[k];
  return out;
}

// A colour as [r, g, b, alpha]. Supports #rrggbb, rgb(r g b / a) and var(--x).
function parse(value, tokens, seen = 0) {
  const v = String(value).trim();
  const ref = /^var\(--([\w-]+)\)$/.exec(v);
  if (ref && seen < 6) return parse(tokens[ref[1]], tokens, seen + 1);
  let m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)$/.exec(v);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  throw new Error(`cannot read colour: ${v}`);
}

const over = (top, base) => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3])).concat(1);
const lum = ([r, g, b]) => [r, g, b].map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; })
  .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Returns { rows, failures }. A row is [theme, text token, background name, ratio].
export function checkContrast(css) {
  const all = readTokens(css);
  const rows = [];
  for (const theme of ['light', 'dark']) {
    const t = all[theme];
    const c = (name) => parse(`var(--${name})`, t);
    const modAlpha = parseFloat(t['mod-alpha']) / 100;
    const add = (fgName, fg, bgName, bg) => rows.push([theme, fgName, bgName, ratio(fg, bg)]);
    for (const fg of TEXT) for (const bg of SURFACES) add(fg, c(fg), bg, c(bg));
    for (const [fg, soft] of SOFT) for (const base of ['surface', 'bg']) add(fg, c(fg), `${soft} on ${base}`, over(c(soft), c(base)));
    for (const mod of TEXT.filter((n) => n.startsWith('mod-'))) for (const base of ['surface', 'bg']) {
      add(mod, c(mod), `mod-soft on ${base}`, over([...c(mod).slice(0, 3), modAlpha], c(base)));
    }
    add('accent-ink', c('accent-ink'), 'accent', c('accent'));
    add('accent-ink', c('accent-ink'), 'accent-hover', c('accent-hover'));
    add('danger-ink', c('danger-ink'), 'danger', c('danger'));
    // The new look (route.css): the side menu, the yellow marker and match badge, and the cobalt line.
    if (t.side) {
      for (const [fg, bg] of [['side-text', 'side'], ['side-muted', 'side'], ['side-text', 'side-hover'], ['side-muted', 'side-hover'], ['signal-ink', 'signal'], ['signal', 'side'], ['accent', 'accent-soft'], ['bg', 'text']]) add(fg, c(fg), bg, c(bg));
    }
    for (let i = 0; i < 8; i++) add(`av-${i}-fg`, c(`av-${i}-fg`), `av-${i}-bg`, c(`av-${i}-bg`));
  }
  return { rows, failures: rows.filter((r) => r[3] < MIN) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (name) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'static', name), 'utf8');
  // Twice: the classic colours, then the new look, which lays route.css over them.
  const sets = [['classic', read('style.css')], ['route', `${read('style.css')}\n${read('route.css')}`]].map(([look, css]) => [look, checkContrast(css)]);
  const rows = sets.flatMap(([look, r]) => r.rows.map(([th, ...rest]) => [`${look} ${th}`, ...rest]));
  const failures = sets.flatMap(([look, r]) => r.failures.map(([th, ...rest]) => [`${look} ${th}`, ...rest]));
  const lowest = [...rows].sort((a, b) => a[3] - b[3]).slice(0, 5);
  console.log(`${rows.length} pairs checked, minimum ${MIN}. Lowest:`);
  for (const [th, fg, bg, r] of lowest) console.log(`  ${th.padEnd(13)} ${fg} on ${bg}: ${r.toFixed(2)}`);
  for (const [th, fg, bg, r] of failures) console.log(`FAIL ${th} ${fg} on ${bg}: ${r.toFixed(2)}`);
  console.log(failures.length ? `${failures.length} failing` : 'All pairs pass.');
  process.exit(failures.length ? 1 : 0);
}
