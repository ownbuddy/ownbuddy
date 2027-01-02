// The app twice, as the Mac sees it and as a paired phone does, for phone-words.test.mjs and phone-words-more.test.mjs.
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';
import { ALL_ON, MODULE_KEYS, setModule } from '../src/modules.mjs';
import { markPhone, fromPhone } from '../src/phone/request.mjs';
import { makeTemp, writeFiles, get } from './helpers.mjs';
import { WORLDS, copyJobSearch, TOKEN, fakeRuns, fakeDesign } from './reach-world.mjs';

const FILES = {
  'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat |\n|---|---|---|---|---|---|---|---|\n| 2026-12-20 | Water the plants | other | manual | open |  | water-the-plants | none |\n\n## Done\n\n| Due | What | Module | Done on | Note | Id |\n|---|---|---|---|---|---|\n',
  'notes/index.md': '| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Sample shop | A sample online shop | sample-shop | 2026-12-07 | | Discussing |\n',
  'notes/sample-shop/notes.md': '# Sample shop\n\n## Where it stands\nRuns.\n\n## Open points\n- Fix or rebuild?\n\n## Notes\n### 2026-12-07: Rebuild?\nThe theme is old.\n',
};

// The same app twice, as the Mac sees it and as a paired phone does.
export async function both(t, { look = 'route', seed } = {}) {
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

export const main = (body) => body.slice(body.indexOf('id="main"'), body.indexOf('</main>'));
export const seen = (body) => body.replace(/<(script|textarea)\b[\s\S]*?<\/\1>/g, ' ');
export const HERE = /this (?:computer|Mac)\b/;

export async function world(t, name, seed) {
  const temp = makeTemp();
  mkdirSync(join(temp.rootDir, 'project'), { recursive: true });
  copyJobSearch(temp.rootDir);
  const w = WORLDS[name](temp.dataDir) ?? {};
  const more = seed?.(temp.dataDir) ?? {};
  const app = createApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, today: '2026-12-09', csrfToken: TOKEN, look: 'route', modules: ALL_ON, designRun: fakeDesign(), claudeReady: () => true, claudeFind: { claudePath: join(temp.dataDir, 'no-claude'), platform: 'darwin' }, runs: w.runs, ...w.extra, ...more });
  const listen = async (handler) => {
    const server = createServer(handler);
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return server.address().port;
  };
  const mac = await listen(app);
  const phone = await listen((req, res) => { markPhone(req, { origin: 'https://made-up-mac.example', csrf: 'f'.repeat(64), runKind: (id) => w.runs?.get(id)?.kind ?? null, plan: () => null, refused: () => false }); fromPhone.run(true, app, req, res); });
  t.after(() => { app.close(); temp.cleanup(); });
  return { temp, mac: async (p) => (await get(mac, p)).body, phone: async (p) => (await get(phone, p)).body };
}
