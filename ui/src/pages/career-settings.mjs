// Settings (/career/settings): the Claude choice, the setup check, the profile, personalization, remembered facts,
// follow-up settings and usage. Every change is a small form that goes to the confirmation page first. No JavaScript.
// Also exports setupBanner for the Today page (see the end of the file).
import { FINISH } from '../phone/draw.mjs';
import { payRange } from '../data/pay-range.mjs';
import { appStart } from '../look/words.mjs';
import { app, html, raw, section, empty } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { sampleProfile, scoreNeeds } from '../data/score-ready.mjs';
import { brokenProfile, createSetupReads, summarizeDoctor } from '../data/setup.mjs';
import { CADENCE_KEYS } from '../data/setup-keys.mjs';
import { claudeSection } from './career-settings-claude.mjs';
import { usageSection } from './career-settings-usage.mjs';
import { rulesSection } from './career-settings-rules.mjs';
import { profileClaudeSection } from './career-settings-profile-claude.mjs';

const BACK = '/career/settings';
const unavailable = (r) => empty(appStart(r.message, 'The follow-up settings'));
const form = (ctx, action, inner, button) => html`<form method="post" action="/career/do/${action}" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${BACK}">${inner}<button type="submit" class="btn btn-secondary">${button}</button></form>`;
const field = (id, label, name, value = '', { type = 'text', max = 200, hint = '' } = {}) =>
  html`<label for="${id}">${label}</label><input type="${type}" id="${id}" name="${name}" value="${value}" maxlength="${max}" autocomplete="off">${hint ? html`<p class="note">${hint}</p>` : ''}`;
const area = (id, label, name, value = '', hint = '') =>
  html`<label for="${id}">${label}</label><textarea id="${id}" name="${name}" rows="3">${value}</textarea>${hint ? html`<p class="note">${hint}</p>` : ''}`;

function checkSection(r) {
  if (!r.ok) return unavailable(r);
  const s = summarizeDoctor(r.data);
  if (s.ok) return html`<p class="good-note">Everything needed is in place.</p>`;
  return html`<div class="card">
${s.missing.length ? html`<p>Still missing:</p><ul>${s.missing.map((m) => html`<li>${m.label}</li>`)}</ul>` : ''}
${s.unpersonalized.length ? html`<p>Still the starting template:</p><ul>${s.unpersonalized.map((u) => html`<li>${u.label}${u.impact ? html`. ${u.impact}` : ''}</li>`)}</ul>` : ''}
${s.warnings.length ? html`<ul>${s.warnings.map((w) => html`<li>${w}</li>`)}</ul>` : ''}
<p class="note">Your CV has its own page: <a href="/career/cv">CV</a>. To answer the skills jobs keep asking for, open <a href="/career/skills">Tell Claude about your skills</a>. The profile, personalization and facts are below.</p></div>`;
}

function profileSection(ctx, r) {
  if (!r.ok) return unavailable(r);
  const d = r.data;
  const pay = d.pay ?? {};
  const [min, max] = payRange(pay.range) ?? String(pay.range ?? '').split('-');
  return form(ctx, 'profile-set', html`
${field('p-name', 'Name', 'name', d.name ?? '')}
${field('p-email', 'Email', 'email', d.email ?? '', { type: 'email' })}
${field('p-location', 'Location', 'location', d.location ?? '')}
${area('p-roles', 'Target roles (one per line, up to 6)', 'roles', (d.roles ?? []).join('\n'))}
${field('p-min', 'Lowest pay (a whole number)', 'compMin', min ?? '', { max: 12 })}
${field('p-max', 'Highest pay (a whole number)', 'compMax', max ?? '', { max: 12 })}
${field('p-cur', 'Currency', 'currency', pay.currency ?? '', { max: 8 })}
${field('p-remote', 'Remote work or place preference', 'remote', pay.remote ?? '')}`, 'Review the change');
}

// The file's own headings, in the words of the boxes below. The other parts of the file have no box here.
const PERSONAL_LABELS = { 'Exit Narrative': 'why you are moving on', 'Cross-cutting Advantage': 'what sets you apart', 'Comp Targets': 'pay targets', 'Location Policy': 'places and remote work', 'Negotiation Scripts': 'negotiation lines' };

function personalizationSection(ctx, r) {
  if (!r.ok) return unavailable(r);
  const empty = (r.data.sections ?? []).filter((s) => s.state !== 'filled').map((s) => PERSONAL_LABELS[String(s.heading ?? '').replace(/^## Your /, '')]).filter(Boolean);
  return html`<p>In your own words, so letters and scores fit you. ${empty.length ? `Not filled in yet: ${empty.join(', ')}.` : 'All five are filled in.'}</p>
${form(ctx, 'personalization-set', html`
${area('z-exit', 'Why you are moving on', 'exitNarrative')}
${area('z-cross', 'What sets you apart', 'crossCuttingAdvantage')}
${area('z-comp', 'Pay targets', 'compTargets')}
${area('z-loc', 'Places and remote work (one per line)', 'locationPolicy')}
${area('z-neg', 'Negotiation lines (separate each with an empty line)', 'negotiationScripts')}
<p class="note">Only the boxes you fill in are changed. Empty boxes leave the section as it is.</p>`, 'Review the change')}`;
}

function memorySection(ctx, r) {
  if (!r.ok) return unavailable(r);
  const facts = r.data.facts ?? [];
  return html`${facts.length ? html`<ul>${facts.map((f) => html`<li>${f}</li>`)}</ul>` : empty('No facts are remembered yet.')}
${form(ctx, 'memory-add', field('m-fact', 'A fact to remember', 'fact', '', { max: 300 }), 'Review the change')}`;
}

const CADENCE_LABELS = {
  applied_first_days: app('Days until the first follow-up'), applied_subsequent_days: app('Days between follow-ups'), applied_max_followups: app('Most follow-ups'),
  responded_initial_days: app('Days to follow up after a reply'), responded_subsequent_days: app('Days between follow-ups after a reply'), interview_thankyou_days: app('Days to send a thank-you note'),
};

function cadenceSection(ctx, r) {
  if (!r.ok) return unavailable(r);
  const d = r.data;
  const own = d.overrides ?? {};
  const defaults = d.defaults ?? {};
  return form(ctx, 'cadence-set', html`
<label for="c-enabled">Follow-ups</label><select id="c-enabled" name="enabled"><option value="on"${d.enabled === false ? '' : raw(' selected')}>On</option><option value="off"${d.enabled === false ? raw(' selected') : ''}>Off</option></select>
${CADENCE_KEYS.map((k) => html`<label for="c-${k}">${CADENCE_LABELS[k]}</label><input type="number" min="0" max="3650" id="c-${k}" name="${k}" value="${own[k] ?? ''}" placeholder="${defaults[k] ?? ''}">`)}
<p class="note">An empty box uses the standard number shown in grey.</p>`, 'Review the change');
}

export async function render(ctx) {
  const reads = createSetupReads({ rootDir: ctx.rootDir, dataDir: ctx.dataDir });
  const [doctor, profile, personalization, memory, rules, cadence, usage] = await Promise.all([
    reads.doctor(), reads.profile({ pay: true }), reads.personalization(), reads.memory(), reads.rules(), reads.cadence(),
    usageSection(ctx).catch(() => ''),
  ]);
  const claude = (() => { try { return claudeSection(ctx); } catch { return ''; } })();
  return careerPage('/career/settings', {
    title: 'Settings',
    next: trackerStep(ctx),
    header: pageHeader({ title: 'Settings', sub: 'Your setup, in one place. Every change asks you to confirm first.' }),
    body: html`${claude}
${section('Setup check', () => checkSection(doctor))}
${section('Profile', () => profileSection(ctx, profile), 'profile')}
${(() => { try { return profileClaudeSection(ctx); } catch { return ''; } })()}
${section('Personalization', () => personalizationSection(ctx, personalization), 'personalization')}
${section('Remembered facts', () => memorySection(ctx, memory))}
${section('Your rules', () => rulesSection(ctx, rules, BACK))}
${section(app('Follow-up settings'), () => cadenceSection(ctx, cadence))}
${usage}`,
  });
}

// ---- Today banner ----
// The slot on the Today page is called without waiting, so it shows what the 60 second cache holds. warmSetupBanner(ctx) fills
// that cache (it is cheap when already warm); Today awaits it before drawing, or the banner shows from the second load on.
export async function warmSetupBanner(ctx) {
  if (!ctx?.rootDir || !ctx?.dataDir) return;
  await createSetupReads({ rootDir: ctx.rootDir, dataDir: ctx.dataDir }).doctor();
}

export function setupBanner(ctx) {
  if (!ctx?.rootDir || !ctx?.dataDir) return '';
  const hit = createSetupReads({ rootDir: ctx.rootDir, dataDir: ctx.dataDir }).cachedDoctor();
  if (!hit || !hit.ok) return '';
  const s = summarizeDoctor(hit.data);
  const missing = s.missing.filter((m) => m.path !== 'portals.yml'); // the job boards list is optional in Getting ready
  const needed = missing.length > 0 || (s.needed && s.missing.length === 0);
  const template = s.unpersonalized[0]?.label ?? (sampleProfile(ctx.dataDir) ? 'Your profile' : '');
  const why = needed ? `Something is missing, starting with ${missing[0]?.label ?? 'your setup'}.`
    : brokenProfile(s.warnings) ? 'Your profile is saved, but Ownbuddy cannot read it.'
      : template ? `${template} is still the starting template, so scores are not yet about you.`
        : scoreNeeds(ctx.dataDir) === 'roles' ? 'Say which roles you want, so that jobs can be scored.' : '';
  if (!why) return '';
  if (ctx.phone) return FINISH; // the Mac's words for it, with no link
  return html`<aside class="card setup-banner" role="note"><p><strong>Finish your setup.</strong> ${why} <a href="/getting-ready">Open Getting ready</a></p></aside>`;
}
