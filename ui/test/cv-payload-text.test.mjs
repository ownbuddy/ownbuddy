// The tailored CV on the run page reads as a CV, not as JSON. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render as runPage } from '../src/pages/career-run.mjs';
import { cvPayloadText } from '../src/data/cv-payload-text.mjs';
import { plainFiles } from '../src/data/plain-files.mjs';
import { summarizeDoctor } from '../src/data/setup.mjs';

const CV = {
  lang: 'en', country: 'DE',
  candidate: { name: 'Zoë Müller-Fernández', title: 'Backend Developer', email: 'zoe@example.com', linkedin: { url: 'https://example.com/z', display: 'linkedin.com/in/zoe-example' } },
  sections: { experience: 'Work Experience' },
  summary: '**Backend Developer** with headless CMS work <script>alert(1)</script>',
  competencies: ['REST APIs'],
  experience: [{ company: 'Quillbrook GmbH', role: 'Senior Backend Developer', dates: 'March 2022-Present', bullets: ['Cut page time <img src=x onerror=1>'] }],
  projects: 'not a list',
  education: [{ title: 'BSc Computer Science', org: 'Universidad de Ejemplo', year: 2019 }],
  skills: [{ category: 'Databases', items: ['PostgreSQL', 'Redis'] }],
};
const output = (body) => `\`\`\`\n<<cv-json>>\n${body}\n<</cv-json>>\n\`\`\`\n\n**Notes:**\n- Your cv.md doesn't mention either.\n`;

async function page(text) {
  const run = { id: '20261227-234316-72d93b2d', kind: 'pdf', status: 'done', params: { report: '1' }, cli: 'claude' };
  const runs = { get: () => run, events: () => [], readFile: () => text, files: () => [], proposal: () => null };
  return (await runPage({ runs, csrf: 'x', dataDir: '/nowhere', params: { runId: run.id } })).body.__html;
}

test('the result reads as a CV, values are escaped, the notes follow', async () => {
  const html = await page(output(JSON.stringify(CV, null, 2)));
  assert.doesNotMatch(html, /\{|"lang"|&quot;lang|cv-json/);
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /&lt;script&gt;/);
  for (const words of ['Zoë Müller-Fernández', 'Work Experience', 'Senior Backend Developer, Quillbrook GmbH', 'Cut page time', 'BSc Computer Science, Universidad de Ejemplo, 2019', 'Databases: PostgreSQL, Redis', 'headless CMS', 'REST APIs', 'linkedin.com/in/zoe-example']) assert.ok(html.includes(words), words);
  assert.ok(html.indexOf('Notes:') > html.indexOf('Databases:'));
  assert.match(html, /Your CV doesn&#39;t mention either/);
  assert.doesNotMatch(html, /your your/i);
});

test('broken JSON shows the page as before', async () => {
  const html = await page(output('{ "lang": "en", '));
  assert.match(html, /&quot;lang&quot;/);
});

test('a payload of the wrong shape never throws', () => {
  for (const odd of [null, [], 'x', {}, { experience: [null, 7], skills: [{}], candidate: 3 }]) assert.equal(cvPayloadText(odd), '');
});

test('no doubled "your"', () => {
  assert.equal(plainFiles("Your cv.md doesn't mention either. See your config/profile.yml."), "Your CV doesn't mention either. See your profile.");
});

test('the CV warning names the real reason', () => {
  const w = (s) => summarizeDoctor({ warnings: [s] }).warnings[0];
  assert.match(w('cv.md: no Experience section the CV checks recognize — x'), /no part has the heading Experience/);
  assert.match(w('cv.md: Experience section has no "### Company — Location" entries — x'), /job title in bold/);
});

test('an address that differs from the words shown is written out, and nothing of the PDF is left out', () => {
  const text = cvPayloadText({
    candidate: { name: 'Zoë', linkedin: { url: 'https://www.linkedin.com/in/zoe/', display: 'linkedin.com/in/zoe' }, github: { url: 'https://example.com/other', display: 'github.com/zoe' }, portfolio: { url: 'https://example.com/me' } },
    projects: [{ name: 'Shelf', url: 'https://example.com/shelf' }],
    certifications: [{ title: 'Cloud', url: 'https://example.com/cloud' }],
    interests: ['Chess', 'Hiking'], consent: 'I agree to the use of my data.',
  });
  assert.ok(text.includes('linkedin.com/in/zoe · github.com/zoe (https://example.com/other) · https://example.com/me'), text);
  for (const words of ['https://example.com/shelf', 'https://example.com/cloud', 'Chess, Hiking', 'I agree to the use of my data.']) assert.ok(text.includes(words), words);
});
