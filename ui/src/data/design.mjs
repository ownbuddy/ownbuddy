// What the Design pages know: the design status (from cv-design.mjs, never imported), the screen names, the labels, the choice words and
// the queue that draws changed pictures. The app imports nothing from the job search folder; it runs the allow-listed script `cvDesign`.
//
//   createDesignService({ dataDir, rootDir, shipped, run? }) -> { read(), draw(name, look), shippedPicture(name), cacheRoot }
//   read()  -> { ok: false, message } | { ok: true, usable, chosen, inUse, problem, settingsUnreadable, cards, unusable, look, paper,
//                browser, settingsHash, hasPhoto }
//   draw()  -> { ok: true, key, pages, paper, cached, picture, pdf } | { ok: false, code, message }   (picture and pdf are file paths)
//   lookFromQuery(query, hasPhoto) -> { look } | { error };  lookQuery(words) -> 'colour=blue&...';  pictureUrl, pdfUrl
import { join, resolve, sep } from 'node:path';
import { readScript } from '../run/read-cache.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';

// Names on screen. Files and cv.template values keep their own names. "jake" and "ats" tell a beginner nothing.
export const SCREEN_NAMES = Object.freeze({
  standard: 'Standard', modern: 'Modern', executive: 'Executive', leadership: 'Leadership', jake: 'Classic', compact: 'Compact', ats: 'Plain', 'zh-minimal': 'Chinese Minimal',
});
export const screenName = (name, displayName) => (typeof name === 'string' && Object.hasOwn(SCREEN_NAMES, name) ? SCREEN_NAMES[name] : displayName ?? name);

const SUITS = Object.freeze({
  standard: 'Navy headings and blue company names. A safe start for most jobs.',
  modern: 'Big name, strong purple, a shaded summary. For technology and design companies.',
  executive: 'Book style letters, dark blue, a centred name. For banks, law and large companies.',
  leadership: 'Dark blue capitals with clear lines. For people who lead teams.',
  jake: 'Black only, book style letters, no decoration. Often used by software engineers.',
  compact: 'Fits the most on one page. For a long career.',
  ats: 'Every detail on its own line. Easy to copy into forms, but it needs more pages.',
  'zh-minimal': 'Made for CVs written in Chinese.',
});
const WHY = Object.freeze({
  oneColumn: 'The headings sit beside the text, so a computer can read some lines in the wrong order.',
  atsCheck: 'It did not pass the CV check built into this app.',
  order: 'In our test a computer read some lines in the wrong order.',
});
export const LABEL_RULE = Object.freeze([
  'The page has one column.',
  'It passes the CV check built into this app.',
  'We made a PDF and read the text back. Every line came out in the right order.',
]);
const RANK = { Recommended: 0, Alternative: 1, 'Not tested': 2, 'Language design': 3, 'Your own': 4 };

// The words of each choice. The first word of each group is the design's own look (or "automatic").
export const CHOICES = Object.freeze({
  colour: Object.freeze(['normal', 'black', 'blue', 'teal', 'green', 'red']),
  size: Object.freeze(['normal', 'small', 'large']),
  spacing: Object.freeze(['normal', 'compact', 'roomy']),
  paper: Object.freeze(['auto', 'a4', 'letter']),
  photo: Object.freeze(['on', 'off']),
});
const LOOK_FIELD = { colour: 'colour', size: 'textSize', spacing: 'spacing', paper: 'pageFormat' };

/** Words from an address (URLSearchParams) to a look. Unknown keys or words are an error, never ignored. The photo is
 *  on only when the person has one and the word is "on": the picture shows a made-up person otherwise. */
export function lookFromQuery(query, hasPhoto = false) {
  const look = { colour: 'normal', textSize: 'normal', spacing: 'normal', pageFormat: null, showPhoto: false };
  let any = false;
  for (const [key, value] of query.entries()) {
    if (!Object.hasOwn(CHOICES, key) || !CHOICES[key].includes(value)) return { error: `Not a known choice: ${key}` };
    if (query.getAll(key).length > 1) return { error: `Choose one ${key}` };
    any = true;
    if (key === 'photo') look.showPhoto = hasPhoto && value === 'on';
    else look[LOOK_FIELD[key]] = key === 'paper' && value === 'auto' ? 'auto' : value;
  }
  return { look, any };
}
/** { colour, size, spacing, paper, photo } words (all optional) to an address query. Words outside CHOICES are dropped. */
export function lookQuery(words = {}) {
  const q = new URLSearchParams();
  for (const k of Object.keys(CHOICES)) if (typeof words[k] === 'string' && CHOICES[k].includes(words[k])) q.set(k, words[k]);
  return q.toString();
}
const fileUrl = (name, file, words) => `/career/design/${name}/${file}${words && lookQuery(words) ? `?${lookQuery(words)}` : ''}`;
/** The picture address. No words: the shipped picture (the design's own look, A4). Any word: drawn on request. */
export const pictureUrl = (name, words) => fileUrl(name, 'picture.png', words);
export const pdfUrl = (name, words) => fileUrl(name, 'example.pdf', words);

function cardOf(d, file) {
  const base = { name: d.name, screenName: screenName(d.name, d.displayName), layer: d.layer, own: d.own, usable: d.usable, problem: d.problem ?? null, noPlaceFor: d.noPlaceFor ?? [], suits: SUITS[d.name] ?? null };
  if (d.own) {
    const replaces = Object.hasOwn(SCREEN_NAMES, d.name) ? SCREEN_NAMES[d.name] : null;
    return { ...base, label: 'Your own', reason: `${base.noPlaceFor.length ? '' : 'It has every part a CV needs. '}We have not tested how a computer reads it.`, replaces, tested: false, pages: null, suits: replaces ? `You made this design. It replaces the built-in ${replaces}.` : 'You made this design.' };
  }
  const r = file?.designs?.[d.name];
  if (!r || !d.hash || r.hash !== d.hash) return { ...base, label: 'Not tested', reason: 'This design changed after our last test, so it has no label.', tested: false, pages: null };
  const pages = Number.isInteger(r.pages) ? r.pages : null;
  if (d.name === 'zh-minimal') return { ...base, label: 'Language design', reason: 'We do not compare it with the others.', tested: true, pages };
  if (r.oneColumn && r.atsCheck && r.order) return { ...base, label: 'Recommended', reason: 'One column. Passed all our checks.', tested: true, pages };
  const failed = !r.oneColumn ? 'oneColumn' : !r.atsCheck ? 'atsCheck' : 'order';
  return { ...base, label: 'Alternative', reason: WHY[failed], failed, tested: true, pages };
}

// The script has two steps of 25 seconds each, so the limit must be longer than both together (a stopped script leaves files behind).
const MAX_WAITING = 4;
export const BUSY = 'Many pictures are being made right now. Try again in a moment.';
const parse = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; } };

export function createDesignService({ dataDir, rootDir, shipped = { file: null, pictures: {} }, run, limitMs = 60000 }) {
  const jobSearchDir = jobSearchDirOf(rootDir);
  const cacheRoot = resolve(join(dataDir, 'ui-state', 'design-cache'));
  // run({ args, stdin, timeoutMs }) -> { stdout, timedOut }. Tests pass a fake; nothing else changes.
  const exec = run || (async ({ args, stdin, timeoutMs }) => {
    const r = await readScript({ jobSearchDir, dataDir, key: 'cvDesign', args, stdin, timeoutMs, killGraceMs: 1000 });
    return { stdout: r.stdout || '', timedOut: Boolean(r.timedOut) };
  });

  async function read() {
    const r = await exec({ args: ['status'], stdin: '', timeoutMs: 20000 });
    const a = parse(r.stdout);
    if (!a || a.ok !== true || !Array.isArray(a.designs)) return { ok: false, message: 'The design settings could not be read.' };
    const all = a.designs.map((d) => cardOf(d, shipped.file));
    const rank = (c) => RANK[c.label] ?? 5;
    const cards = all.filter((c) => c.usable).sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
    return {
      ok: true, usable: a.usable === true, chosen: a.chosen ?? null, problem: a.problem ?? null, settingsUnreadable: a.problem?.code === 'profile-unreadable',
      inUse: a.usable && a.design ? cards.find((c) => c.name === a.design.name) ?? null : null,
      cards, unusable: all.filter((c) => !c.usable), look: a.look, paper: a.paper, browser: Boolean(a.browser?.present), settingsHash: a.settingsHash ?? null, hasPhoto: a.hasPhoto === true,
    };
  }

  // One drawing at a time. The same request is shared while it runs (two equal requests draw once).
  const inflight = new Map();
  let tail = Promise.resolve();
  function draw(name, look) {
    const key = JSON.stringify([name, look]);
    if (inflight.has(key)) return inflight.get(key);
    if (inflight.size >= MAX_WAITING) return Promise.resolve({ ok: false, code: 'busy', message: BUSY });
    const p = tail.then(() => drawNow(name, look)).finally(() => inflight.delete(key));
    tail = p.catch(() => {});
    inflight.set(key, p);
    return p;
  }
  async function drawNow(name, look) {
    const r = await exec({ args: ['preview'], stdin: JSON.stringify({ design: name, look }), timeoutMs: limitMs });
    if (r.timedOut) return { ok: false, code: 'too-slow', message: 'The picture took too long.' };
    const a = parse(r.stdout);
    if (!a) return { ok: false, code: 'render-failed', message: 'The picture could not be made.' };
    if (a.ok !== true) return { ok: false, code: String(a.code || 'render-failed'), message: String(a.message || 'The picture could not be made.').slice(0, 300) };
    const inside = (p) => typeof p === 'string' && resolve(p).startsWith(cacheRoot + sep);
    if (!inside(a.picture) || !inside(a.pdf)) return { ok: false, code: 'render-failed', message: 'The picture could not be made.' };
    return { ok: true, key: String(a.key), pages: Number.isInteger(a.pages) ? a.pages : null, paper: a.paper ?? null, cached: a.cached === true, picture: resolve(a.picture), pdf: resolve(a.pdf) };
  }

  return { read, draw, cacheRoot, shippedPicture: (name) => (Object.hasOwn(shipped.pictures, name) ? shipped.pictures[name] : null) };
}
