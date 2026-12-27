// One design (/career/design/<name>): the large picture, "Use this design", and the adjustments.
// "Show the change" is a plain GET form (no token, never saves). The picture is drawn here, while the page is built, so the
// caption can say how many pages it needs and a failed picture can hide the save button.
import { html, raw } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, buttonLink } from '../components.mjs';
import { pictureUrl, pdfUrl, lookQuery } from '../data/design.mjs';
import {
  GALLERY, COLOUR_NAMES, SIZE_NAMES, SPACING_NAMES, PAPER_NAMES, PAPER_UNSET, savedWords, drawWords, sameLook, wordsFromQuery, lookOf,
  notices, alsoNote, tag, pictureOf, altOf, saveForm,
} from './design-parts.mjs';

const radios = (name, names, value, { dots = false } = {}) => html`<div class="d-opts">${Object.entries(names).map(([k, label]) => html`<label><input type="radio" name="${name}" value="${k}"${k === value ? raw(' checked') : ''}>${dots ? html`<span class="d-dot d-c-${k === 'normal' ? 'own' : k}" aria-hidden="true"></span>` : ''}${label}</label>`)}</div>`;

function adjustCard(state, name, w) {
  const colours = state.look?.colour === 'own' ? COLOUR_NAMES : Object.fromEntries(Object.entries(COLOUR_NAMES).filter(([k]) => k !== 'own'));
  const photo = state.hasPhoto ? html`<fieldset aria-describedby="photo-n"><legend>Photo</legend>${radios('photo', { on: 'Show my photo', off: 'Do not show my photo' }, w.photo)}<p class="note" id="photo-n">The picture shows a grey shape, not your photo. A photo is your choice in Germany. In the United States, leave it out.</p></fieldset>` : '';
  return html`<section class="card"><h2>Adjust the look</h2>
<form method="get" action="${GALLERY}/${name}#picture" class="d-form">
<fieldset><legend>Colour</legend>${radios('colour', colours, w.colour, { dots: true })}</fieldset>
<fieldset><legend>Text size</legend>${radios('size', SIZE_NAMES, w.size)}</fieldset>
<fieldset><legend>Spacing</legend>${radios('spacing', SPACING_NAMES, w.spacing)}</fieldset>
<fieldset aria-describedby="paper-n"><legend>Paper size</legend>${radios('paper', PAPER_NAMES, w.paper ?? 'auto')}<p class="note" id="paper-n">${w.paper === null ? `${PAPER_UNSET} ` : ''}A4 is used in Europe, Letter in the United States. Automatic follows the country of the job. If the country is not known, it uses Letter.</p></fieldset>
${photo}
<button type="submit" class="btn btn-secondary">Show the change</button>
<p class="note">This only changes the picture. Cover letters use the same colour, text size and paper size, so both match.</p></form>${alsoNote(state)}</section>`;
}

function summary(card, w) {
  const paper = w.paper === null ? 'paper size not chosen' : PAPER_NAMES[w.paper];
  const colour = w.colour === 'normal' ? 'the design’s own colour' : `${COLOUR_NAMES[w.colour].toLowerCase()} colour`;
  return `${card.screenName}, ${paper}, ${colour}, ${SIZE_NAMES[w.size].toLowerCase()} text, ${SPACING_NAMES[w.spacing].toLowerCase()} spacing`;
}

function useCard(ctx, state, card, w, saved, canSave) {
  const inUse = state.inUse?.name === card.name;
  const same = sameLook(w, saved);
  const sameAll = inUse && same;
  let action;
  if (state.settingsUnreadable) action = html`<p class="note">You cannot choose a design until your settings file is fixed.</p>`;
  else if (!state.settingsHash && !sameAll) action = html`<p class="note">Your choice is kept with your profile, and you have none yet. Save your profile first, then come back here.</p>${buttonLink('/career/settings#profile', 'Set up your profile', { kind: 'primary' })}`;
  else if (sameAll) action = html`<p><strong>This is the design you use now.</strong></p>`;
  else if (!canSave) action = html`<p class="note">There is no picture to save, so saving is switched off.</p>`;
  else action = html`${saveForm(state, ctx.csrf, card.name, w, inUse ? 'Save this look' : 'Use this design')}<p class="note">You confirm on the next page.</p>`;
  return html`<section class="card d-use"><p class="d-tags">${tag(card.label)}</p><h2>${inUse && !sameAll ? 'Save this look' : 'Use this design'}</h2>
<p class="note">${card.reason}</p>
${card.noPlaceFor.length ? html`<p class="note">This design has no place for: ${card.noPlaceFor.join(', ')}.</p>` : ''}
${sameAll || !state.settingsHash ? '' : html`<p>You will save what the picture shows: ${summary(card, w)}.</p>`}${action}</section>`;
}

export async function render(ctx) {
  const state = await ctx.designs.read();
  const name = ctx.params.name;
  const card = state.ok ? state.cards.find((c) => c.name === name) : null;
  if (!card) {
    return { status: state.ok ? 404 : 200, ...careerPage(GALLERY, { title: 'Design', header: pageHeader({ title: 'Design not found', back: [GALLERY, 'All designs'] }), body: html`<p class="empty">${state.ok ? 'There is no design with this name.' : state.message} <a href="${GALLERY}">All designs</a></p>` }) };
  }
  const saved = savedWords(state);
  const asked = state.browser ? wordsFromQuery(ctx.query, state) : { words: saved };
  const w = asked.words;
  let drawn = null;
  // A page of another site must not start the browser: it gets no drawing here (a direct visit, a bookmark and our own links do).
  if (state.browser && ctx.sameSite !== false) drawn = await ctx.designs.draw(name, lookOf(w, state.hasPhoto));
  const shown = drawWords(w);
  const header = pageHeader({ title: card.screenName, sub: card.suits, back: [GALLERY, 'All designs'] });
  const caption = !state.browser ? 'A made-up person, not you. This is the design’s own look.'
    : drawn?.ok ? `A made-up person, not you.${drawn.pages ? ` This example needs ${drawn.pages === 1 ? '1 page' : `${drawn.pages} pages. The picture shows the first`}.` : ''}` : '';
  const picture = !state.browser ? pictureOf(state, card, null, { alt: altOf(card.screenName, shown) })
    : drawn?.ok ? html`<img class="d-paper" src="${pictureUrl(name, shown)}" alt="${altOf(card.screenName, shown)}">`
      : html`<p class="d-none d-fail">${drawn?.code === 'busy' ? `${drawn.message} Then press Show the change.` : 'This picture could not be made. Press Show the change to try again.'}</p>`;
  const body = html`${notices(state, ctx.csrf)}${asked.error ? html`<div class="notice" role="note"><div><p><strong>That choice is not known.</strong> The page shows your saved look instead.</p></div></div>` : ''}
<div class="d-one"><figure class="d-big" id="picture">${picture}
<figcaption>${caption}${drawn?.ok ? html` <a href="${pdfUrl(name, shown)}" target="_blank" rel="noopener noreferrer">Open this example as a PDF<span class="sr-only"> (new ${ctx.macApp?.inApp ? 'window' : 'tab'})</span></a>` : ''}</figcaption></figure>
<div class="d-side">${useCard(ctx, state, card, w, saved, !state.browser || drawn?.ok)}
${state.browser ? adjustCard(state, name, w) : ''}
${state.browser ? html`<p class="d-sub"><a href="${GALLERY}/${name}?${lookQuery({ ...w, colour: 'normal', size: 'normal', spacing: 'normal' })}#picture">Show the design’s own look again</a></p>` : ''}</div></div>`;
  return careerPage(GALLERY, { title: card.screenName, header, body });
}
