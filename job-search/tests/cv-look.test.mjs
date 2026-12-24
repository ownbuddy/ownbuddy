// tests/cv-look.test.mjs — look settings of the Design page (lib/cv-look.mjs + theme-style.mjs)
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\ncv-look.mjs (design look settings)');
const imp = (f) => import(pathToFileURL(join(ROOT, f)).href);
const check = (ok, msg) => (ok ? pass(msg) : fail(msg));

try {
  const look = await imp('lib/cv-look.mjs');
  const theme = await imp('theme-style.mjs');
  const { COLOR_PRESETS, COLOR_KEYS, lookFrom, keysFor } = look;

  // No keys: no theme block, byte for byte.
  check(theme.buildThemeStyleBlock(theme.styleTokensFrom(undefined)) === '', 'no style keys give no theme block');
  check(theme.injectThemeStyle('<html><head></head></html>', theme.styleTokensFrom({})) === '<html><head></head></html>', 'no keys leave the HTML unchanged');
  check(theme.buildThemeStyleBlock(theme.styleTokensFrom({ text_size: 'huge', spacing: 'tight' })) === '', 'unknown words give no theme block');

  // Each choice gives the expected CSS.
  const z = theme.buildThemeStyleBlock(theme.styleTokensFrom({ text_size: 'large' }));
  check(z === '<style id="job-search-dynamic-theme">body { zoom: 1.12; }</style>', 'text_size large gives only a body zoom rule');
  check(theme.buildThemeStyleBlock(theme.styleTokensFrom({ text_size: 'small' })).includes('zoom: 0.92;'), 'text_size small gives zoom 0.92');
  const sp = theme.buildThemeStyleBlock(theme.styleTokensFrom({ spacing: 'roomy' }));
  check(sp.includes('--line-scale: 1.08;') && sp.includes('--gap-scale: 1.3;') && !sp.includes('zoom'), 'spacing roomy sets both scales');
  const c = theme.buildThemeStyleBlock(theme.styleTokensFrom({ ...COLOR_PRESETS.teal, text_size: 'small' }));
  check(c.includes('--accent-color: #0f766e;') && c.includes('--tag-bg: #f0fdfa;') && c.includes('} body { zoom: 0.92; }'), 'colour preset and zoom share one block');
  check(!c.includes('--text-zoom'), 'the zoom token is not written as a variable');

  // Contrast 4.5 or more on white and on the tint.
  const lum = (h) => {
    const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  check(Object.keys(COLOR_PRESETS).length === 5, 'five colour presets');
  const low = [];
  for (const [n, p] of Object.entries(COLOR_PRESETS)) {
    for (const k of ['accent_color', 'secondary_color', 'tag_color']) {
      if (ratio(p[k], '#ffffff') < 4.5) low.push(`${n}.${k} on white`);
      if (ratio(p[k], p.tag_bg) < 4.5) low.push(`${n}.${k} on tint`);
    }
  }
  check(low.length === 0, `every preset colour has contrast 4.5 or more${low.length ? ': ' + low.join(', ') : ''}`);

  // lookFrom: presets, own colours, unknown words.
  check(lookFrom({ style: { ...COLOR_PRESETS.red } }).colour === 'red', 'a full preset is recognised by name');
  const own = lookFrom({ style: { accent_color: '#123456' } });
  check(own.colour === 'own', 'a hand typed colour is reported as own');
  check(keysFor({ colour: own.colour }).remove.length === 0 && Object.keys(keysFor({ colour: 'own' }).style).length === 0, 'own colours are kept (nothing written or removed)');
  const odd = lookFrom({ style: { text_size: 'huge', spacing: 'tight' }, page_format: 'a5' });
  check(odd.ignored.length === 3 && odd.textSize === 'normal' && odd.spacing === 'normal' && odd.pageFormat === null, 'unknown words are ignored and reported');
  check(lookFrom({ style: { font_size: '10pt' } }).also.includes('style.font_size'), 'a hand typed font size is listed as also set');
  check(lookFrom({ cv: { show_photo: false } }).showPhoto === false && lookFrom({}).showPhoto === true, 'photo choice read');

  // keysFor: normal removes, choices write.
  const k = keysFor({ colour: 'blue', textSize: 'large', spacing: 'compact', pageFormat: 'a4', showPhoto: false });
  check(COLOR_KEYS.every((key) => k.style[key] === COLOR_PRESETS.blue[key]) && k.style.text_size === 'large' && k.style.spacing === 'compact'
    && k.page_format === 'a4' && k.cv.show_photo === false && k.remove.length === 0, 'keysFor writes each choice');
  const n = keysFor({ colour: 'normal', textSize: 'normal', spacing: 'normal', pageFormat: null, showPhoto: true });
  check(Object.keys(n.style).length === 0 && n.remove.length === 9 && n.remove.includes('page_format') && n.remove.includes('cv.show_photo'), 'normal removes keys and writes no default');
  check(keysFor({ colour: 'pink', textSize: 'x' }).ignored.length === 2, 'keysFor reports unknown words');
  check(Object.keys(keysFor({}).style).length === 0 && keysFor({}).remove.length === 0, 'a field left out is not touched');
} catch (e) {
  fail(`cv-look test crashed: ${e.message}`);
}

{
  const { keysFor, lookFrom } = await imp('lib/cv-look.mjs');
  for (const word of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const k = keysFor({ colour: word, textSize: word, spacing: word });
    const l = lookFrom({ style: { text_size: word, spacing: word } });
    const ok = k.ignored.map((i) => i.key).join() === 'colour,textSize,spacing'
      && Object.keys(k.style).length === 0 && l.textSize === 'normal' && l.spacing === 'normal';
    ok ? pass(`"${word}" is an unknown choice, not a preset`) : fail(`"${word}" was taken as a known choice`);
  }
}
