import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oneClickForm } from '../src/pages/career-ai-forms.mjs';
import { todaySlots } from '../src/pages/career.mjs';
import { applicationHeader } from '../src/pages/career-application-header.mjs';

const s = (x) => x.__html;

test('box has label, button, sentence and the start action fields', () => {
  const h = s(oneClickForm({ csrf: 'tok' }));
  assert.match(h, /action="\/career\/do\/paste-jobs"/);
  assert.match(h, /Paste one job link, a whole list of jobs, or an email from an employer/);
  assert.match(h, /<textarea[^>]*name="text"/);
  assert.match(h, />Read these jobs<\/button>/);
  assert.match(h, /data-speak="one-click-text"/);
  assert.match(h, /Quillbrook first/);
  assert.match(h, /scores the job, makes the CV and cover letter and fills the form/);
  assert.match(h, /click Submit yourself/);
  assert.match(h, /href="\/career\/apply-helper"/);
});

test('active job shows a progress link and no second start', () => {
  const h = s(oneClickForm({ csrf: 'tok', job: { id: 'abc-123' } }));
  assert.match(h, /href="\/career\/one-click\/abc-123"/);
  assert.doesNotMatch(h, /one-click-start/);
});

test('slot tolerates a missing or throwing ctx.oneClick', () => {
  assert.match(s(todaySlots.oneClick({ csrf: 't' })), /paste-jobs/);
  assert.match(s(todaySlots.oneClick({ csrf: 't', oneClick: { active: () => { throw new Error('x'); } } })), /paste-jobs/);
  assert.match(s(todaySlots.oneClick({ csrf: 't', oneClick: { active: () => ({ id: 'j1' }) } })), /one-click\/j1/);
  assert.match(s(todaySlots.quickEvaluate({ csrf: 't' })), /ai-evaluate/);
});

test('application header has a Form helper button', () => {
  const row = { num: 7, company: 'Acme', role: 'Dev', status: 'Evaluated', scoreText: '4.2/5', reportNum: null };
  const h = s(applicationHeader({ row, pdfs: {}, postUrl: '', csrf: 't', archetype: '' }));
  assert.match(h, /href="\/career\/apply-helper\?n=7"[^>]*>[^<]*Form helper/);
});
