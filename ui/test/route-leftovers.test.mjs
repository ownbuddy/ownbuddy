import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { render as result } from '../src/pages/career-actions.mjs';
import { problemPage } from '../src/pages/problem.mjs';

const HEAD = '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n';
const line = (n, status) => `| ${n} | 2026-12-01 | Examplia ${n} | Engineer | 4.1/5 | ${status} | ❌ |  | |\n`;

async function open(t, look, files = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'career/data/applications.md': HEAD + line(1, 'Applied') + line(2, 'Evaluated'), ...files });
  const app = await startApp({ ...temp, look });
  t.after(async () => { await app.close(); temp.cleanup(); });
  return async (path) => (await get(app.port, path)).body;
}

test('compare: the new look leaves out a row no job has a value for, classic keeps it', async (t) => {
  const route = await (await open(t, 'route'))('/career/compare?n=1&n=2');
  assert.doesNotMatch(route, /Verdict|Not given/);
  assert.match(route, /data-label="Role"/);
  const classic = await (await open(t, 'classic'))('/career/compare?n=1&n=2');
  assert.match(classic, /data-label="Verdict">Not given/);
});

test('job page: "Set a first check-in date" only while there is no date', async (t) => {
  const page = await open(t, 'route');
  assert.match(await page('/career/applications/1?tab=messages'), /Set a first check-in date/);
  const dated = await open(t, 'route', { 'career/data/follow-ups.md': '# Follow-ups\n\n| # | App# | Date | Company | Role | Channel | Contact | Notes |\n|---|---|---|---|---|---|---|---|\n' });
  const body = await dated('/career/applications/1?tab=messages');
  assert.match(body, /Next check-in: /);
  assert.doesNotMatch(body, /Set a first check-in date/);
});

test('the refused-form page names the place the form came from', () => {
  assert.equal(problemPage(400, 'x', '/career/do/portals-add-url').place, 'Find jobs');
  assert.equal(problemPage(400, 'x', '/career/do/status').place, 'My jobs');
  assert.equal(problemPage(400, 'x', '/reminders/do/add').place, 'Reminders');
  assert.equal(problemPage(400, 'x', '/do/something').place, 'Ownbuddy');
});

test('the Done page lights the place of the change, not Insights', async () => {
  const page = async (look, action) => result({ look, dataDir: '/nowhere', today: '2026-12-24', csrf: 'x', params: { logId: '1' }, state: { memoryEntry: () => ({ action, ok: true, sentence: 'Add Examplia.', summary: 'Done. Add Examplia.', tech: [] }) } });
  assert.equal((await page('route', 'portals-add-url')).lights, '/career/portals');
  assert.equal((await page('classic', 'portals-add-url')).lights, undefined);
});
