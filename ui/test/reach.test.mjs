// Safety net A (T1): every action has a visible form that can be reached by following links from /, /career or /settings.
// A form inside a `hidden` element or with no enabled button does not count; a closed fold does.
// To check the new look as well, add 'route' to LOOKS (or set REACH_LOOKS=route for one run): the same table runs on it,
// and it may not lose a form, a field, a search box or a file link.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DEFINITIONS, DRAFTS } from '../src/actions/registry.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { startApp, get, writeFiles } from './helpers.mjs';
import { WORLDS, runWorld, cleanupWorlds, fakeRuns, fakeDesign, post, TOKEN, baseFiles } from './reach-world.mjs';

// 'classic' is always walked, as the reference. REACH_LOOKS=route adds the new look for one run.
const LOOKS = ['classic', ...(process.env.REACH_LOOKS ?? '').split(',').filter((l) => l && l !== 'classic')];

// action -> the world in which its form must be found. A new action must be added here with a place, or this fails.
const ACTIONS = {
  status: 'tracker', 'status-undo': 'tracker', 'pdf-ready': 'tracker', delete: 'tracker', 'inbox-skip': 'tracker', 'inbox-restore': 'tracker',
  'interview-date': 'tracker', 'interview-remove': 'tracker', 'followup-log': 'tracker', 'followup-snooze': 'tracker', 'followup-clear': 'tracker',
  'followup-seed': 'tracker', 'followup-remove': 'tracker', 'run-start': 'tracker', 'run-apply': 'runs', 'run-cancel': 'runs', 'claude-set': 'tracker',
  'ai-evaluate': 'tracker', 'ai-pdf': 'tracker', 'ai-cover': 'tracker', 'ai-offer': 'tracker', 'ai-research': 'tracker',
  'cv-save': 'tracker', 'profile-set': 'tracker', 'personalization-set': 'tracker', 'memory-add': 'tracker', 'cadence-set': 'tracker', 'rules-set': 'tracker', 'rules-add': 'runs',
  'scan-inbox-add': 'tracker', 'scheduled-create': 'tracker', 'scheduled-edit': 'tracker', 'scheduled-pause': 'tracker', 'scheduled-resume': 'tracker', 'scheduled-delete': 'tracker',
  'cv-studio-save': 'tracker', 'portals-filters': 'tracker', 'portals-set-url': 'tracker', 'portals-start': 'empty', 'portals-add': 'runs', 'portals-add-url': 'tracker',
  'shortlist-score': 'tracker', 'cv-upload': 'tracker', 'modules-set': 'tracker', 'morning-set': 'tracker', 'alerts-set': 'tracker',
  // one-click-start has no form of its own: paste-jobs with one link starts it (proved by its own test below)
  'one-click-start': null,
  'one-click-retry': 'oneclick', 'one-click-anyway': 'oneclick', 'one-click-skip': 'oneclick', 'one-click-same': 'oneclick', 'one-click-stop': 'oneclick',
  'one-click-login': 'oneclick', 'one-click-approve': 'oneclick', 'one-click-refill': 'oneclick',
  'paste-jobs': 'tracker', 'paste-apply': 'paste', 'paste-link': 'paste', 'paste-gaps': 'paste', 'paste-move': 'paste', 'paste-pause': 'paste', 'paste-resume': 'paste', 'paste-stop': 'paste',
  'skills-answer': 'tracker', 'project-add': 'runs',
  // its page shows switches only with a computer to ask, which these worlds never have: settings-jobs.test.mjs presses it
  'job-set': null,
  // drawn only on a Mac, which these worlds never are (guard-env.mjs): mac-app.test.mjs presses them
  'mac-app-make': null, 'mac-app-open': null, 'mac-app-remove': null, 'mac-app-tools': null, 'mac-app-hide': null,
  // a row with Show needs a backup on disk, which these worlds never have: settings-backups.test.mjs presses it
  'backup-now': 'tracker', 'backup-weekly': 'tracker', 'backup-show': null, 'backup-place': null, 'restore-stop': null, 'backup-restore': null, 'backup-delete': null, 'kept-remove': null, 'kept-show': null, 'backup-recheck': null, 'check-run': null,
  'update-connect': 'zip', 'update-check': 'tracker', 'update-now': 'update', 'update-undo': 'updated', 'update-later': 'update', 'update-skip': 'update',
  'claude-check': 'tracker', 'getting-ready-show': 'tracker', 'design-set': 'tracker', 'look-set': 'tracker',
  // only the new look draws it, and only after an update from before 0.1.0: look-notice.test.mjs presses it
  'look-notice-seen': null,
  // no page draws them while Codex is not in the registry, and both answer Not found: codex-signin.test.mjs presses them
  'codex-signin-start': null, 'codex-signin-cancel': null,
  // no page draws them while Copilot is not in the registry, and all answer Not found: copilot-signin.test.mjs presses them
  'copilot-signin-start': null, 'copilot-signin-cancel': null, 'copilot-sign-out': null, 'copilot-check': null,
  // the same for the choice of AI and the Codex test: codex-settings.test.mjs presses them
  'ai-set': null, 'ai-reset': null, 'codex-check': null,
  // on /settings/ollama: ollama-settings.test.mjs presses them
  'ollama-look': null, 'ollama-check': null,
  'signin-start': 'runs', 'signin-cancel': 'signingIn', 'signin-retry': 'signedIn', 'setup-start': 'tracker', 'cover-pdf': 'runs', 'cover-pdf-confirmed': 'runs',
};
const DRAFT_TABLE = { 'cv-studio': 'tracker', shortlist: 'tracker', assistant: 'runs', 'apply-helper': 'runs' };
// run-start kinds that have a button
const RUNS = {
  'cv-ingest': 'tracker', 'project-read': 'tracker', 'scheduled-run': 'tracker', 'scheduled-due': 'tracker', 'scan-free': 'tracker', 'scan-companies': 'tracker', 'ai-search': 'tracker',
  'company-ideas': 'tracker', 'pitch-research': 'tracker', 'pitch-write': 'runs', 'training-check': 'tracker', 'search-advice': 'tracker', 'profile-update': 'tracker',
  'cv-rewrite': 'tracker', assistant: 'tracker', 'apply-read': 'runs', 'apply-prefill': 'runs', 'apply-fill': 'runs', 'apply-drive': 'runs', 'portal-check': 'tracker', 'portal-find': 'tracker',
};
// run kinds with no run-start button of their own, and what starts them
const NO_BUTTON = {
  evaluate: 'ai-evaluate', pdf: 'ai-pdf', cover: 'ai-cover', research: 'ai-research', 'offer-help': 'ai-offer and /claude/offer',
  'interview-prep': '/claude/prep', 'outreach-draft': '/claude/message', 'employer-check': 'paste-jobs and one click', 'claude-check': 'claude-check', 'codex-check': 'codex-check, only while Codex is in the registry', 'ollama-look': 'ollama-look', 'ollama-check': 'ollama-check',
  'setup-claude': 'setup-start', 'setup-browser': 'setup-start', 'setup-schedule': 'setup-start', 'setup-schedule-remove': 'setup-start',
  'reminder-draft': '/tasks/ask', 'interview-draft': '/tasks/ask', 'morning-brief': '/tasks/today', 'notes-transcribe': 'Notes tab', 'notes-summary': 'Notes tab', 'notes-ask': '/tasks/ask', 'notes-sum': 'Notes tab',
  'letter-read': 'Letters tab', 'letter-ask': '/tasks/ask', 'people-ask': '/tasks/ask', 'learn-ask': '/tasks/ask', 'expense-ask': '/tasks/ask',
  'speak-transcribe': 'Speak button', 'form-fill': 'Speak button',
  restore: 'care-wiring restore(), for the Backups page',
};
// run kinds started by an action of their own (the action must be in ACTIONS with a place); a backup also runs weekly
const BY_ACTION = { backup: 'backup-now' };
const POSTS = {
  'tasks:ask': 'tracker', 'tasks:today': 'tracker', 'tasks:cancel': 'runs', 'tasks:retry': 'runs', 'tasks:skip': 'runs', 'tasks:apply': 'runs', 'tasks:answer': 'runs', 'tasks:claude': 'runs',
  'claude:prep': 'tracker', 'claude:message': 'tracker',
  'claude:prep/save': 'runs', 'claude:prep/cancel': 'runs', 'claude:prep/retry': 'runs', 'claude:prep/stop': 'runs',
  'claude:message/save': 'runs', 'claude:message/retry': 'runs', 'claude:message/stop': 'runs',
  'claude:offer/save': 'runs', 'claude:offer/retry': 'runs', 'claude:offer/stop': 'runs',
};
const TABLE = {
  ...Object.fromEntries(Object.entries(ACTIONS).filter(([, w]) => w).map(([n, w]) => [`action:${n}`, w])),
  ...Object.fromEntries(Object.entries(DRAFT_TABLE).map(([n, w]) => [`draft:${n}`, w])),
  ...Object.fromEntries(Object.entries(RUNS).map(([n, w]) => [`run:${n}`, w])),
  ...POSTS,
};

// Anchors other pages (and alerts, reminders, the assistant) link to: path -> ids that must be there, per world.
const ANCHORS = [
  ['tracker', '/career', ['today-eval-url', 'today-eval-text']],
  ['tracker', '/career/applications/6', ['claude', 'interview-date']],
  ['tracker', '/career/applications/1', ['saved-prep', 'ats']],
  ['tracker', '/career/settings', ['profile-claude', 'personalization']],
  ['tracker', '/career', ['due', 'decide', 'interviews']],
];

const results = {};
before(async () => {
  for (const look of LOOKS) {
    const done = [];
    const names = Object.keys(WORLDS);
    while (names.length) done.push(...await Promise.all(names.splice(0, 4).map((name) => runWorld(name, look))));
    results[look] = Object.fromEntries(done.map((r) => [r.name, r]));
  }
}, { timeout: 420000 });
after(cleanupWorlds);

test('the table names every action, draft and run kind there is', () => {
  assert.deepEqual(Object.keys(ACTIONS).sort(), Object.keys(DEFINITIONS).sort(), 'an action was added or removed: give it a place in ACTIONS');
  assert.deepEqual(Object.keys(DRAFT_TABLE).sort(), Object.keys(DRAFTS).sort(), 'a draft was added or removed');
  assert.deepEqual([...Object.keys(RUNS), ...Object.keys(NO_BUTTON), ...Object.keys(BY_ACTION)].sort(), Object.keys(RUN_KINDS).sort(), 'a run kind was added or removed: does it have a button?');
  for (const action of Object.values(BY_ACTION)) assert.ok(ACTIONS[action], action);
});

for (const look of LOOKS) {
  test(`${look}: every action, draft, run button and task or helper post is reachable by following links`, () => {
    const lost = Object.entries(TABLE).filter(([key, world]) => !results[look][world].keys.has(key))
      .map(([key, world]) => {
        const elsewhere = Object.values(results[look]).find((r) => r.keys.has(key));
        return `${key} is not reachable in world "${world}"${elsewhere ? ` (only in "${elsewhere.name}")` : ' or in any other world'}`;
      });
    assert.deepEqual(lost, []);
  });

  test(`${look}: every run-start button names a kind in the table`, () => {
    const unknown = Object.values(results[look]).flatMap((r) => [...r.keys.keys()]).filter((k) => k.startsWith('run:') && !(k.slice(4) in RUNS));
    assert.deepEqual([...new Set(unknown)], []);
  });

  test(`${look}: no page on the way fails, and every world is walked to the end`, () => {
    for (const r of Object.values(results[look])) {
      assert.deepEqual(r.bad, [], r.name);
      assert.equal(r.capped, false, `${r.name}: more pages than the walk allows`);
      for (const id of r.wantLinked) assert.ok([...r.pages.keys()].some((p) => p.includes(id)), `${r.name}: no link leads to ${id}`);
    }
  });

  test(`${look}: the places other pages link to are still there`, () => {
    const lost = [];
    // every link with a #part must find that part on the page it opens
    for (const r of Object.values(results[look])) {
      for (const [url, page] of r.pages) {
        for (const href of page.links) {
          const at = href.indexOf('#');
          if (at < 0 || at === href.length - 1 || !(href.startsWith('/') || href.startsWith('?') || at === 0)) continue;
          const to = at === 0 ? url : href.startsWith('?') ? `${url.split('?')[0]}${href.slice(0, at)}` : href.slice(0, at);
          const target = r.pages.get(to);
          if (target && !target.ids.has(href.slice(at + 1))) lost.push(`${url} links to ${href}, which is not there`);
        }
      }
    }
    for (const [world, path, ids] of ANCHORS) {
      const page = results[look][world].pages.get(path);
      if (!page) { lost.push(`${path} is not reachable`); continue; }
      for (const id of ids) if (!page.ids.has(id)) lost.push(`${path}#${id} is gone`);
    }
    assert.deepEqual([...new Set(lost)].slice(0, 20), []);
  });
}

// What a look can send: per table entry the field names and the fixed choices; plus GET forms (search, filters).
const SAME_VALUE = /^(step|op|status|kind|what|on|module|dir|yes|reset)=/;
function offers(world) {
  const out = new Map();
  const put = (key, items) => { const s = out.get(key) ?? new Set(); for (const i of items) s.add(i); out.set(key, s); };
  for (const r of Object.values(world)) {
    for (const f of r.forms) {
      if (f.method === 'get') put(`search ${f.action.split(/[?#]/)[0]}`, f.fields);
      else for (const key of f.action ? keysForCompare(f) : []) put(key, [...f.fields, ...[...f.values].filter((v) => SAME_VALUE.test(v))]);
    }
    for (const p of r.pages.values()) {
      for (const href of p.links) if (/\.csv|\/pdf\//.test(href)) put('files', [href.split('?')[0]]);
    }
  }
  return out;
}
const keysForCompare = (f) => Object.keys(TABLE).filter((k) => {
  const a = f.action;
  if (k.startsWith('action:')) return a === `/career/do/${k.slice(7)}`;
  if (k.startsWith('draft:')) return a === `/career/draft/${k.slice(6)}`;
  if (k.startsWith('run:')) return a === '/career/do/run-start' && f.values.has(`kind=${k.slice(4)}`);
  if (k.startsWith('tasks:')) return a.startsWith(`/tasks/${k.slice(6)}`);
  const [, page, verb] = /^claude:(\w+)\/?(\w*)$/.exec(k);
  return verb ? new RegExp(`/applications/\\d+/${page}/[\\w-]+/${verb}$`).test(a) : a.endsWith(`/claude/${page}`);
});
const lostFields = (from, to) => [...from].flatMap(([key, set]) => [...set].filter((x) => !to.get(key)?.has(x)).map((x) => `${key}: ${x}`));

test('a second look may not lose a field, a choice, a search box or a file link', () => {
  const classic = offers(results.classic);
  assert.deepEqual(lostFields(classic, classic), []);
  for (const look of LOOKS.filter((l) => l !== 'classic')) assert.deepEqual(lostFields(classic, offers(results[look])), [], `lost in ${look}`);
  // the comparison itself notices a lost field
  const less = new Map([...classic].map(([k, v]) => [k, new Set(k === 'action:followup-log' ? [...v].slice(1) : v)]));
  assert.equal(lostFields(classic, less).length, 1);
});

test('one-click-start has no form of its own: pasting one job link starts it', async () => {
  const base = mkdtempSync(join(tmpdir(), 'lo-reach-oc-'));
  const dataDir = join(base, 'data');
  const rootDir = join(base, 'root');
  mkdirSync(rootDir, { recursive: true });
  writeFiles(dataDir, baseFiles());
  const app = await startApp({ dataDir, rootDir, csrfToken: TOKEN, runs: fakeRuns(dataDir), designRun: fakeDesign(), claudeReady: () => true });
  try {
    const made = await post(app.port, '/career/do/paste-jobs', { text: 'https://jobs.example.com/acme/new-1', back: '/career' });
    assert.equal(made.status, 303, made.body);
    const page = await get(app.port, made.to);
    assert.match(page.body, /Yes, do it/);
    assert.match(page.body, /jobs\.example\.com/);
  } finally {
    await app.close();
    rmSync(base, { recursive: true, force: true });
  }
});
