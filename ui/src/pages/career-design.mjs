// The Design gallery (/career/design): the design in use, every design as a card, how the labels are chosen, your own design.
// The pictures are shipped files, so this page is fast and works without the PDF browser. Only the top card shows the saved look.
import { html, icon, mapHtml } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, buttonLink } from '../components.mjs';
import {
  GALLERY, savedWords, sameLook, notices, alsoNote, factsOf, pictureOf, resetForm, galleryCard, inOrder, labelRule, ownSection,
} from './design-parts.mjs';

const SUB = 'Choose how your CVs look. The words never change. CVs you already made stay as they are.';

function topCard(state, csrf) {
  const c = state.inUse;
  if (!c) return '';
  const w = savedWords(state);
  const own = sameLook({ colour: 'normal', size: 'normal', spacing: 'normal', paper: w.paper, photo: w.photo }, w);
  return html`<section class="card d-now" aria-labelledby="now-h"><span class="d-pic">${pictureOf(state, c, w, { alt: '' })}</span>
<div><p class="eyebrow">${icon('check')} In use now</p><h2 id="now-h">${c.screenName}</h2>
<p>${state.chosen ? 'You chose this design.' : `You have not chosen a design yet, so your CVs use ${c.screenName}.`}</p>
${factsOf(state)}${alsoNote(state)}
<div class="action-bar">${buttonLink(`${GALLERY}/${c.name}`, 'See it large and adjust it', { kind: 'primary' })}${own || state.settingsUnreadable ? '' : resetForm(state, csrf, c.name, 'Go back to the design’s own look')}</div></div></section>`;
}

export async function render(ctx) {
  const state = await ctx.designs.read();
  const header = pageHeader({ title: 'Design of your CV', sub: SUB, back: ['/career/cv', 'CV'] });
  if (!state.ok) {
    return careerPage(GALLERY, { title: 'Design', header, body: html`<div class="notice notice-danger" role="note"><div><p><strong>${state.message}</strong> Reload this page.</p></div></div>` });
  }
  const body = html`${notices(state, ctx.csrf)}
${topCard(state, ctx.csrf)}
<section class="section"><h2>All designs</h2>
<p class="note">The pictures show a made-up person, not you. Open a design to see it large. Nothing changes until you confirm.</p>
<ul class="d-grid">${inOrder(state.cards).map((c) => galleryCard(state, c))}</ul></section>
${labelRule()}
${ownSection(state)}`;
  // New look: the eight shipped pictures load with the page. Loaded late, a card stood empty until it was scrolled to.
  return careerPage(GALLERY, { title: 'Design of your CV', header, body: ctx.look === 'route' ? mapHtml(body, (s) => s.replaceAll(' loading="lazy"', '')) : body });
}
