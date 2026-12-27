// My CV (new look), route /career/cv: the CV itself on the left (read it, edit the text, replace it), and beside it the look,
// the skill gaps, the files and the other ways to make it stronger. Same forms as the classic CV page.
import { html, empty, details, mapHtml } from '../../html.mjs';
import { careerPage } from '../../shell.mjs';
import { pageHeader, notice } from '../../components.mjs';
import { careerFile } from '../../files.mjs';
import { renderMarkdown } from '../../md.mjs';
import { cvReadiness } from '../../data/setup.mjs';
import { NEED_TEXT } from '../../data/score-ready.mjs';
import { cvGapsSection } from '../career-cv-gaps.mjs';
import { designCard, editor, importer } from '../career-cv.mjs';

const PATH = '/career/cv';
// The two import buttons say what each one checks.
const imports = (ctx, title) => mapHtml(importer(ctx, title), (s) => s.replace('>Review the import</button>', '>Check pasted text</button>').replace('>Review the import</button>', '>Check uploaded file</button>'));
const way = (title, text, href, label) => html`<section class="rp-sheet"><h2>${title}</h2><p>${text}</p><p><a class="btn btn-sm btn-secondary" href="${href}">${label}</a></p></section>`;

export async function render(ctx) {
  const cv = careerFile(ctx.dataDir, 'cv.md');
  const text = typeof cv === 'string' ? cv : '';
  const ready = cvReadiness(text);
  const gaps = text ? await cvGapsSection(ctx).catch(() => '') : ''; // no CV yet: there is nothing to compare
  const update = html`<a class="btn btn-primary" href="/career/settings#profile-claude">Update with Claude</a>`;
  // Without a CV the import boxes are the page, so the two buttons on top would only repeat them.
  const tools = text ? html`<p class="cv-tools"><a class="btn btn-secondary" href="${PATH}?add=1#upload">Upload or paste a CV</a>${update}</p>` : '';
  const main = text
    ? html`<section class="rp-sheet" id="cv-reads"><h2>How it reads</h2><div class="cv-preview report">${renderMarkdown(text, { headingOffset: 1 })}</div></section>
<details class="rp-fold"><summary>Edit text</summary>${editor(ctx, text, ready)}</details>
<div id="upload">${details('Upload or paste a CV', imports(ctx, 'Replace it with another CV'), { open: ctx.query?.get?.('add') === '1' })}</div>`
    : html`${ctx.query?.get?.('need') === 'cv' ? html`<div data-keep-job>${notice(NEED_TEXT.cv, 'warning')}</div>` : empty('There is no CV yet.')}<div id="upload">${imports(ctx, 'Add your CV')}</div>${details('Or write it yourself', editor(ctx, text, ready))}`;
  const design = await designCard(ctx);
  const side = html`<div class="cv-side">${design ? html`<section class="rp-sheet"><h2>Look</h2>${design}</section>` : ''}
${gaps ? html`<div class="rp-sheet cv-gaps">${gaps}</div>` : ''}
${way('Files', 'Every CV and letter made for a job.', '/career/documents', 'Show all files')}
${gaps ? '' : way('Skills', 'Tell Claude what you know, so scores are fair.', '/career/skills', 'Answer the skills questions')}
${way('Projects and courses', 'Add a project from a link, or check if a course is worth it.', '/career/skills#project', 'Add a project')}
<p><a href="/career/skills#training">Is a course worth it?</a></p></div>`;
  return careerPage(PATH, {
    title: 'My CV',
    header: pageHeader({ title: 'My CV', sub: 'The source for every match and every tailored CV.' }),
    body: html`${tools}<div class="rp-halves"><div class="cv-main">${main}</div>${side}</div>`,
  });
}
