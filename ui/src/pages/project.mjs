import { html, raw, section, table, badge, empty, tooBigNote } from '../html.mjs';
import { renderMarkdown } from '../md.mjs';
import { readProjectFile, readTeamLogsDetailed } from '../project-files.mjs';

// Reads inside section(), so a too-big file shows the note for this part only.
function fileSection(projectDir, title, key, emptyText) {
  return section(title, () => {
    const text = readProjectFile(projectDir, key);
    return text && text.trim() ? html`<div class="md">${renderMarkdown(text)}</div>` : empty(emptyText);
  });
}

export function render(ctx) {
  const map = ctx.map ?? { modules: [], phases: [] };

  const roadmap = section('Roadmap', () => {
    if (map.phases.length === 0) return empty('No roadmap found in PROJECT-MAP.md.');
    return map.phases.map((p) => {
      const state = p.done
        ? badge(p.doneDate ? `Done (${p.doneDate})` : 'Done', 'good')
        : badge('In progress, ready soon', 'warn');
      const when = p.done ? '' : (p.target ? ` Target ${p.target}.` : '');
      const steps = p.steps.length
        ? table(['Step', 'Done'], p.steps.map((s) => [s.step, s.done ? 'Yes' : 'Not yet']))
        : '';
      return html`<div class="card"><h3>Phase ${p.n}: ${p.title}</h3><p>${state}${when}</p>${steps}</div>`;
    });
  });

  const modules = section('Modules', () => table(
    ['Module', 'Status', 'Later'],
    map.modules.map((m) => [
      m.name,
      m.built ? m.status : html`In progress, ready soon${m.phase === null ? '' : ` (Phase ${m.phase})`}`,
      m.later.map((l) => `${l.feature} (Phase ${l.phase})`).join(', '),
    ]),
    'No module table found in PROJECT-MAP.md.',
  ));

  const teamLog = section('Team log', () => {
    const { logs, skipped } = readTeamLogsDetailed(ctx.projectDir);
    const notes = skipped.map((n) => tooBigNote(n));
    const cards = logs.map((f) => html`<div class="card"><h3>${f.name}</h3><div class="md">${renderMarkdown(f.text)}</div></div>`);
    return logs.length || skipped.length ? [...notes, ...cards] : empty('No team log files yet.');
  });

  return {
    title: 'Project',
    body: html`<h1>Project</h1>
${roadmap}${modules}
${fileSection(ctx.projectDir, 'Status', 'status', 'No status.md yet.')}
${fileSection(ctx.projectDir, 'Founder inbox', 'inbox', 'No founder-inbox.md yet.')}
${fileSection(ctx.projectDir, 'Decisions', 'decisions', 'No decisions.md yet.')}
${teamLog}`,
  };
}
