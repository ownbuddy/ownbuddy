// The real connection against the made-up program (specs/iphone.md, design of task 12, A and C). Nothing of the real
// Tailscale is run or looked at: while tests run, only a program in the temp folder counts.
import './guard-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createTailscale, LIMITS, PROGRAM } from '../src/phone/tailscale.mjs';
import { HOST, LOGIN, OFF, ON, SERVE_STATUS, STATUS, makeTailscale, shared } from './fake-tailscale.mjs';

const ORIGIN = `https://${HOST}`;
const NEW_HOST = 'new-name.made-up.ts.net';
const owner = { 'tailscale-user-login': LOGIN };
const made = (t, switches, options) => {
  const fake = makeTailscale(t, switches);
  const connection = createTailscale({ path: fake.path, ...options });
  return { fake, connection, said: () => fake.calls().map((c) => c.argv) };
};
const changed = (fake) => fake.calls().filter((c) => c.kind === 'on' || c.kind === 'off');

test('the program, its time limits and its name', () => {
  assert.equal(PROGRAM, '/Applications/Tailscale.app/Contents/MacOS/Tailscale');
  assert.deepEqual(LIMITS, { status: 4000, serve: 4000, on: 20000, off: 10000 });
});

test('turn on, check and close run exactly the four commands, in a small environment', async (t) => {
  const { fake, connection, said } = made(t);
  assert.equal(connection.id, 'tailscale');
  assert.equal(connection.publishesName, true);
  assert.deepEqual(await connection.check(), { ok: true, origin: ORIGIN });
  assert.deepEqual(said(), [STATUS, SERVE_STATUS]);
  assert.deepEqual(await connection.open(3101), { ok: true, origin: ORIGIN });
  assert.deepEqual(await connection.check(3101), { ok: true, origin: ORIGIN, at: 3101 });
  assert.deepEqual(await connection.close(3101), { ok: true });
  assert.deepEqual(fake.serve(), {});
  assert.deepEqual(said().slice(2), [STATUS, SERVE_STATUS, ON(3101), SERVE_STATUS, STATUS, SERVE_STATUS, STATUS, SERVE_STATUS, OFF, SERVE_STATUS]);
  for (const { env } of fake.calls()) {
    assert.deepEqual(Object.keys(env).filter((k) => !k.startsWith('__')).sort(), ['HOME', 'LANG', 'PATH', 'TAILSCALE_BE_CLI', 'TMPDIR', 'USER']);
    assert.equal(env.PATH, '/usr/bin:/bin');
  }
});

test('every switch gives its code, and nothing is changed', async (t) => {
  const rows = [
    [{ down: true }, 'off'], [{ notJson: true }, 'off'], [{ huge: true }, 'off'], [{ state: 'Stopped' }, 'off'],
    [{ state: 'NeedsLogin' }, 'signed-out'], [{ version: '1.20.0' }, 'old'], [{ tags: ['tag:server'] }, 'failed'],
    [{ https: false }, 'no-certificate'], [{ serve: { ...shared(3101), AllowFunnel: { [`${HOST}:443`]: true } } }, 'public'],
    [{ serve: { TCP: { 22: { TCPForward: '127.0.0.1:22' } } } }, 'other'],
  ];
  for (const [switches, code] of rows) {
    const { fake, connection } = made(t, switches);
    for (const answer of [await connection.check(), await connection.open(3101, 3101)]) {
      assert.equal(answer.ok, false, JSON.stringify(switches));
      assert.equal(answer.code, code, JSON.stringify(switches));
      assert.equal(answer.origin, code === 'no-certificate' ? ORIGIN : undefined);
    }
    assert.equal(connection.accepts(owner), false);
    assert.deepEqual(changed(fake), [], JSON.stringify(switches));
  }
});

test('no program, or no real program at that path: missing, and closing is done', async (t) => {
  const fake = makeTailscale(t);
  const link = join(fake.dir, 'link');
  symlinkSync(fake.path, link);
  // /bin/echo is outside the temp folder: while tests run it does not count, as the real program does not.
  for (const path of [join(fake.dir, 'nothing'), link, fake.dir, '/bin/echo']) {
    const connection = createTailscale({ path });
    assert.deepEqual(await connection.check(), { ok: false, code: 'missing' }, path);
    assert.deepEqual(await connection.open(3101), { ok: false, code: 'missing' }, path);
    assert.deepEqual(await connection.close(3101), { ok: true }, path);
  }
  chmodSync(fake.path, 0o644);
  assert.equal((await createTailscale({ path: fake.path }).check()).code, 'missing');
  assert.deepEqual(fake.calls(), []);
});

test('a slow program ends in time', async (t) => {
  const quick = { status: 300, serve: 300, on: 300, off: 300 };
  const { connection } = made(t, { slow: true }, { limits: quick });
  const started = Date.now();
  assert.deepEqual(await connection.check(3101), { ok: false, code: 'off' });
  assert.deepEqual(await connection.close(3101), { ok: false, code: 'off' });
  assert.ok(Date.now() - started < 5000);
});

test('something else served is never changed', async (t) => {
  const more = shared(3101);
  more.Web[`${HOST}:443`].Handlers['/files'] = { Path: '/tmp/x' };
  for (const serve of [{ TCP: { 8443: { HTTPS: true } } }, more]) {
    const { fake, connection } = made(t, { serve });
    assert.equal((await connection.check()).code, 'other');
    assert.equal((await connection.open(3101)).code, 'other');
    assert.deepEqual(changed(fake), []);
    assert.deepEqual(fake.serve(), serve);
  }
});

test('our own entry is taken away even when something else was added; the rest stays', async (t) => {
  const more = shared(3101);
  more.Web[`${HOST}:443`].Handlers['/files'] = { Path: '/tmp/x' };
  const { fake, connection } = made(t, { serve: more });
  assert.deepEqual(await connection.close(3101), { ok: true });
  assert.deepEqual(Object.keys(fake.serve().Web[`${HOST}:443`].Handlers), ['/files']);
});

test('close runs nothing when our entry is not at that port, and says when it stays', async (t) => {
  const { fake, connection } = made(t, { serve: shared(3105) });
  assert.deepEqual(await connection.close(3101), { ok: true });
  assert.deepEqual(changed(fake), []);
  fake.set({ noopOff: true });
  assert.deepEqual(await connection.close(3105), { ok: false, code: 'failed' });
  fake.set({ down: true });
  assert.deepEqual(await connection.close(3105), { ok: false, code: 'off' });
});

test('open only over nothing, our own entry at port or was, or an old name at was', async (t) => {
  const cases = [
    [shared(3101), 3101, undefined, true], [shared(3102), 3101, 3102, true], [shared(3102), 3101, undefined, false], [shared(3102), 3101, 3103, false],
    [shared(3102, NEW_HOST), 3101, 3102, true], [shared(3101, NEW_HOST), 3101, undefined, true], [shared(3102, NEW_HOST), 3101, undefined, false], [shared(3102, NEW_HOST), 3101, 3103, false],
  ];
  for (const [serve, port, was, ok] of cases) {
    const { fake, connection } = made(t, { serve });
    assert.equal((await connection.open(port, was)).ok, ok, JSON.stringify([serve, port, was]));
    assert.equal(changed(fake).length, ok ? 1 : 0);
  }
});

test('an entry under an old name that is not exactly ours is refused, also at port', async (t) => {
  const path = shared(3101, NEW_HOST);
  path.Web[`${NEW_HOST}:443`].Handlers['/files'] = { Path: '/tmp/x' };
  const target = shared(3101, NEW_HOST);
  target.Web[`${NEW_HOST}:443`].Handlers['/'] = { Proxy: 'http://localhost:3101' };
  for (const serve of [path, target, shared(3100, NEW_HOST)]) {
    const { fake, connection } = made(t, { serve });
    assert.equal((await connection.open(3101)).code, 'other', JSON.stringify(serve));
    assert.deepEqual(changed(fake), []);
  }
});

test('after a rename the new name is opened beside the old entry, and stays good', async (t) => {
  const { fake, connection } = made(t);
  await connection.open(3101);
  fake.set({ host: NEW_HOST });
  assert.deepEqual(await connection.check(3101), { ok: false, code: 'failed', origin: `https://${NEW_HOST}` });
  assert.deepEqual(await connection.open(3101, 3101), { ok: true, origin: `https://${NEW_HOST}` });
  assert.deepEqual(await connection.check(3101), { ok: true, origin: `https://${NEW_HOST}`, at: 3101 });
  assert.deepEqual(await connection.close(3101), { ok: true });
  assert.deepEqual(Object.keys(fake.serve().Web), [`${HOST}:443`]); // the program keeps it; it answers nobody
});

test('not as asked after On: taken back, and said when it is still there', async (t) => {
  const noop = made(t, { noopOn: true });
  assert.deepEqual(await noop.connection.open(3101), { ok: false, code: 'failed' });
  assert.deepEqual(noop.said(), [STATUS, SERVE_STATUS, ON(3101), SERVE_STATUS, OFF, SERVE_STATUS]);
  const stuck = made(t, { serve: shared(3102), noopOn: true, noopOff: true });
  assert.deepEqual(await stuck.connection.open(3101, 3102), { ok: false, code: 'failed', left: 3102 }); // the port it still points at
  const deaf = made(t, { deaf: true });
  assert.deepEqual(await deaf.connection.open(3101), { ok: false, code: 'failed', left: 'unknown' });
  assert.equal(deaf.connection.accepts(owner), false);
});

test('only the ports of the door are ever used', async (t) => {
  const { fake, connection } = made(t);
  for (const port of [3100, 3121, 80, '3101', 3101.5, '3101 off', null]) {
    assert.equal((await connection.open(port)).ok, false);
    assert.equal((await connection.check(port)).ok, false);
    assert.equal((await connection.close(port)).ok, false);
  }
  assert.deepEqual(fake.calls(), []);
});

test('accepts: only the owner\'s login, and only after a good check', async (t) => {
  const { fake, connection } = made(t);
  assert.equal(connection.accepts(owner), false, 'before the first check');
  assert.equal(connection.accepts({}), false);
  await connection.check();
  assert.equal(connection.accepts(owner), true);
  const forged = [{}, { 'tailscale-user-login': '' }, { 'tailscale-user-login': `${LOGIN}, ${LOGIN}` }, { 'tailscale-user-login': [LOGIN] },
    { 'tailscale-user-login': 'other@example.com' }, { 'tailscale-user-login': LOGIN.toUpperCase() }, { 'tailscale-user-login': `${LOGIN} ` },
    { tailscale_user_login: LOGIN }];
  for (const headers of forged) assert.equal(connection.accepts(headers), false, JSON.stringify(headers));
  for (const bad of [{ down: true }, { state: 'NeedsLogin' }, { https: false }]) {
    fake.set(bad);
    await connection.check();
    assert.equal(connection.accepts(owner), false, JSON.stringify(bad));
    fake.set({ down: false, state: 'Running', https: true });
    await connection.open(3101);
    assert.equal(connection.accepts(owner), true);
  }
  fake.set({ login: 'second@example.com' });
  await connection.check(3101);
  assert.equal(connection.accepts(owner), false, 'the login is read again at each check');
  assert.equal(connection.accepts({ 'tailscale-user-login': 'second@example.com' }), true);
});

test('nothing is logged, and nothing the program wrote comes back', async (t) => {
  const heard = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, name, (...a) => heard.push(a));
  const answers = [];
  for (const switches of [{ down: true }, { notJson: true }, { huge: true }, { https: false }]) {
    const { connection } = made(t, switches);
    answers.push(await connection.check(), await connection.open(3101), await connection.close(3101));
  }
  assert.deepEqual(heard, []);
  assert.doesNotMatch(JSON.stringify(answers), /secret|login\.example|owner@/);
});

test('open refuses before On when the name is not the agreed one', async (t) => {
  const { fake, connection } = made(t);
  await connection.check();
  assert.deepEqual(await connection.open(3101, undefined, `https://${NEW_HOST}`), { ok: false, code: 'renamed', origin: ORIGIN });
  assert.deepEqual(changed(fake), []);
  assert.equal(connection.accepts(owner), false);
  assert.deepEqual(await connection.open(3101, undefined, ORIGIN), { ok: true, origin: ORIGIN });
});

test('accepts ends by itself when the last good check is too old, also with a clock set back', async (t) => {
  let at = Date.parse('2026-12-28T10:00:00Z');
  const { connection } = made(t, {}, { now: () => at });
  await connection.check();
  at += 11 * 60000 - 1;
  assert.equal(connection.accepts(owner), true);
  at += 2;
  assert.equal(connection.accepts(owner), false);
  await connection.check();
  assert.equal(connection.accepts(owner), true);
  at -= 60 * 60000;
  assert.equal(connection.accepts(owner), false);
});

test('a check that breaks leaves nobody accepted', async (t) => {
  let broken = false;
  const limits = { ...LIMITS, get status() { if (broken) throw new Error('made up'); return LIMITS.status; } };
  const { connection } = made(t, {}, { limits });
  await connection.check();
  broken = true;
  await assert.rejects(connection.check());
  assert.equal(connection.accepts(owner), false);
});

test('open also takes over our entry at any of the earlier ports it is given', async (t) => {
  for (const serve of [shared(3103), shared(3103, NEW_HOST)]) {
    const { connection } = made(t, { serve });
    assert.equal((await connection.open(3101, [3102, 3103])).ok, true);
  }
  const { connection } = made(t, { serve: shared(3104) });
  assert.equal((await connection.open(3101, [3102, 3103])).ok, false);
});
