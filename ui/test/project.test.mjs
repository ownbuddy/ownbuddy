import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProjectMap, moduleNotice, moduleNoticeData } from '../src/project-map.mjs';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAP = readFileSync(join(HERE, 'fixtures', 'project-map.md'), 'utf8');
const REAL_PATH = join(HERE, '..', '..', 'project', 'PROJECT-MAP.md'); // only the founder has project/
const REAL = existsSync(REAL_PATH) ? readFileSync(REAL_PATH, 'utf8') : null;
const text = (n) => n.__html.replace(/<[^>]+>/g, ' ');
const withStatus = (from, to) => {
  const out = MAP.replace(from, to);
  assert.notEqual(out, MAP);
  return out;
};
const LEARN = '**Working v1**; push notifications in Phase 2';
const PEOPLE = '**v1 skill** |\n| **build team';

test('smoke: the real PROJECT-MAP.md still parses', { skip: REAL === null && 'no project/ folder in this copy' }, () => {
  const map = parseProjectMap(REAL);
  assert.ok(map.modules.length > 0);
  assert.ok(map.phases.length > 0);
});

test('parses the fixture map', () => {
  const map = parseProjectMap(MAP);
  assert.equal(map.modules.length, 5);
  assert.deepEqual(map.phases.map((p) => p.n), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(map.phases[0].done, true);
  assert.equal(map.phases[0].doneDate, '2026-01-02');
  assert.equal(map.phases[1].title, 'First thing (first priority)');
  assert.equal(map.phases[2].target, '2026-03-04');
  assert.equal(map.phases[3].target, 'March 2027');
  assert.equal(map.phases[4].target, null);
  assert.equal(map.phases[1].steps.length, 3);
  assert.equal(map.phases[1].steps[0].done, true);
  assert.equal(map.phases[1].steps[2].done, false);
  assert.ok(map.modules.every((m) => m.built));
  const c = map.modules.find((m) => m.key === 'expenses');
  assert.deepEqual(c.later, [{ feature: 'import script', phase: 4 }]);
});

test('"target" needs a comma: Retarget and a plain word are not targets', () => {
  const map = parseProjectMap(MAP);
  assert.equal(map.phases[5].title, 'Retarget plan');
  assert.equal(map.phases[5].target, null);
  assert.equal(map.phases[6].title, 'Fix target audit');
  assert.equal(map.phases[6].target, null);
});

test('status strings that mean not built', () => {
  for (const [status, phase] of [
    ['**Not ready yet, Phase 5**', 5],
    ['**Not working; planned in Phase 5**', 5],
    ['**Planned (Phase 5); v2 later**', 5],
  ]) {
    const map = parseProjectMap(withStatus('**Working** (made up)', status));
    const a = map.modules.find((m) => m.key === 'career');
    assert.equal(a.built, false, status);
    assert.equal(a.phase, phase, status);
    assert.deepEqual(a.later, [], status);
  }
});

test('a built status with a later word after the semicolon stays built', () => {
  const map = parseProjectMap(MAP);
  assert.equal(map.modules.find((m) => m.key === 'learn').built, true);
});

test('empty or "(" feature name falls back to the module name', () => {
  for (const status of ['**Working v1**; (Phase 3)', '**Working v1**; Phase 3']) {
    const map = parseProjectMap(withStatus(LEARN, status));
    assert.deepEqual(map.modules.find((m) => m.key === 'learn').later, [{ feature: 'learn', phase: 3 }], status);
  }
});

test('moduleNotice for expenses, built module with a later item', () => {
  const map = parseProjectMap(MAP);
  const t = text(moduleNotice(map, 'expenses'));
  assert.match(t, /Import script/);
  assert.match(t, /Phase 4/);
  assert.match(t, /target date not set/);
  assert.equal(moduleNotice(map, 'people'), null);
  assert.equal(moduleNotice(map, 'nope'), null);
  assert.equal(moduleNotice(null, 'people'), null);
});

test('not built module gets a banner; phase without target says so', () => {
  const map = parseProjectMap(withStatus(PEOPLE, '**Planned in Phase 2** |\n| **build team'));
  assert.equal(moduleNoticeData(map, 'people').banner, 'In progress, ready soon. Phase 2, target 2026-03-04.');
  const m5 = parseProjectMap(withStatus(PEOPLE, '**Planned in Phase 4** |\n| **build team'));
  assert.equal(moduleNoticeData(m5, 'people').banner, 'In progress, ready soon. Phase 4, target date not set.');
  const none = parseProjectMap(withStatus(PEOPLE, '**Planned** |\n| **build team'));
  assert.match(moduleNoticeData(none, 'people').banner, /phase not set/);
});

test('empty or odd text gives empty lists', () => {
  assert.deepEqual(parseProjectMap(''), { modules: [], phases: [] });
  assert.deepEqual(parseProjectMap(null), { modules: [], phases: [] });
});

test('pages: people status change shows on /people and /project', async () => {
  const t = makeTemp();
  const planned = withStatus(PEOPLE, '**Planned in Phase 5** |\n| **build team');
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': planned });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const p = await get(app.port, '/people');
    assert.equal(p.status, 200);
    assert.doesNotMatch(p.body, /In progress, ready soon/);
    const r = await get(app.port, '/project');
    assert.equal(r.status, 200);
    assert.match(r.body, /In progress, ready soon/);
    assert.match(r.body, /Phase 5/);
  } finally { await app.close(); t.cleanup(); }
});

test('map is parsed fresh on every request', async () => {
  const t = makeTemp();
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    assert.doesNotMatch((await get(app.port, '/project')).body, /In progress, ready soon \(Phase 5\)/);
    writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': withStatus(PEOPLE, '**Planned in Phase 5** |\n| **build team') });
    assert.match((await get(app.port, '/project')).body, /In progress, ready soon \(Phase 5\)/);
  } finally { await app.close(); t.cleanup(); }
});

test('project page renders files and team logs newest first', async () => {
  const t = makeTemp();
  writeFiles(t.rootDir, {
    'project/PROJECT-MAP.md': MAP,
    'project/status.md': '# Status\n\n## Current milestone\n\n**M-test milestone**\n',
    'project/founder-inbox.md': '# Inbox\n\n## Open\n\n- Question <b>one</b>\n',
    'project/decisions.md': '# Decisions\n\n- 2026-12-09: use example.com\n',
    'project/team-log/2026-12-08.md': '# Older log\n',
    'project/team-log/2026-12-09.md': '# Newer log\n',
    'project/team-log/notes.txt': 'ignored',
  });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const b = (await get(app.port, '/project')).body;
    assert.match(b, /M-test milestone/);
    assert.match(b, /Question &lt;b&gt;one&lt;\/b&gt;/);
    assert.doesNotMatch(b, /<b>one/);
    assert.match(b, /use example\.com/);
    assert.ok(b.indexOf('Newer log') > 0 && b.indexOf('Newer log') < b.indexOf('Older log'));
    assert.doesNotMatch(b, /ignored/);
    assert.match(b, /Phase 2: Second thing/);
    assert.match(b, /Target 2026-03-04/);
    assert.match(b, /Done \(2026-01-02\)/);
  } finally { await app.close(); t.cleanup(); }
});

test('missing files show empty states', async () => {
  const t = makeTemp();
  mkdirSync(join(t.rootDir, 'project'));
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, '/project');
    assert.equal(r.status, 200);
    for (const m of [/No status\.md yet/, /No founder-inbox\.md yet/, /No decisions\.md yet/, /No team log files yet/, /No roadmap found/, /No module table found/]) {
      assert.match(r.body, m);
    }
  } finally { await app.close(); t.cleanup(); }
});

test('a phase with no target shows no date and no error', async () => {
  const t = makeTemp();
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const b = (await get(app.port, '/project')).body;
    assert.match(b, /Phase 5: Retarget plan/);
    assert.doesNotMatch(b, /Target undefined|Target null/);
  } finally { await app.close(); t.cleanup(); }
});

test('without a project folder: no Project tab, /project is not found, Home renders', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, noProject: true });
  try {
    for (const path of ['/', '/people', '/career']) {
      const r = await get(app.port, path);
      assert.equal(r.status, 200);
      assert.doesNotMatch(r.body, /href="\/project"/);
      assert.doesNotMatch(r.body, /could not be built/);
    }
    const home = (await get(app.port, '/')).body;
    assert.doesNotMatch(home, /founder inbox|Milestone/i);
    const p = await get(app.port, '/project');
    assert.equal(p.status, 404);
    assert.match(p.body, /Page not found/);
  } finally { await app.close(); t.cleanup(); }
});

test('with a project folder: the tab, the page and the Home sections show', async () => {
  const t = makeTemp();
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP, 'project/status.md': '# Status\n\n## Current milestone\n\n**M-tab test**\n' });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const home = (await get(app.port, '/')).body;
    assert.match(home, /href="\/project"/);
    assert.match(home, /Open founder inbox items/);
    assert.match(home, /M-tab test/);
    assert.equal((await get(app.port, '/project')).status, 200);
  } finally { await app.close(); t.cleanup(); }
});

test('projectDir option overrides the project folder location', async () => {
  const t = makeTemp();
  writeFiles(t.base, { 'elsewhere/PROJECT-MAP.md': MAP });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, projectDir: join(t.base, 'elsewhere') });
  try { assert.equal((await get(app.port, '/project')).status, 200); } finally { await app.close(); t.cleanup(); }
});
