// What a paired phone reads: no dead end and nothing that means "this phone" when the Mac is meant (QA, 28 December:
// bugs 1 to 5 and the sentences after them). Real pages, marked as the door marks them; no door is opened.
import './guard-env.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';
import { ALL_ON, MODULE_KEYS, setModule } from '../src/modules.mjs';
import { markPhone, fromPhone } from '../src/phone/request.mjs';
import { forPhone } from '../src/phone/draw.mjs';
import { here } from '../src/phone/words.mjs';
import { failedBox } from '../src/pages/codex-failed.mjs';
import { signInBox } from '../src/pages/sign-in-box.mjs';
import { SIGNED_OUT as CODEX_OUT, API_KEY } from '../src/run/providers/codex.mjs';
import { actions as AI } from '../src/actions/ai-app.mjs';
import { NOTE_ACTIONS as NOTES } from '../src/actions/notes.mjs';
import { actions } from '../src/actions/paste-jobs.mjs';
import * as COPILOT from '../src/run/providers/copilot-words.mjs';
import { createPasteStore } from '../src/data/paste-store.mjs';
import { makeTemp, writeFiles, get } from './helpers.mjs';
import { WORLDS, copyJobSearch, TOKEN, fakeRuns, fakeDesign, cleanupWorlds } from './reach-world.mjs';

after(cleanupWorlds);

const FILES = {
  'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat |\n|---|---|---|---|---|---|---|---|\n| 2026-12-20 | Water the plants | other | manual | open |  | water-the-plants | none |\n\n## Done\n\n| Due | What | Module | Done on | Note | Id |\n|---|---|---|---|---|---|\n',
  'notes/index.md': '| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Sample shop | A sample online shop | sample-shop | 2026-12-07 | | Discussing |\n',
  'notes/sample-shop/notes.md': '# Sample shop\n\n## Where it stands\nRuns.\n\n## Open points\n- Fix or rebuild?\n\n## Notes\n### 2026-12-07: Rebuild?\nThe theme is old.\n',
};

// The same app twice, as the Mac sees it and as a paired phone does.
async function both(t, { look = 'route', seed } = {}) {
  const temp = makeTemp();
  mkdirSync(join(temp.rootDir, 'project'), { recursive: true });
  copyJobSearch(temp.rootDir);
  WORLDS.tracker(temp.dataDir);
  writeFiles(temp.dataDir, FILES);
  for (const key of MODULE_KEYS) setModule(temp.dataDir, key, true); // the calendar pages read this from disk
  seed?.(temp.dataDir);
  const app = createApp({
    dataDir: temp.dataDir, rootDir: temp.rootDir, today: '2026-12-09', csrfToken: TOKEN, look, modules: ALL_ON, runs: fakeRuns(temp.dataDir, []),
    designRun: fakeDesign(), claudeReady: () => true, claudeFind: { claudePath: join(temp.dataDir, 'no-claude'), platform: 'darwin' },
  });
  const listen = async (handler) => {
    const server = createServer(handler);
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return server.address().port;
  };
  const mac = await listen(app);
  const phone = await listen((req, res) => { markPhone(req, { origin: 'https://made-up-mac.example', csrf: 'f'.repeat(64), runKind: () => null, plan: () => null, refused: () => false }); fromPhone.run(true, app, req, res); });
  t.after(() => { app.close(); temp.cleanup(); });
  return { macPort: mac, mac: async (p) => (await get(mac, p)).body, phone: async (p) => (await get(phone, p)).body };
}

const main = (body) => body.slice(body.indexOf('id="main"'), body.indexOf('</main>'));
const seen = (body) => body.replace(/<(script|textarea)\b[\s\S]*?<\/\1>/g, ' ');
const HERE = /this (?:computer|Mac)\b/;

test('bug 1: the saved calendar page gives a phone only the iPhone steps', async (t) => {
  const s = await both(t);
  const id = 'water-the-plants';
  const check = await s.mac(`/reminders/${id}/calendar`);
  const body = new URLSearchParams({ csrf: TOKEN, seen: /name="seen" value="([^"]*)"/.exec(check)[1] }).toString();
  const to = await new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: s.macPort, path: `/reminders/${id}/calendar`, method: 'POST', agent: false, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${s.macPort}`, cookie: `lo_csrf=${TOKEN}` } }, (res) => { res.resume(); ok(res.headers.location); });
    req.on('error', fail);
    req.end(body);
  });
  const phone = main(await s.phone(to));
  assert.match(phone, /tap the file in your downloads, or press Open\. Pick a calendar, then press Add\./);
  assert.doesNotMatch(phone, /[Dd]ouble-click|Google Calendar|Outlook|AirDrop/);
  assert.equal(phone.split('<details').length, 2);
  assert.match(main(await s.mac(to)), /Double-click the file/);
});

test('bug 2: Draft form answers on a phone says Do this on your Mac and offers no dead end', async (t) => {
  const s = await both(t);
  const body = main(await s.phone('/career/apply-helper?url=https%3A%2F%2Fjobs.example.com%2Fa%2F1'));
  assert.match(body, /Do this on your Mac\./);
  assert.doesNotMatch(body, /Chrome|Read the form first|Save your answers first|action="\/career\/do\/run-start"/);
});

test('bug 3: the bottom bar marks Job hunt on every Job hunt page of a phone', async (t) => {
  for (const look of ['classic', 'route']) {
    const s = await both(t, { look });
    for (const path of ['/career', '/career/applications', '/career/applications/1', '/career/scan', '/career/cv', '/career/analytics']) {
      const bar = /<nav class="(?:rt-bottom|bottombar)"[^>]*>([\s\S]*?)<\/nav>/.exec(await s.phone(path))[1];
      const marked = bar.split('</a>').filter((a) => a.includes('aria-current')).map((a) => a.replace(/<svg[\s\S]*?<\/svg>|<[^>]*>/g, '').trim());
      assert.deepEqual(marked, ['Job hunt'], `${look} ${path}`);
    }
  }
});

test('bug 4: one job is said as one', async (t) => {
  const s = await both(t, {
    seed: (dataDir) => createPasteStore({ stateDir: join(dataDir, 'ui-state') }).create({ status: 'review', total: 1, items: [{ i: 0, title: 'Engineer', company: 'Pasteco', url: 'https://jobs.example.com/p/9', link: 'found', score: 'done', value: 4.1, selected: true }] }),
  });
  const home = await s.phone('/career');
  assert.match(home, /Your pasted list of 1 job</);
  const ctx = { dataDir: makeTemp().dataDir, today: '2026-12-09', phone: true };
  const { args } = actions['paste-jobs'].validate(new URLSearchParams({ text: 'https://jobs.example.com/a/1' }), ctx);
  const rows = actions['paste-jobs'].plan(args, ctx).rows.join('\n');
  assert.match(rows, /For the 1 new job:/);
  assert.doesNotMatch(rows, /1 new jobs/);
});

test('bug 5: Automatic searches on a phone names no button that is not there', async (t) => {
  const s = await both(t);
  const body = main(await s.phone('/career/scan?tab=scheduled'));
  assert.match(body, /Automatic searches run on your Mac\./);
  assert.doesNotMatch(body, /Run Now/);
  assert.match(main(await s.mac('/career/scan?tab=scheduled')), /The schedule is/);
});

test('the sentences on Speak, Notes, Documents, Expenses and CV designs say your Mac on a phone', async (t) => {
  const s = await both(t);
  const pages = {
    '/letters': 'The file goes to your Mac and is kept there.',
    '/expenses/import': 'The file goes to your Mac and is kept there.',
    '/notes/sample-shop': 'The real transcript is made later on your Mac.',
    '/notes/sample-shop/handover': 'On your Mac, open a new Claude session',
    '/career/design': 'save it in your data folder on your Mac,',
    '/reminders': 'The sound goes to your Mac',
  };
  for (const [path, words] of Object.entries(pages)) {
    const body = seen(await s.phone(path));
    assert.ok(body.includes(words), `${path}: ${words}`);
    assert.doesNotMatch(main(body), /(?:stays|kept|transcript is made later|microphone)[^.<]*this (?:computer|Mac)|this computer's microphone/, path);
  }
});

const onPhone = (work) => fromPhone.run(true, work);

test('the Ollama and Copilot sentences say your Mac, and lead to no Mac only page', () => onPhone(() => {
  for (const words of [COPILOT.NO_SPACE, COPILOT.MISSING, COPILOT.CANNOT_LOCK, COPILOT.SIGNED_OUT, COPILOT.REJECTED]) {
    const said = here(words);
    assert.match(said, /your Mac/, words);
    assert.doesNotMatch(said, HERE, words);
  }
  const draw = (run, signIn) => forPhone(`<main>${failedBox({ csrf: TOKEN, signIn }, run).__html}</main>`, { url: '/letters', runKind: () => 'letter-read', plan: () => null });
  const run = (ai, error) => ({ id: '20261209-100000-0a1b2c3d', kind: 'letter-read', ai, status: 'failed', error, params: {} });
  const pages = [
    draw(run('ollama', 'No Ollama model is chosen, so nothing was sent. Open Settings, AI, and set up Ollama.')),
    draw(run('copilot', COPILOT.SIGNED_OUT)),
    draw(run('copilot', COPILOT.SIGNED_OUT), { get: () => ({ phase: 'waiting', ai: 'copilot' }) }),
  ];
  for (const body of pages) assert.doesNotMatch(body, /href="\/(?:settings|sign-in)|signin-start/);
  assert.match(pages[0], /On your Mac, open Settings, AI, and set up Ollama\./);
  assert.match(pages[1], /sign in again on your Mac\./);
}));

test('a sign in box on a phone says to sign in on the Mac, with no button', () => onPhone(() => {
  const run = (ai, error) => ({ id: '20261209-100000-0a1b2c3d', kind: 'research', ai, status: 'failed', error, params: {} });
  for (const [ai, error, words] of [
    ['claude', 'Invalid API key · Please run /login', 'Claude is not signed in. Sign in on your Mac, then try again.'],
    ['codex', CODEX_OUT, 'on your Mac'],
    ['codex', API_KEY, 'on your Mac'],
    ['copilot', COPILOT.SIGNED_OUT, 'sign in again on your Mac.'],
  ]) {
    for (const box of [signInBox, failedBox]) {
      const body = forPhone(`<main>${box({ csrf: TOKEN }, run(ai, error)).__html}</main>`, { url: '/career', runKind: () => 'research', plan: () => null });
      assert.ok(body.includes(words), `${ai}: ${body}`);
      assert.doesNotMatch(body, /Press Sign in|signin-start|href="\/sign-in/);
    }
  }
}));

// Sentences of the app that a phone meets on a confirm page, a check page, a delete page and under Speak.
test('confirm, calendar, delete, paste and voice sentences say your Mac on a phone', async (t) => {
  const s = await both(t);
  const calendar = main(await s.phone('/reminders/water-the-plants/calendar'));
  assert.doesNotMatch(calendar, HERE);
  const temp = makeTemp();
  WORLDS.tracker(temp.dataDir);
  const ctx = { dataDir: temp.dataDir, today: '2026-12-09', phone: true };
  const pdf = AI['ai-pdf'].validate(new URLSearchParams({ n: '1' }), ctx).args;
  const said = () => [
    AI['ai-pdf'].plan(pdf, ctx).warning,
    AI['ai-research'].plan({ target: 'https://example.com/p' }, ctx).warning,
    NOTES['entry-delete'].plan({ name: 'Sample shop', title: 'Call', folder: 'sample-shop', id: 'x' }, ctx).rows.join(' '),
    here('Voice does not work on this Mac yet. Typing works everywhere.'),
    here('Read on this computer, without Claude.'),
  ];
  for (const words of onPhone(said)) { assert.match(words, /your Mac/); assert.doesNotMatch(words, HERE); }
  for (const words of said()) assert.match(words, HERE); // the Mac's own words are as they were
});

test('what the person typed or saved is never changed on a phone', async (t) => {
  const OWN = 'It stays on this computer. Sign in yourself in the window that opens.';
  const s = await both(t, {
    seed: (dataDir) => writeFiles(dataDir, { 'notes/sample-shop/notes.md': `# Sample shop\n\n## Where it stands\n${OWN}\n\n## Open points\n- ${OWN}\n\n## Notes\n### 2026-12-07: The file is kept on this computer.\n${OWN}\n` }),
  });
  const entry = /\/notes\/sample-shop\/2026-12-07-[a-z0-9-]+/.exec(await s.mac('/notes/sample-shop'))?.[0];
  for (const path of ['/notes/sample-shop', entry, '/notes/sample-shop/handover'].filter(Boolean)) {
    const [mac, phone] = [main(await s.mac(path)), main(await s.phone(path))];
    const count = (body) => body.split(OWN).length - 1;
    assert.ok(count(mac) > 0, path);
    assert.equal(count(phone), count(mac), path);
  }
});

test('no page a phone opens says this computer or this Mac', async (t) => {
  const s = await both(t);
  for (const path of ['/', '/reminders', '/notes', '/notes/sample-shop', '/notes/sample-shop/handover', '/letters', '/expenses/import', '/tasks',
    '/career', '/career/applications/1', '/career/assistant', '/career/analytics?view=advice', '/career/settings', '/career/design', '/career/scan?tab=scheduled']) {
    assert.doesNotMatch(main(seen(await s.phone(path))), HERE, path);
  }
});
