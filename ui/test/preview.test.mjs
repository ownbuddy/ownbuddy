import { plainFiles } from '../src/data/plain-files.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PREVIEW_MODULES, PREVIEW_NOTICE, PREVIEW_NOTICES } from '../src/preview.mjs';
import { startApp, get, makeTemp } from './helpers.mjs';

const PAGES = { learn: '/learn', letters: '/letters', expenses: '/expenses', people: '/people' };

test('no module is in Preview any more', () => {
  assert.deepEqual(PREVIEW_MODULES, []);
});

// No project/ folder exists in the temp root, like a friend's copy.
test('nav shows the four new names, escaped, and the old names are gone', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const body = (await get(app.port, '/')).body;
    for (const n of ['Job hunt', 'Study notes', 'Documents', 'Friends &amp; family']) assert.ok(body.includes(`<span class="label">${n}</span>`), n);
    assert.ok(body.includes('<span>Job hunt</span>') && body.includes('<span>Study notes</span>'), 'phone bottom bar');
    assert.doesNotMatch(body, /<span class="label">(Career|Learn|Letters|People)<\/span>/);
    assert.doesNotMatch(body, /Friends & family/);
  } finally { await app.close(); t.cleanup(); }
});

test('each preview page shows the notice once, with the new h1 and title, without a project folder', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const names = { learn: 'Study notes', letters: 'Documents', expenses: 'Expenses', people: 'Friends &amp; family' };
    for (const [key, path] of Object.entries(PAGES)) {
      const r = await get(app.port, path);
      if (!PREVIEW_MODULES.includes(key)) { assert.doesNotMatch(r.body, /Preview, not tested yet/, path); continue; }
      assert.equal(r.status, 200, path);
      assert.equal(r.body.split(PREVIEW_NOTICES[key] ?? PREVIEW_NOTICE).length - 1, 1, path); // a module with its own wording shows that once
      assert.ok(r.body.includes(`<h1>${names[key]}</h1>`), path);
      assert.ok(r.body.includes(`<title>${names[key]} - Ownbuddy</title>`), path);
    }
  } finally { await app.close(); t.cleanup(); }
});

test('Job hunt and Reminders have no preview notice', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const c = await get(app.port, '/career');
    assert.equal(c.status, 200);
    assert.doesNotMatch(c.body, /Preview, not tested yet/);
    const rem = await get(app.port, '/reminders');
    assert.equal(rem.status, 200);
    assert.doesNotMatch(rem.body, /Preview, not tested yet/);
    assert.ok((await get(app.port, '/career')).body.includes('<title>Job hunt - Ownbuddy</title>'));
  } finally { await app.close(); t.cleanup(); }
});

test('Home and the module pages say nothing about a preview', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const path of ['/', '/settings', ...Object.values(PAGES)]) assert.doesNotMatch((await get(app.port, path)).body, />Preview<|not tested yet/, path);
  } finally { await app.close(); t.cleanup(); }
});

test('a report is read in plain words: no file names on the job page', async () => {
  assert.equal(plainFiles('Not in cv.md. `config/profile.yml` says so.\n| cv.md does not say | a cv.md line |'), 'Not in your CV. Your profile says so.\n| Your CV does not say | Your CV line |');
  assert.equal(plainFiles('Complete via `/job-search cover example-co` now. See modes/oferta.md.'), 'Complete via "Draft cover letter" on the job page now. See the scoring rules.');
  assert.equal(plainFiles('data/blacklist.md has no entry. See `jds/002-x.md`; the old file is kept as profile.yml.bak.'), 'Your list of companies to skip has no entry. See the saved posting; the old file is kept as a copy.');
  assert.equal(plainFiles('remote/on-site possible, full/part-time work'), 'remote/on-site possible, full/part-time work');
  assert.equal(plainFiles("The defaults in `_shared.md` fit. `salary-gap.mjs` could not run.\n| config/profile.yml → target_roles.primary |<!-- x -->"), "The defaults in the scoring rules fit. An Ownbuddy check could not run.\n| the target roles in your profile |");
});

test('inside names of the company wishes read as plain words', () => {
  assert.equal(plainFiles('Fine. culture_screen is not configured, so size counts.'), 'Fine. You have not set what matters to you in a company, so size counts.');
  assert.equal(plainFiles('No culture_screen in config/profile.yml.'), 'No wishes about the company in your profile.');
  assert.equal(plainFiles('Unverified (batch mode). From `location.country` and profile.yml → candidate.languages.'), 'Unverified. From the country in your profile and your profile (languages).');
});
