// QA: Funnel (the public link) found on while phone access is on: the Mac page keeps saying so. Made-up program only.
import './guard-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/app.mjs';
import { createTailscale } from '../src/phone/tailscale.mjs';
import { HOST, makeTailscale } from './fake-tailscale.mjs';
import { makeTemp, get } from './helpers.mjs';

test('Funnel on: the page says the connection is public, also after it was opened once', { skip: process.platform === 'win32' }, async (t) => {
  const fake = makeTailscale(t);
  const temp = makeTemp();
  const app = createApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, phone: { connection: createTailscale({ path: fake.path }), firstPort: 3112 } });
  const server = createServer(app);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { app.phones.close(); app.close(); server.closeAllConnections(); server.close(); temp.cleanup(); });
  await app.phones.turnOn({ name: `https://${HOST}` });
  assert.equal(app.phones.status().on, true);
  app.phones.close();
  fake.set({ serve: { ...fake.serve(), AllowFunnel: { [`${HOST}:443`]: true } } });
  await app.phones.start();
  assert.equal(app.phones.status().problem, 'public');
  const page = await get(server.address().port, '/settings/iphone');
  assert.match(page.body, /open to the whole internet/);
});
