// The made-up Mac of mac-app.test.mjs: its own app folder, settings and maker, all inside the temporary folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { makeTemp, writeFiles, startApp } from './helpers.mjs';
import { places, sourceStamp } from '../../scripts/mac-app/place.mjs';

// Like get of helpers.mjs, but with headers of its own.
export const get = (port, path, { method = 'GET', headers = {} } = {}) => new Promise((ok, fail) => {
  const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (c) => (body += c));
    res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on('error', fail);
  req.end();
});

// A made-up Mac: its own copy folder and app folder, and a maker that answers what the test says.
export async function mac({ data = { 'reminders.md': '# Reminders\n' }, answer = async () => ({ ok: true, reason: '' }), platform = 'darwin', env = {}, look, runs } = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, data);
  const home = join(t.base, 'mac');
  mkdirSync(home);
  const fullEnv = { OWNBUDDY_MAC_APP_DIR: home, ...env };
  const where = places(fullEnv);
  const world = { t, where, words: [], answer };
  world.app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, ...(look ? { look } : {}), ...(runs ? { runs } : {}), macApp: { platform, env: fullEnv, maker: (word) => { world.words.push(word); return world.answer(word); } } });
  // Puts an app there, as the maker would: ours and current unless said otherwise.
  world.put = ({ stamp = sourceStamp({ test: true }), id = where.bundleId, folder = t.rootDir } = {}) => {
    const contents = join(where.app, 'Contents');
    mkdirSync(contents, { recursive: true });
    writeFileSync(join(contents, 'Info.plist'), `<key>CFBundleIdentifier</key>\n<string>${id}</string>\n<key>OwnbuddyStamp</key>\n<string>${stamp}</string>\n`);
    mkdirSync(dirname(where.config), { recursive: true });
    writeFileSync(where.config, JSON.stringify({ v: 1, folder }));
  };
  world.page = async (path = '/settings', headers = {}) => (await get(world.app.port, path, { headers })).body;
  world.card = async (path, headers) => /<section class="card" id="mac-app">[\s\S]*?<\/section>/.exec(await world.page(path, headers))?.[0] ?? '';
  world.press = async (name, { agent, token = true } = {}) => {
    const first = await get(world.app.port, '/settings');
    const cookie = String(first.headers['set-cookie']).split(';')[0];
    const csrf = cookie.split('=')[1];
    const body = token ? `csrf=${csrf}` : 'csrf=wrong';
    return new Promise((ok, fail) => {
      const req = request({ host: '127.0.0.1', port: world.app.port, method: 'POST', path: `/career/do/${name}`, headers: { Origin: `http://127.0.0.1:${world.app.port}`, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), ...(agent ? { 'User-Agent': agent } : {}) } }, (res) => { res.resume(); res.on('end', () => ok({ status: res.statusCode, location: res.headers.location })); });
      req.on('error', fail);
      req.end(body);
    });
  };
  world.close = async () => { await world.app.close(); t.cleanup(); };
  return world;
}
