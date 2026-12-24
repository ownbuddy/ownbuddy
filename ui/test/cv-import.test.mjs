// What a new person sees here. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles, TODAY } from './helpers.mjs';
import { runKind as cvIngest } from '../src/run/run-kinds/cv-ingest.mjs';
import { render as cvPage } from '../src/pages/career-cv.mjs';

test('the CV import keeps the phone number and every other part of the CV', () => {
  const { prompt } = cvIngest.build({ text: 'Mia Example, +49 151 1234567' }, {});
  assert.match(prompt, /\*\*Phone:\*\*/);
  assert.match(prompt, /certificates/);
});

test('CV page: with no CV the paste box comes first; with a CV the skill gaps come before the text', async () => {
  const t = makeTemp();
  try {
    const ctx = { dataDir: t.dataDir, rootDir: t.rootDir, csrf: 'tok', today: TODAY };
    const none = String((await cvPage(ctx)).body.__html);
    assert.ok(none.indexOf('id="cv-paste"') < none.indexOf('id="cv-text"'));
    assert.doesNotMatch(none, /Skill gaps/);
    writeFiles(t.dataDir, { 'career/cv.md': '# CV -- Mia\n\n## Skills\n- Python\n' });
    const some = String((await cvPage(ctx)).body.__html);
    assert.ok(some.indexOf('id="skill-gaps"') > 0 && some.indexOf('id="skill-gaps"') < some.indexOf('id="cv-text"'));
  } finally { t.cleanup(); }
});
