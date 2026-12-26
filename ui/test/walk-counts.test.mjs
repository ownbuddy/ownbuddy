// QA walk of 24 December, bugs 11, 13, 14, 18 and 20: one number of check-ins due everywhere, the suggestion only on
// Next up, the Tasks title, the lit place on a confirm page, and no "Cost:" without a value. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { copyJobSearch, tracker, trackerRow, post, fakeRuns, runId, fakeClaude, fakeDesign, TOKEN } from './reach-world.mjs';
import { addDays } from '../src/dates.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
// The follow-up script is its own program and counts from the real day, also when the tests run on a later day.
// The app starts it without TZ, so it uses the computer's own time zone: the day here must too.
const today = execFileSync(process.execPath, ['--input-type=module', '-e', `import { localToday } from ${JSON.stringify(new URL('../src/dates.mjs', import.meta.url).href)}; process.stdout.write(localToday());`], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', TZ: undefined } });

// 3 applied long ago, 1 interview long ago, 1 reply a moment ago (urgent): 5 to check in. 1 applied today: not yet.
const ROWS = [
  [1, -30, 'Applied'], [2, -30, 'Applied'], [3, -30, 'Applied'], [4, -20, 'Interview'], [5, 0, 'Responded'], [6, 0, 'Applied'],
].map(([n, d, status]) => trackerRow(n, status, { company: `Company ${n}`, role: 'Engineer' }).replace(/\| \d{4}-\d\d-\d\d \|/, `| ${addDays(today, d)} |`));

async function world(t, look, runs, more = '') {
  const { base, dataDir, rootDir, cleanup } = makeTemp();
  t.after(cleanup);
  mkdirSync(join(rootDir, 'project'), { recursive: true });
  copyJobSearch(rootDir);
  writeFiles(dataDir, { 'career/data/applications.md': `${tracker(ROWS).trimEnd()}\n${more}`, 'ui-state/settings.json': '{"alerts":{"on":false},"gettingReady":{"hidden":true}}' });
  const app = await startApp({ dataDir, rootDir, today, look, csrfToken: TOKEN, runs: runs ?? fakeRuns(dataDir), designRun: fakeDesign(), claudeReady: () => true, claudeFind: { claudePath: fakeClaude(base), platform: 'darwin' } });
  t.after(() => app.close());
  return { app, dataDir, rootDir, page: async (url) => (await get(app.port, url)).body };
}
const text = (body) => String(body).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

for (const look of ['route', 'classic']) {
  test(`${look}: Home, the morning card and Job hunt say the same number of check-ins`, async (t) => {
    const { dataDir, rootDir, page } = await world(t, look);
    const tool = spawnSync(process.execPath, [join(UI, 'tools', 'morning-brief.mjs'), '--today', today], { env: { ...process.env, OWNBUDDY_DATA_DIR: dataDir, OWNBUDDY_ROOT: rootDir }, encoding: 'utf8' });
    assert.equal(tool.status, 0, tool.stderr);
    assert.match(JSON.parse(tool.stdout).summary, /5 follow-ups due/);
    const saved = JSON.parse(readFileSync(join(dataDir, 'today', `${today}.json`), 'utf8'));
    assert.equal(saved.groups.find((g) => g.key === 'followups').count, 5);
    const word = look === 'route' ? /5 check-ins due/i : /5 follow-ups due/i;
    assert.match(text(await page('/')), word);
    const job = text(await page('/career'));
    assert.match(job, look === 'route' ? /5 check-ins due and/ : /5 Follow-ups due/i);
    if (look === 'route') {
      assert.match(job, /See all 5 due/);
      assert.match(text(await page('/career/follow-ups')), /5 to check in now/);
      assert.match(text(await page('/career/analytics')), /Check-ins due: 5/);
    }
  });
}

test('new look: the suggestion bar is on Next up only; the Tasks page says Tasks; no empty Cost line', async (t) => {
  const run = runId();
  const zero = runId();
  const { base, cleanup } = makeTemp();
  t.after(cleanup);
  const runs = fakeRuns(join(base, 'data'), [{ id: run, kind: 'research', cost: { tokens: 0, usd: 0.01 } }, { id: zero, kind: 'research', cost: { tokens: 1200, usd: 0.01 } }]);
  const { page } = await world(t, 'route', runs);
  for (const url of ['/career/portals', '/career/documents', '/career/follow-ups', '/career/cv', '/career/skills']) assert.doesNotMatch(await page(url), /class="next-step"/, url);
  assert.match(await page('/tasks'), /<span class="rt-title">Tasks<\/span>/);
  assert.doesNotMatch(await page(`/career/runs/${run}`), /Cost:/);
  assert.match(await page(`/career/runs/${zero}`), /Cost: .{0,40}about 1k tokens/);
});

test('new look: a confirm page lights up the place the change belongs to', async (t) => {
  const { app, page } = await world(t, 'route');
  const lit = async (action, fields) => {
    const asked = await post(app.port, `/career/do/${action}`, fields);
    assert.equal(asked.status, 303, `${action}: ${asked.body.slice(0, 200)}`);
    const body = await page(asked.to);
    const side = /<div class="rt-core"[\s\S]*?<\/div>/.exec(body)[0];
    return /aria-current="[a-z]+"><svg[\s\S]*?<span class="rt-label">([^<]+)</.exec(side)?.[1] ?? '';
  };
  assert.equal(await lit('memory-add', { fact: 'I like small teams', back: '/career/settings' }), '');
  assert.equal(await lit('portals-start', { back: '/career/portals' }), 'Find jobs');
  assert.equal(await lit('cv-save', { text: '# CV\n\nMade up.\n', back: '/career/cv' }), 'My CV');
  assert.equal(await lit('status', { n: '1', status: 'SKIP', back: '/career/applications' }), 'My jobs');
});

test('new look: the page of a job worth applying for keeps its card with the main button', async (t) => {
  const { page } = await world(t, 'route', undefined, '| 90 | 2026-12-20 | Worth It Co | Engineer | 4.6/5 | Evaluated | no | | n |\n');
  const h = await page('/career/applications/90');
  assert.match(h, /class="next-step"/);
  assert.match(h, /href="\/career\/applications\/90\/apply"/);
});
