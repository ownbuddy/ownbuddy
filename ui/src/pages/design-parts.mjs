// Pieces of the Design pages: names, notices, the cards, the save form. Plain words; every value goes through html``.
import { html, icon, details } from '../html.mjs';
import { notice } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { CHOICES, LABEL_RULE, pictureUrl, lookQuery, lookFromQuery } from '../data/design.mjs';
import { sayHere } from '../phone/words.mjs';

export const GALLERY = '/career/design';
export const COLOUR_NAMES = { normal: 'The design’s own', black: 'Black', blue: 'Blue', teal: 'Teal', green: 'Green', red: 'Dark red', own: 'Your own colour' };
export const SIZE_NAMES = { small: 'Small', normal: 'Normal', large: 'Large' };
export const SPACING_NAMES = { compact: 'Compact', normal: 'Normal', roomy: 'Roomy' };
export const PAPER_NAMES = { auto: 'Automatic', a4: 'A4', letter: 'Letter' };
export const PAPER_UNSET = 'Not chosen yet. The country of the job decides. If it is not known, Letter is used.';
// The fixed order of the gallery: the built-in designs as listed, then your own.
const ORDER = ['standard', 'modern', 'executive', 'leadership', 'jake', 'ats', 'compact', 'zh-minimal'];
export const inOrder = (cards) => [...cards].sort((a, b) => (a.own - b.own) || (ORDER.indexOf(a.name) + 1 || 99) - (ORDER.indexOf(b.name) + 1 || 99) || a.name.localeCompare(b.name));
const TAGS = { Recommended: 'tag-success', Alternative: 'tag-neutral', 'Language design': 'tag-info', 'Your own': 'tag-info', 'Not tested': 'tag-warning' };
const TOKEN_WORDS = { NAME: 'your name', EXPERIENCE: 'your work experience', EDUCATION: 'your education' };

/** The saved look as words: { colour, size, spacing, paper (null = not chosen), photo ('on'|'off'|null) }. */
export function savedWords(state) {
  const l = state.look ?? {};
  return { colour: l.colour ?? 'normal', size: l.textSize ?? 'normal', spacing: l.spacing ?? 'normal', paper: l.pageFormat ?? null, photo: state.hasPhoto ? (l.showPhoto === false ? 'off' : 'on') : null };
}
/** Words of the picture. A colour typed by hand cannot be drawn by a word, so the picture shows the design's own. */
export const drawWords = (w) => ({ ...w, colour: w.colour === 'own' ? 'normal' : w.colour });
export const sameLook = (a, b) => ['colour', 'size', 'spacing', 'photo'].every((k) => (a[k] ?? null) === (b[k] ?? null)) && (a.paper ?? 'auto') === (b.paper ?? 'auto');
/** What the person asked for in the address, filled up from the saved look. { words } or { error }. */
export function wordsFromQuery(query, state) {
  const saved = savedWords(state);
  const allowed = { ...CHOICES, colour: [...CHOICES.colour, ...(saved.colour === 'own' ? ['own'] : [])] };
  const words = { ...saved };
  for (const [k, v] of query.entries()) {
    if (!Object.hasOwn(allowed, k) || !allowed[k].includes(v) || query.getAll(k).length > 1) return { error: true, words: saved };
    if (k === 'photo' && !state.hasPhoto) continue;
    words[k] = v;
  }
  return { words };
}
/** The look a drawing is asked for, made by the same function the route uses, so both share one drawing. */
export const lookOf = (words, hasPhoto) => lookFromQuery(new URLSearchParams(lookQuery(drawWords(words))), hasPhoto).look;

export const tag = (label) => html`<span class="tag ${TAGS[label] ?? 'tag-neutral'}">${label}</span>`;
export const inUseTag = () => html`<span class="tag tag-success">${icon('check')} In use now</span>`;
const lower = (s) => String(s).toLowerCase();

export function factsOf(state) {
  const w = savedWords(state);
  const paper = w.paper === null ? 'By the country of the job' : PAPER_NAMES[w.paper];
  const rows = [['Paper', paper], ['Colour', COLOUR_NAMES[w.colour]], ['Text size', SIZE_NAMES[w.size]], ['Spacing', SPACING_NAMES[w.spacing]], ...(w.photo ? [['Photo', w.photo === 'on' ? 'Shown' : 'Not shown']] : [])];
  return html`<dl class="d-facts">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${w.paper === null ? html`<p class="note">${PAPER_UNSET}</p>` : ''}`;
}
export const altOf = (name, w) => `Example page in the ${name} design with ${w.colour === 'normal' ? 'the design’s own' : lower(COLOUR_NAMES[w.colour])} colour, ${lower(SIZE_NAMES[w.size])} text and ${lower(SPACING_NAMES[w.spacing])} spacing`;

// One picture: the shipped one for the design's own look when it is enough, else a drawing (own designs always).
export function pictureOf(state, card, words, { alt = '', loading = '' } = {}) {
  const plain = !words || (words.colour === 'normal' && words.size === 'normal' && words.spacing === 'normal' && words.paper !== 'letter' && !(state.hasPhoto && words.photo === 'on'));
  if (!state.browser && (card.own || !plain)) return html`<span class="d-none">No picture without the browser program</span>`;
  const src = !words || (plain && !card.own) ? pictureUrl(card.name) : pictureUrl(card.name, drawWords(words));
  return loading ? html`<img class="d-paper" src="${src}" alt="${alt}" loading="lazy">` : html`<img class="d-paper" src="${src}" alt="${alt}">`;
}

// ---- notices (section 6) ----
const code = (t) => html`<code>${t}</code>`;
function ownReason(p) {
  const fix = html`Then reload this page.`;
  switch (p.code) {
    case 'missing-part': {
      const miss = (p.missing ?? []).filter((m) => TOKEN_WORDS[m]);
      return html`The file has no place for ${miss.map((m, i) => html`${i ? ' and ' : ''}${TOKEN_WORDS[m]}`)}. Add ${miss.map((m, i) => html`${i ? ' and ' : ''}${code(`{{${m}}}`)}`)} to the file. ${fix}`;
    }
    case 'missing-section-file': return html`The file points to a part file that is missing: ${(p.detail ?? []).join(', ')}. Add it. ${fix}`;
    case 'loads-from-internet': return html`The file loads something from the internet. Remove that. ${fix}`;
    case 'has-script': return html`The file contains a script. Remove it. ${fix}`;
    case 'has-embed': return html`The file contains a frame, an object or an embedded part. Remove it. ${fix}`;
    case 'too-big': return html`The file is too big. The limit is 1 MB. Make it smaller. ${fix}`;
    case 'two-files-one-name': return html`Two design files have the same name. Rename one of them. ${fix}`;
    default: return html`The file cannot be read. ${fix}`;
  }
}
export const note = (kind, title, body) => notice(html`<div><p><strong>${title}</strong> ${body}</p></div>`, kind);

export function notices(state, csrf) {
  const out = [];
  const p = state.problem;
  if (state.settingsUnreadable) {
    out.push(note('danger', 'Your settings file cannot be read.', html`${p.line ? `Line ${p.line} of profile.yml has a mistake.` : 'The file profile.yml has a mistake.'} Fix it, then reload this page. Until then you can look at the designs, but not choose one.`));
  } else if (p) {
    const why = p.code === 'unknown-name' ? html`Your settings name a design called “${p.name ?? state.chosen}”, but there is no design with that name. No new CV can be made until you choose one. Choose a design below.`
      : p.code === 'not-text' ? html`Your settings must name the design as one word, for example modern. No new CV can be made until you choose one. Choose a design below.`
        : html`${ownReason(p)} No new CV can be made until then. Or choose another design below.`;
    out.push(note('danger', 'Your chosen design cannot be used.', why));
  }
  if (!state.browser) {
    out.push(notice(html`<div><p><strong>New pictures cannot be made right now.</strong> The app needs a small browser program to draw CVs, and it is missing on ${sayHere('this computer')}. You can look at the designs and choose one. You cannot adjust the look or make a CV until it is there.</p><form method="post" action="/career/do/setup-start" class="row-form">${csrfInput(csrf)}<input type="hidden" name="what" value="browser"><button type="submit" class="btn btn-primary">Install the browser program</button></form></div>`));
  }
  const l = state.look ?? {};
  if (l.ignored?.length) out.push(note('', 'Your settings file has a choice this page does not know.', html`${l.ignored.map((i) => `${i.key} “${String(i.value)}”`).join(', ')}. It is ignored.`));
  return out;
}
export function ownProblems(state) {
  return state.unusable.filter((c) => c.own).map((c) => note('', html`Your own design “${c.name}” cannot be used yet.`, ownReason(c.problem ?? {})));
}
export const alsoNote = (state) => (state.look?.also?.length ? html`<p class="note">Your settings file also sets: ${state.look.also.map((k) => k.replace(/^style\./, '')).join(', ')}. This page leaves it as it is.</p>` : '');

// ---- cards ----
export function galleryCard(state, c) {
  const now = state.inUse?.name === c.name;
  return html`<li class="d-card${now ? ' is-now' : ''}"><span class="d-pic">${pictureOf(state, c, c.own ? { colour: 'normal', size: 'normal', spacing: 'normal', paper: null, photo: null } : null, { alt: `Example page in the ${c.screenName} design`, loading: 'lazy' })}</span><div class="d-text"><h3>${c.screenName}</h3><p class="d-tags">${now ? inUseTag() : ''}${tag(c.label)}</p>${c.suits ? html`<p>${c.suits}</p>` : ''}<p class="note">${c.reason}</p>${c.noPlaceFor.length ? html`<p class="note">This design has no place for: ${c.noPlaceFor.join(', ')}.</p>` : ''}<a class="btn btn-secondary btn-sm" href="${GALLERY}/${c.name}">Open<span class="sr-only"> ${c.screenName}</span></a></div></li>`;
}
export function labelRule() {
  return html`<section class="section"><h2>How we choose the labels</h2>
<p>Many companies use a computer program to read CVs first. A design is <strong>Recommended</strong> when all three are true:</p>
<ol class="d-rule">${LABEL_RULE.map((r) => html`<li>${r}</li>`)}</ol>
<p>All other designs are <strong>Alternative</strong>. You can still use them. These are our own tests with an example CV. No one can promise how a company’s program reads a CV.</p></section>`;
}
export function ownSection(state) {
  const mine = state.cards.filter((c) => c.own);
  return html`<section class="section"><h2>Your own design</h2>
${mine.length ? html`<p>You made ${mine.map((c) => c.name).join(', ')}. ${mine.length > 1 ? 'They are' : 'It is'} listed above with the label Your own.</p>` : state.unusable.some((c) => c.own) ? '' : html`<p>You have no design file of your own. This is only for people who can write web pages (HTML).</p>`}
${ownProblems(state)}
${details('How to add your own design file', html`<p>Copy a design file, change it, and ${sayHere('save it in your data folder,')} inside the career folder, in data and then templates. Call it <code>cv-template.my-design</code> and keep the same ending as the file you copied. Then reload this page.</p>`)}</section>`;
}

// ---- forms ----
// The reset button: a POST to the action of task 13. Fields: design, reset, expectHash, token, back.
export function resetForm(state, csrf, name, label) {
  return html`<form method="post" action="/career/do/design-set">${csrfInput(csrf)}<input type="hidden" name="design" value="${name}"><input type="hidden" name="reset" value="1"><input type="hidden" name="expectHash" value="${state.settingsHash ?? ''}"><input type="hidden" name="back" value="${GALLERY}"><button type="submit" class="btn btn-quiet">${label}</button></form>`;
}
// The save form. Fields: design, colour, textSize, spacing, pageFormat (notchosen when not chosen), showPhoto (on or off, only with a photo), expectHash, token, back.
export function saveForm(state, csrf, name, w, label) {
  return html`<form method="post" action="/career/do/design-set">${csrfInput(csrf)}<input type="hidden" name="design" value="${name}"><input type="hidden" name="colour" value="${w.colour}"><input type="hidden" name="textSize" value="${w.size}"><input type="hidden" name="spacing" value="${w.spacing}"><input type="hidden" name="pageFormat" value="${w.paper ?? 'notchosen'}">${w.photo ? html`<input type="hidden" name="showPhoto" value="${w.photo}">` : ''}<input type="hidden" name="expectHash" value="${state.settingsHash ?? ''}"><input type="hidden" name="back" value="${GALLERY}"><button type="submit" class="btn btn-primary">${label}</button></form>`;
}
