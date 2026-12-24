// lib/cv-design.mjs: one rule for "which CV design, and is it usable".
// Used by the design page, the app run and build-cv-html.mjs. It never falls
// back to another design: a problem is returned with a code and the caller says it.
//
//   listDesigns(opts)   -> { designs: [{ name, displayName, layer, pack, path, problem, noPlaceFor }], problems }
//   resolveDesign(opts) -> { name, displayName, layer, path } | { problem: { code, ... } }
//   designOfHtml(html, opts) -> { recorded: true, name, layer, own, path } | { recorded: false, reason }
//
// opts: { dir, userDir, profilePath, name }. `name` (resolveDesign only) is
// the design asked for by hand; without it the profile's cv.template is used.
// A problem is { code, name?, path?, line?, missing?, detail }. Codes:
// profile-unreadable, unknown-name, not-text, file-unreadable, missing-part, missing-section-file,
// loads-from-internet, has-script, has-embed, too-big, bad-name, two-files-one-name.

import { readFileSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';
import {
  discoverDesignFiles, validateTemplate, checkDeclaredSections, PARTIAL_SECTIONS, renderLint, tagAttributes, scanHtml, kebab,
} from '../cv-templates.mjs';
import { getProfilePath } from '../path-resolver.mjs';
import { loadYaml } from './yaml-document.mjs';
import { PAGE_WIDTHS } from './page-format.mjs';

export const MAX_DESIGN_BYTES = 1024 * 1024;

// The {{TOKEN}} that renders each optional section (the same table build-cv-html.mjs
// warns with). Name, experience and education are required places, so they are not here.
export const SECTION_SLOTS = {
  summary: 'SUMMARY_TEXT', competencies: 'COMPETENCIES', projects: 'PROJECTS',
  certifications: 'CERTIFICATIONS', awards: 'AWARDS', skills: 'SKILLS',
};
export const SECTION_LABELS = {
  summary: 'Summary', competencies: 'Core competencies', projects: 'Projects',
  certifications: 'Certifications', awards: 'Awards', skills: 'Skills',
};

/** Section keys a design has no place for, from its text: ['skills', ...]. */
export function noPlaceFor(templateText) {
  const text = String(templateText);
  return Object.entries(SECTION_SLOTS).filter(([, token]) => !text.includes(`{{${token}}}`)).map(([key]) => key);
}

/** "This design has no place for: Skills, Awards" or '' when nothing is missing. */
export function noPlaceSentence(keys) {
  return keys.length ? `This design has no place for: ${keys.map((k) => SECTION_LABELS[k] || k).join(', ')}` : '';
}

const RENDER_CODE = {
  'script-element': 'has-script',
  'event-handler-attribute': 'has-script',
  'script-url': 'has-script',
  'meta-refresh': 'has-script',
  'embedded-content': 'has-embed',
  'remote-subresource': 'loads-from-internet',
  'srcdoc-depth-limit': 'has-embed',
};
const CODE_ORDER = ['has-script', 'has-embed', 'loads-from-internet'];

// The first problem of one HTML file (the design or one of its section files), or null. Never throws.
// `label` is '' for the design file and "sections/x.html" for a section file, so the reason names the file.
function checkHtmlFile(path, label, make) {
  const said = (text) => (label ? `${label}: ${text}` : text);
  let size;
  try {
    size = statSync(path).size;
  } catch (err) {
    return make('file-unreadable', { missing: ['file'], detail: [said(`The file cannot be read (${err?.code || 'error'}).`)] });
  }
  if (size > MAX_DESIGN_BYTES) return make('too-big', { detail: [said(`${size} bytes; the limit is ${MAX_DESIGN_BYTES}.`)] });
  let html;
  try {
    html = readFileSync(path, 'utf-8');
  } catch (err) {
    return make('file-unreadable', { missing: ['file'], detail: [said(`The file cannot be read (${err?.code || 'error'}).`)] });
  }
  const found = new Map();
  const add = (code, text) => found.set(code, [...(found.get(code) || []), said(text)]);
  const lint = renderLint(path);
  if (lint.error) return make('file-unreadable', { missing: ['file'], detail: [said(lint.error)] });
  for (const f of lint.findings) if (RENDER_CODE[f.id]) add(RENDER_CODE[f.id], f.detail);
  // Frames and file: links the render lint does not name.
  for (const tag of scanHtml(html).tags) {
    if (['frame', 'frameset'].includes(tag.name)) add('has-embed', tag.raw.slice(0, 120));
    if (tag.ns !== 'html') continue;
    for (const [k, val] of tagAttributes(tag.raw)) {
      if (['href', 'src', 'data', 'action', 'poster'].includes(k) && /^\s*file:/i.test(val)) add('has-embed', tag.raw.slice(0, 120));
    }
  }
  for (const code of CODE_ORDER) if (found.has(code)) return make(code, { detail: found.get(code) });
  return null;
}

// The first problem of one design, or null. Never throws.
function checkEntry(entry) {
  const { name, path } = entry;
  const make = (code, extra = {}) => ({ code, name, path, detail: [], ...extra });
  // Size and readability first: a file that cannot be read or is over the limit is never parsed.
  let unreadable = false;
  try { if (statSync(path).size <= MAX_DESIGN_BYTES) readFileSync(path, 'utf-8'); } catch { unreadable = true; }
  if (unreadable || statSync(path).size > MAX_DESIGN_BYTES) return checkHtmlFile(path, '', make);
  const v = validateTemplate(path, 'cv');
  if (!v.ok) return make('missing-part', { missing: v.missing, detail: v.missing.map((m) => `{{${m}}}`) });
  let declared = null;
  try {
    const s = checkDeclaredSections(path);
    if (s.missing.length) {
      return make('missing-section-file', { missing: s.missing, detail: s.missing.map((n) => `sections/${n}.html`) });
    }
    declared = s.declared;
  } catch (err) {
    return make('missing-section-file', { missing: [], detail: [err.message] });
  }
  const own = checkHtmlFile(path, '', make);
  if (own) return own;
  // The section files get the same checks and the same size limit as the design file.
  for (const n of PARTIAL_SECTIONS) {
    if (!declared || !declared.has(n)) continue;
    const bad = checkHtmlFile(join(dirname(path), 'sections', `${n}.html`), `sections/${n}.html`, make);
    if (bad) return bad;
  }
  return null;
}

export function listDesigns({ dir, userDir } = {}) {
  const { entries, collisions, badNames } = discoverDesignFiles('cv', { dir, userDir });
  const designs = entries.map((e) => {
    const problem = checkEntry(e);
    let missing = [];
    if (!problem) {
      try { missing = noPlaceFor(readFileSync(e.path, 'utf-8')); } catch { /* listed without it */ }
    }
    return { name: e.name, displayName: e.displayName, layer: e.layer, pack: e.pack, path: e.path, problem, noPlaceFor: missing };
  });
  const problems = [
    ...collisions.map((c) => ({ code: 'two-files-one-name', name: c.name, path: c.files[0], detail: c.files.map((f) => basename(f)) })),
    ...badNames.map((p) => ({ code: 'bad-name', name: null, path: p, detail: [basename(p)] })),
  ];
  return { designs, problems };
}

// What the profile asks for: { value } or { problem }. Nothing chosen is { value: null }.
function readChoice(profilePath) {
  let source;
  try {
    source = readFileSync(profilePath, 'utf-8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { value: null };
    return { problem: { code: 'profile-unreadable', path: profilePath, detail: [`The settings file cannot be read (${err?.code || 'error'}).`] } };
  }
  let doc;
  try {
    doc = loadYaml(source) || {};
  } catch (err) {
    const line = Number.isInteger(err?.mark?.line) ? err.mark.line + 1 : null;
    return { problem: { code: 'profile-unreadable', path: profilePath, line, detail: [String(err?.reason || err?.message || err).split('\n')[0]] } };
  }
  const node = doc?.cv?.template;
  if (node === undefined || node === null) return { value: null };
  if (typeof node !== 'string') {
    return { problem: { code: 'not-text', name: null, path: profilePath, detail: ['cv.template must be a design name written as text.'] } };
  }
  return { value: node.trim() || null };
}

export function resolveDesign({ dir, userDir, profilePath = getProfilePath(), name } = {}) {
  let asked = name && String(name).trim() ? String(name) : null;
  if (!asked) {
    const choice = readChoice(profilePath);
    if (choice.problem) return { problem: choice.problem };
    asked = choice.value;
  }
  const wanted = kebab(asked || 'standard');
  const { designs, problems } = listDesigns({ dir, userDir });
  const clash = problems.find((p) => p.code === 'two-files-one-name' && p.name === wanted);
  if (clash) return { problem: clash };
  const hit = designs.find((d) => d.name === wanted);
  if (!hit) {
    return { problem: { code: 'unknown-name', name: wanted, reason: 'not-found', detail: [`No design is named "${wanted}".`], available: designs.map((d) => d.name) } };
  }
  if (hit.problem) return { problem: hit.problem };
  return { name: hit.name, displayName: hit.displayName, layer: hit.layer, path: hit.path, noPlaceFor: hit.noPlaceFor };
}

// ---- Which design made this HTML? ----

// The CSS that sets a design apart: every <style> except the look block, comments
// and the page width taken out, spaces folded.
export function cssFingerprint(html) {
  const blocks = [];
  for (const m of String(html).matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)) {
    if (/\bid\s*=\s*["']?job-search-dynamic-theme\b/i.test(m[1])) continue;
    blocks.push(m[2]);
  }
  const widths = Object.values(PAGE_WIDTHS).map((w) => w.replace(/\./g, '\\.')).join('|');
  return blocks.join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(new RegExp(`max-width\\s*:\\s*(?:\\{\\{PAGE_WIDTH\\}\\}|${widths})`, 'g'), 'max-width:PAGE_WIDTH')
    .replace(/\s+/g, ' ')
    .trim();
}

export function designOfHtml(html, { dir, userDir } = {}) {
  const mine = cssFingerprint(html);
  if (!mine) return { recorded: false, reason: 'no-match' };
  const hits = [];
  for (const e of discoverDesignFiles('cv', { dir, userDir }).entries) {
    let text;
    try {
      text = readFileSync(e.path, 'utf-8');
    } catch {
      continue;
    }
    if (cssFingerprint(text) === mine) hits.push(e);
  }
  if (hits.length === 1) {
    const e = hits[0];
    return { recorded: true, name: e.name, layer: e.layer, own: e.layer === 'user', path: e.path };
  }
  return { recorded: false, reason: hits.length ? 'two-matches' : 'no-match' };
}
