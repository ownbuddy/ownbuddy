// Skill gaps section for the CV page (the CV page imports cvGapsSection and puts it in its skill gaps slot).
// Exports: cvGapsSection(ctx, { answers }) -> Promise<safe HTML>; answers: the address of the questions (the Skills page has its own). Read only: the numbers come from the career script upskill.mjs.
import { html } from '../html.mjs';
import { readInsight } from '../data/insight-reads.mjs';
import { skillGapModel, blockerText } from '../data/skill-gaps.mjs';
import { barChart } from './svg-charts.mjs';

export async function cvGapsSection(ctx, { answers = '/career/skills', label = 'Tell Claude about these skills' } = {}) {
  const payload = await readInsight(ctx, 'upskill');
  const m = skillGapModel(payload);
  if (!m.available) return html`<section class="section" id="skill-gaps"><h2>Skill gaps</h2><p class="empty">${payload.reason || m.reason}</p></section>`;
  const chart = barChart(m.gaps.map((g) => ({ label: g.skill, count: Number(g.reports) || 0 })), { title: 'Skills the jobs ask for and your CV does not show' });
  return html`<section class="section" id="skill-gaps"><h2>Skill gaps</h2>
    <p class="note">Skills the jobs you checked ask for and your CV does not show. The number is how many jobs ask for it. The skills your best matches ask for come first.</p>
    <p><a class="btn btn-secondary" href="${answers}">${label}</a></p>
    ${m.caveats.map((c) => html`<p class="warning">${c.text}</p>`)}
    ${m.gaps.length === 0 ? html`<p class="empty">No gaps found in the jobs you checked.</p>` : html`${chart}<details class="fold chart-table"><summary>Show as a list</summary><ul class="blist">${m.gaps.map((g) => html`<li>${g.skill}: ${g.reports} ${g.reports === 1 ? 'job asks' : 'jobs ask'} for it${g.lowFitReports ? `, ${g.lowFitReports} of them no good match for you` : ''}</li>`)}</ul></details>`}
    ${m.blockers.length ? html`<h3>What held back the roles you skipped</h3>${m.skips ? html`<p class="note">${m.skips} skipped ${m.skips === 1 ? 'role' : 'roles'} were read.</p>` : ''}<ul class="blist">${m.blockers.map((b) => { const t = blockerText(b); return html`<li><strong>${b.label}</strong>: ${t.verdict}. ${t.nudge}</li>`; })}</ul>` : ''}
  </section>`;
}
