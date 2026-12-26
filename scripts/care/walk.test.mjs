import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { walk } from './walk.mjs';
import { world, put, fakeFs, fault } from './helpers.mjs';

const all = async (dir, o) => { const out = []; for await (const x of walk(dir, o)) out.push(x); return out; };
const paths = (items, type) => items.filter((x) => x.type === type).map((x) => x.rel);

test('files, empty folders, links, pipes, sockets and left out parts', async (t) => {
  const { base, data } = world(t, {
    'notes/a.md': 'x', 'talk.key': 'PK\u0003\u0004 a presentation', 'secret.key': '-----BEGIN MADE UP-----', '.env': 'X=placeholder',
    'ui-state/runs/done/meta.json': '{"status":"done"}', 'ui-state/runs/now/meta.json': '{"status":"running"}', 'ui-state/runs/now/out.log': 'x',
    'code/.git/config': 'x',
  });
  mkdirSync(join(data, 'empty'));
  put(base, 'outside/private.md');
  symlinkSync(join(base, 'outside'), join(data, 'dirlink'));
  symlinkSync(join(base, 'outside', 'private.md'), join(data, 'filelink'));
  execFileSync('mkfifo', [join(data, 'pipe')]);
  const server = createServer();
  await new Promise((done) => server.listen(join(data, 's'), done));
  t.after(() => server.close());
  const items = await all(data);
  assert.deepEqual(paths(items, 'file').sort(), ['notes/a.md', 'talk.key', 'ui-state/runs/done/meta.json']);
  assert.deepEqual(paths(items, 'folder').sort(), ['code', 'empty']);
  assert.equal(items.filter((x) => x.type === 'link').length, 2);
  assert.equal(items.filter((x) => x.type === 'git').length, 1);
  assert.deepEqual(paths(items, 'problem'), []);
});

test('unreadable folder and file, a vanished file, a name that is not UTF-8, another disk', async (t) => {
  const { data } = world(t, { 'a/x.md': 'x', 'b.md': 'x', 'c.pem': 'x', 'mount/y.md': 'x' });
  const fs = fakeFs({
    readdir: async (real, dir, o) => {
      if (dir === join(data, 'a')) throw fault('EACCES');
      const names = await real(dir, o);
      return dir === join(data, '') ? [...names, Buffer.from([0x66, 0xff])] : names;
    },
    lstat: async (real, p, o) => {
      if (p === join(data, 'b.md')) throw fault('ENOENT');
      const st = await real(p, o);
      if (p === join(data, 'mount')) st.dev += 1n;
      return st;
    },
    open: async (real, p, ...rest) => { if (p === join(data, 'c.pem')) throw fault('EPERM'); return real(p, ...rest); },
  });
  const items = await all(data, { fs });
  assert.deepEqual(items.filter((x) => x.type === 'problem').map((x) => [x.rel, x.why]), [['a', 'unreadable'], ['b.md', 'gone'], ['c.pem', 'unreadable'], ['f\ufffd', 'name']]);
  assert.equal(items.filter((x) => x.type === 'link').length, 1);
  assert.deepEqual(paths(items, 'file'), []);
});

test('a data folder that cannot be read is an error, never an empty one', async (t) => {
  const { base, data } = world(t);
  await assert.rejects(all(join(base, 'none')), { code: 'data', message: 'data' });
  await assert.rejects(all(data, { fs: fakeFs({ readdir: async () => { throw fault('EIO'); } }) }), { code: 'data', message: 'data' });
});
