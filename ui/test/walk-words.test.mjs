// QA walk of 24 December, bugs 29, 32, 33, 34 and 36: long addresses wrap, long topic names are refused and not cut,
// no file path is shown, and the wording of the morning card. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { post, fakeRuns, fakeClaude, TOKEN } from './reach-world.mjs';
import { briefing } from '../src/briefing.mjs';

const LONG = 'German words for the tax office and every other office in the city of Berlin';

async function world(t) {
  const { base, dataDir, rootDir, cleanup } = makeTemp();
  t.after(cleanup);
  mkdirSync(join(rootDir, 'project'), { recursive: true });
  writeFiles(dataDir, {
    'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2027-01-06 | Read the made-up form | letters | /letters/originals/made-up-form.pdf | open | |\n',
    'letters/register.md': '| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-02 | Sample Authority | Form | 1 | Reply | 2026-12-30 | open | originals/made-up-form.md |\n',
    'ui-state/settings.json': '{"alerts":{"on":false},"gettingReady":{"hidden":true}}',
  });
  const app = await startApp({ dataDir, rootDir, look: 'route', csrfToken: TOKEN, runs: fakeRuns(dataDir), claudeReady: () => true, claudeFind: { claudePath: fakeClaude(base), platform: 'darwin' } });
  t.after(() => app.close());
  return { app, dataDir, page: async (url) => (await get(app.port, url)).body };
}

test('a topic name that is too long is refused with the text kept, never cut', async (t) => {
  const { app, dataDir, page } = await world(t);
  assert.doesNotMatch(await page('/learn/new-topic'), /name="name"[^>]*maxlength/);
  const asked = await post(app.port, '/learn/new-topic', { name: LONG });
  assert.equal(asked.status, 400);
  assert.match(asked.body, new RegExp(`has ${LONG.length}, so nothing was saved`));
  assert.ok(asked.body.includes(`value="${LONG}"`));
  assert.ok(!existsSync(join(dataDir, 'learning', 'topics')));
  const added = await post(app.port, '/learn/new', { topic: '__new', newTopic: LONG, question: 'What is it?', answer: 'A thing.' });
  assert.equal(added.status, 400);
  assert.ok(added.body.includes(`value="${LONG}"`));
});

test('the reminder and document pages show no file path', async (t) => {
  const { page } = await world(t);
  const list = await page('/reminders');
  const reminder = await page(/href="(\/reminders\/2027[^"/]*)"/.exec(list)[1]);
  assert.doesNotMatch(reminder, /originals\//);
  assert.match(reminder, /A letter in Documents/);
  const letter = await page(/href="(\/letters\/2026-12-02[^"/]*)"/.exec(await page('/letters'))[1]);
  assert.doesNotMatch(letter, /originals\//);
  assert.match(letter, /made-up-form\.md/);
});

test('Settings says Claude Code is ready and keeps the path in a fold', async (t) => {
  const { page } = await world(t);
  const body = await page('/career/settings');
  assert.match(body, /<p>Claude Code is ready\.<\/p>/);
  assert.match(body, /Where Claude Code is on this computer<\/summary>/);
});

test('"nothing overdue" is not said after a check-in count', () => {
  assert.equal(briefing({ today: '2026-12-23', followUps: 2, overdue: 0 }), '2 follow-ups due, no reminder overdue.');
  assert.equal(briefing({ today: '2026-12-23', decisions: 1, overdue: 0 }), '1 application waiting for your decision, nothing overdue.');
});

test('the styles for long addresses, the tick box, the email box and the narrow facts column are there', () => {
  const css = readFileSync(new URL('../static/pages.css', import.meta.url), 'utf8');
  for (const part of ['.long-text td:nth-child(2)', 'form.stack-form > label.check', '.stack-form input[type="email"]', 'max-width: 1100px) { .doc-two']) assert.ok(css.includes(part), part);
});
