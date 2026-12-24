// Old tasks and errors kept file names in their text. The pages say it in plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainFiles } from '../src/data/plain-files.mjs';

test('a missing job boards list and old task names are said in plain words', () => {
  assert.equal(plainFiles('Error: portals.yml not found. Run onboarding first — the reverse scan reuses its title_filter.'), 'You have no job boards list yet. Open Getting ready to make one.');
  assert.equal(plainFiles('Turn pasted CV text into cv.md'), 'Turn pasted CV text into your CV');
  assert.equal(plainFiles('It is not in portals.yml.'), 'It is not in your job boards list.');
});
