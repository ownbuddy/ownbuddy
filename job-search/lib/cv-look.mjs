/**
 * lib/cv-look.mjs — the look choices of the Design page, kept in
 * config/profile.yml. Pure functions, no file access, no browser.
 *
 *   style.accent_color, secondary_color, tag_color, tag_bg, tag_border  (colour preset)
 *   style.text_size: small | large        (normal = key removed)
 *   style.spacing:   compact | roomy      (normal = key removed)
 *   page_format:     a4 | letter | auto   (not chosen = key removed)
 *   cv.show_photo:   false                (photo on = key removed)
 *
 * "Normal" never writes a default: it removes the key, so a profile with no
 * keys gives no theme block at all.
 */

export const COLOR_KEYS = ['accent_color', 'secondary_color', 'tag_color', 'tag_bg', 'tag_border'];

// Every text colour has contrast 4.5 or more on white and on the tint (tag_bg).
// tests/cv-look.test.mjs checks this.
export const COLOR_PRESETS = {
  black:  { label: 'Black',  accent_color: '#111827', secondary_color: '#1f2937', tag_color: '#1f2937', tag_bg: '#f3f4f6', tag_border: '#d1d5db' },
  blue:   { label: 'Blue',   accent_color: '#1d4ed8', secondary_color: '#1e293b', tag_color: '#1e40af', tag_bg: '#eff6ff', tag_border: '#bfdbfe' },
  teal:   { label: 'Teal',   accent_color: '#0f766e', secondary_color: '#134e4a', tag_color: '#115e59', tag_bg: '#f0fdfa', tag_border: '#99f6e4' },
  green:  { label: 'Green',  accent_color: '#15803d', secondary_color: '#14532d', tag_color: '#166534', tag_bg: '#f0fdf4', tag_border: '#bbf7d0' },
  red:    { label: 'Dark red',    accent_color: '#9f1239', secondary_color: '#4c0519', tag_color: '#881337', tag_bg: '#fff1f2', tag_border: '#fecdd3' },
};

// Text size is a zoom factor on the whole page (measured in real PDFs).
export const TEXT_SIZES = { small: 0.92, large: 1.12 };
// Spacing sets line height and gap scales read by the designs.
export const SPACINGS = {
  compact: { line: 0.92, gap: 0.75 },
  roomy:   { line: 1.08, gap: 1.3 },
};
export const PAGE_FORMATS = ['a4', 'letter', 'auto'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const hex = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/**
 * Read the look from a parsed profile.
 * @returns {{colour: string, textSize: string, spacing: string, pageFormat: string|null,
 *   showPhoto: boolean, ignored: {key: string, value: unknown}[], also: string[]}}
 *   colour: a preset name, 'own' (hand typed), or 'normal'.
 */
export function lookFrom(profile) {
  const style = isObj(profile?.style) ? profile.style : {};
  const cv = isObj(profile?.cv) ? profile.cv : {};
  const ignored = [];
  const look = { colour: 'normal', textSize: 'normal', spacing: 'normal', pageFormat: null, showPhoto: true, ignored, also: [] };

  const given = COLOR_KEYS.filter((k) => typeof style[k] === 'string' && style[k].trim());
  if (given.length) {
    look.colour = 'own';
    for (const [name, p] of Object.entries(COLOR_PRESETS)) {
      if (COLOR_KEYS.every((k) => hex(style[k]) === p[k])) look.colour = name;
    }
  }
  if (style.text_size != null) {
    if (Object.hasOwn(TEXT_SIZES, style.text_size)) look.textSize = style.text_size;
    else ignored.push({ key: 'style.text_size', value: style.text_size });
  }
  if (style.spacing != null) {
    if (Object.hasOwn(SPACINGS, style.spacing)) look.spacing = style.spacing;
    else ignored.push({ key: 'style.spacing', value: style.spacing });
  }
  if (profile && profile.page_format != null) {
    const f = typeof profile.page_format === 'string' ? profile.page_format.trim().toLowerCase() : '';
    if (PAGE_FORMATS.includes(f)) look.pageFormat = f;
    else ignored.push({ key: 'page_format', value: profile.page_format });
  }
  if (cv.show_photo === false) look.showPhoto = false;
  else if (cv.show_photo != null && cv.show_photo !== true) ignored.push({ key: 'cv.show_photo', value: cv.show_photo });

  // Hand typed keys the page does not offer but still honours.
  for (const k of ['font_family', 'font_size', 'margin', 'job_break_inside', 'project_break_inside']) {
    if (typeof style[k] === 'string' && style[k].trim()) look.also.push(`style.${k}`);
  }
  return look;
}

/**
 * Turn a choice into profile keys. Input fields are all optional:
 * { colour, textSize, spacing, pageFormat, showPhoto }. A field that is left out
 * is not touched. Anything outside the known words goes to `ignored`.
 * 'normal' (and 'own' for colour) mean: remove the keys / keep hand typed ones.
 * @returns {{style: Record<string,string>, page_format?: string, cv: Record<string,boolean>,
 *   remove: string[], ignored: {key: string, value: unknown}[]}}
 */
export function keysFor(look = {}) {
  const out = { style: {}, cv: {}, remove: [], ignored: [] };
  const bad = (key, value) => out.ignored.push({ key, value });

  if (look.colour !== undefined) {
    if (look.colour === 'own') { /* keep what is typed */ }
    else if (look.colour === 'normal') out.remove.push(...COLOR_KEYS.map((k) => `style.${k}`));
    else if (Object.hasOwn(COLOR_PRESETS, look.colour)) for (const k of COLOR_KEYS) out.style[k] = COLOR_PRESETS[look.colour][k];
    else bad('colour', look.colour);
  }
  if (look.textSize !== undefined) {
    if (look.textSize === 'normal') out.remove.push('style.text_size');
    else if (Object.hasOwn(TEXT_SIZES, look.textSize)) out.style.text_size = look.textSize;
    else bad('textSize', look.textSize);
  }
  if (look.spacing !== undefined) {
    if (look.spacing === 'normal') out.remove.push('style.spacing');
    else if (Object.hasOwn(SPACINGS, look.spacing)) out.style.spacing = look.spacing;
    else bad('spacing', look.spacing);
  }
  if (look.pageFormat !== undefined) {
    if (look.pageFormat === null || look.pageFormat === 'notchosen') out.remove.push('page_format');
    else if (PAGE_FORMATS.includes(look.pageFormat)) out.page_format = look.pageFormat;
    else bad('pageFormat', look.pageFormat);
  }
  if (look.showPhoto !== undefined) {
    if (look.showPhoto === true) out.remove.push('cv.show_photo');
    else if (look.showPhoto === false) out.cv.show_photo = false;
    else bad('showPhoto', look.showPhoto);
  }
  return out;
}
