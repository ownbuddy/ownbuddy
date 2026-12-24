// Tell Claude about your skills (/career/skills): one page for what Claude should know about you.
// 1. Skills the evaluated jobs keep asking for that the CV does not show (upskill.mjs), each with I know it, A little, No
//    and a few words. Saved answers go to the profile notes (the same line as Raise a score) and every later score,
//    CV and cover letter reads them. 2. What you already told Claude. 3. A link to the profile interview in Settings.
// Skill names come from reports and the person's own notes: always escaped.
import { html } from '../html.mjs';
import { trainingCard } from './career-training.mjs';
import { projectCard } from './career-project.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { careerFile } from '../files.mjs';
import { readInsight } from '../data/insight-reads.mjs';
import { skillGapModel } from '../data/skill-gaps.mjs';
import { cvGapsSection } from './career-cv-gaps.mjs';
import { LEVELS } from '../data/paste-gaps.mjs';

export const PATH = '/career/skills';
const TOLD = /^\s*[-*]?\s*Skill I told Claude: (.{1,60}?): (I have worked with it|I know it a little|I have not used it)(?:\. (.{0,200}?))?\.?\s*$/;

// The skills already told, newest last, from the notes in modes/_profile.md: [{ skill, said, note }].
export function toldSkills(dataDir) {
  const text = careerFile(dataDir, 'modes/_profile.md');
  if (typeof text !== 'string') return [];
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = TOLD.exec(line);
    if (m) out.set(m[1].toLowerCase(), { skill: m[1], said: m[2], note: m[3] ?? '' });
  }
  return [...out.values()];
}

const keyOf = (i) => `s${i}`;
function question(skill, i, reports) {
  const key = keyOf(i);
  return html`<div class="q"><input type="hidden" name="q" value="${key}"><input type="hidden" name="skill:${key}" value="${skill}"><b>${skill}</b> <span class="tag">asked in ${String(reports)} ${reports === 1 ? 'job' : 'jobs'}</span>
<fieldset class="opts"><legend>Do you know <span class="private">${skill}</span>?</legend>${Object.entries(LEVELS).map(([k, label]) => html`<label class="opt"><input type="radio" name="level:${key}" value="${k}"><span>${label}</span></label>`)}</fieldset>
<label class="note-l" for="note-${key}">Where you used it, in a few words (optional)</label><input id="note-${key}" type="text" name="note:${key}" maxlength="200" autocomplete="off"></div>`;
}

export async function render(ctx) {
  const told = toldSkills(ctx.dataDir);
  const known = new Set(told.map((t) => t.skill.toLowerCase()));
  const payload = await readInsight(ctx, 'upskill').catch(() => ({ available: false }));
  const m = skillGapModel(payload, 12);
  const open = m.available ? m.gaps.filter((g) => !known.has(String(g.skill).toLowerCase())) : [];
  const saved = Number(ctx.query?.get?.('saved') ?? 0);
  const ask = !m.available
    ? html`<p class="empty">${payload?.reason || (m.reason === 'unavailable' ? 'The skills list needs a few scored jobs first.' : m.reason)}</p>`
    : open.length === 0
      ? html`<p class="empty">Nothing to ask right now. Every skill the jobs keep asking for is in your CV or already told.</p>`
      : html`<form method="post" action="/career/do/skills-answer">${csrfInput(ctx.csrf)}${open.map((g, i) => question(g.skill, i, g.reports))}
<p class="note">Answer only the ones you want. "No" with no words is not saved. Claude never adds a skill you did not confirm.</p>
<div class="row-actions row-actions-start"><button type="submit" class="btn btn-primary">Save my answers</button></div></form>`;
  // The new look's Skills tab starts with the same list as My CV.
  const gaps = ctx.look === 'route' && m.available ? await cvGapsSection(ctx, { answers: '#skill-answers', label: 'Answer the questions' }).catch(() => '') : '';
  const body = html`<div class="pp">${saved > 0 ? html`<p class="notice notice-success" role="status">Saved ${String(saved)} ${saved === 1 ? 'answer' : 'answers'}. The next scores, CVs and cover letters use ${saved === 1 ? 'it' : 'them'}.</p>` : ''}
${gaps ? html`<div class="rp-sheet cv-gaps">${gaps}</div>` : ''}<section class="card"${gaps ? html` id="skill-answers"` : ''}><h2>Skills jobs keep asking for</h2><p class="note">These come up in the jobs you evaluated, and your CV does not show them. Tell Claude what is true, so scores are fair and CVs can mention it.</p>${m.caveats?.map((c) => html`<p class="warning">${c.text}</p>`) ?? ''}${ask}</section>
<section class="card"><h2>What you already told Claude</h2>${told.length ? html`<ul class="blist">${told.map((t) => html`<li><strong>${t.skill}</strong>: ${t.said}${t.note ? html`. ${t.note}` : ''}</li>`)}</ul><p class="note">These live in your profile notes. Change or remove them in Settings.</p>` : html`<p class="empty">Nothing yet.</p>`}</section>
${projectCard(ctx)}
${trainingCard(ctx, m.available ? m.gaps.map((g) => String(g.skill)) : [])}
<section class="card"><h2>Tell Claude what changed</h2><p>A new project, a course, a tool you started using: write it in your own words and Claude asks a few short questions, then shows the profile changes for you to approve.</p>
<p><a class="btn btn-secondary" href="/career/settings#profile-claude">Update my profile with Claude</a></p></section></div>`;
  return careerPage('/career', { title: 'Tell Claude about your skills', header: pageHeader({ title: 'Tell Claude about your skills', back: ['/career', 'Job hunt'], sub: 'Answer once. Every score, CV and cover letter after this uses your answers.' }), body, path: PATH });
}
