// Reading what the program says (specs/iphone.md, design of task 12, B). Made-up answers only: nothing is run.
import './guard-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readServe, readStatus, MINIMUM } from '../src/phone/tailscale-read.mjs';

const HOST = 'home-mac.made-up.ts.net';
const LOGIN = 'owner@example.com';
const good = () => ({
  Version: '1.106.7-t0123456-g0123456', BackendState: 'Running', CertDomains: [HOST],
  Self: { DNSName: 'Home-Mac.made-up.ts.net.', UserID: 123456 },
  User: { 123456: { LoginName: LOGIN } },
});
const status = (change) => { const s = good(); change?.(s); return readStatus(JSON.stringify(s)); };

test('status: a running, signed in Mac', () => {
  assert.deepEqual(status(), { host: HOST, login: LOGIN, https: true, version: '1.106.7' });
  assert.equal(status((s) => { s.Self.DNSName = HOST; }).host, HOST);
  assert.equal(status((s) => { s.Self.Tags = []; }).host, HOST);
  assert.equal(status((s) => { s.Self.Tags = null; }).host, HOST);
  for (const none of [null, undefined, [], ['other.made-up.ts.net']]) {
    assert.equal(status((s) => { s.CertDomains = none; }).https, false);
  }
});

// The numbers are written into the text by hand: JavaScript cannot hold them, so JSON.stringify could not write them.
const numbered = (id, users) => readStatus(JSON.stringify({ ...good(), User: users }).replace('"UserID":123456', `"UserID":${id}`));

test('status: a user number longer than JavaScript can hold is compared as written', () => {
  const [a, b] = ['9007199254740993', '9007199254740992']; // one apart, the same once read as numbers
  assert.equal(Number(a), Number(b));
  const users = { [a]: { LoginName: LOGIN }, [b]: { LoginName: 'other@example.com' } };
  assert.equal(numbered(a, users).login, LOGIN);
  assert.equal(numbered(b, users).login, 'other@example.com');
  assert.deepEqual(numbered(a, { [b]: users[b] }), { code: 'failed' });
  assert.equal(numbered('18446744073709551615', { '18446744073709551615': users[a] }).login, LOGIN);
  for (const id of [`"${a}"`, `-${a}`, `${a}.5`, '9.007199254740993e15', '1'.repeat(21)]) {
    assert.deepEqual(numbered(id, { ...users, [id.replace(/"/g, '')]: users[a] }), { code: 'failed' }, id);
  }
  // Digits inside a piece of text are left alone.
  assert.equal(status((s) => { s.Note = 'say "9007199254740993" \\ 12'; }).login, LOGIN);
});

test('status: every row that gives a code', () => {
  for (const text of [null, undefined, '', 'The app is not running', '{"BackendState":', 'x'.repeat(2 * 1024 * 1024)]) {
    assert.deepEqual(readStatus(text), { code: 'off' });
  }
  const states = { NeedsLogin: 'signed-out', NeedsMachineAuth: 'signed-out', InUseOtherUser: 'signed-out', Stopped: 'off', NoState: 'off', Starting: 'off' };
  for (const [state, code] of Object.entries(states)) assert.deepEqual(status((s) => { s.BackendState = state; delete s.Self; }), { code }, state);
  const low = `${MINIMUM[0]}.${MINIMUM[1] - 1}.9`;
  assert.deepEqual(status((s) => { s.Version = low; }), { code: 'old' });
  assert.deepEqual(status((s) => { s.Version = '0.99.0'; }), { code: 'old' });
  assert.equal(status((s) => { s.Version = MINIMUM.join('.'); }).host, HOST);
  assert.equal(status((s) => { s.Version = '2.0.0'; }).host, HOST);
});

test('status: anything missing or odd is failed, and never throws', () => {
  for (const text of ['null', '5', '"Running"', '[]', '{}']) assert.deepEqual(readStatus(text), { code: 'failed' }, text);
  const odd = [
    (s) => { s.BackendState = 'Dancing'; }, (s) => { s.BackendState = '__proto__'; }, (s) => { s.BackendState = 'toString'; }, (s) => { s.BackendState = ['Running']; },
    (s) => { delete s.Version; }, (s) => { s.Version = 180; }, (s) => { s.Version = 'newest'; },
    (s) => { delete s.Self; }, (s) => { s.Self = 'me'; }, (s) => { s.Self.Tags = ['tag:server']; }, (s) => { s.Self.Tags = 'tag:server'; }, (s) => { s.Self.Tags = {}; },
    (s) => { delete s.Self.DNSName; }, (s) => { s.Self.DNSName = 7; }, (s) => { s.Self.DNSName = 'mac.example.com.'; }, (s) => { s.Self.DNSName = 'ts.net.'; },
    (s) => { s.Self.DNSName = 'mac.ts.net.example.com'; }, (s) => { s.Self.DNSName = 'mac..ts.net'; }, (s) => { s.Self.DNSName = 'mac.made-up.ts.net..'; },
    (s) => { s.Self.DNSName = 'my mac.made-up.ts.net'; }, (s) => { s.Self.DNSName = 'mac/x.made-up.ts.net'; }, (s) => { s.Self.DNSName = '@mac.made-up.ts.net'; },
    (s) => { s.Self.DNSName = '-mac.made-up.ts.net'; }, (s) => { s.Self.DNSName = `${'a'.repeat(64)}.ts.net`; }, (s) => { s.Self.DNSName = `${'a.'.repeat(130)}ts.net`; },
    (s) => { s.Self.DNSName = '\u212A.made-up.ts.net'; }, // a letter that becomes k in lower case
    (s) => { delete s.Self.UserID; }, (s) => { s.Self.UserID = '123456'; }, (s) => { s.Self.UserID = 7; }, (s) => { s.Self.UserID = '__proto__'; },
    (s) => { delete s.User; }, (s) => { s.User = [{ LoginName: LOGIN }]; }, (s) => { s.User[123456] = null; },
    (s) => { s.User[123456].LoginName = ''; }, (s) => { s.User[123456].LoginName = 5; }, (s) => { s.User[123456].LoginName = 'a'.repeat(255); },
    (s) => { s.User[123456].LoginName = 'ownér@example.com'; }, (s) => { s.User[123456].LoginName = 'a\nb'; },
    (s) => { s.CertDomains = HOST; }, (s) => { s.CertDomains = {}; },
  ];
  for (const change of odd) assert.deepEqual(status(change), { code: 'failed' }, String(change));
});

const web = (host = HOST, port = 3101) => ({ [`${host}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } });
const ours = () => ({ TCP: { 443: { HTTPS: true } }, Web: web() });
const serve = (value) => readServe(JSON.stringify(value), HOST);
const NOTHING = { public: false, other: false };

test('serve: nothing, our own entry, and one under an old name', () => {
  for (const empty of [null, {}, { TCP: {}, Web: {} }, { TCP: null, Web: null, AllowFunnel: {}, Foreground: {} }]) assert.deepEqual(serve(empty), NOTHING, JSON.stringify(empty));
  assert.deepEqual(serve(ours()), { ...NOTHING, at: 3101, root: 3101 });
  const old = { TCP: { 443: { HTTPS: true } }, Web: web('old-name.made-up.ts.net', 3105) };
  assert.deepEqual(serve(old), { ...NOTHING, stale: 3105 });
  // After a rename the program keeps the old entry beside the new one: it answers nobody (P13).
  assert.deepEqual(serve({ ...ours(), Web: { ...web(), ...web('old-name.made-up.ts.net', 3101) } }), { ...NOTHING, at: 3101, root: 3101, stale: 3101 });
});

test('serve: public on any true Funnel value, also inside a session', () => {
  assert.deepEqual(serve({ ...ours(), AllowFunnel: { [`${HOST}:443`]: true } }), { public: true, other: false, at: 3101, root: 3101 });
  assert.equal(serve({ AllowFunnel: { 'x.made-up.ts.net:8443': true } }).public, true);
  assert.equal(serve({ Foreground: { abc: { AllowFunnel: { [`${HOST}:443`]: true } } } }).public, true);
  assert.equal(serve({ ...ours(), AllowFunnel: { [`${HOST}:443`]: false } }).public, false);
});

test('serve: anything else is other and never gives at', () => {
  const proxy = (p) => ({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: p } } } } });
  const odd = [
    { TCP: { 443: { HTTPS: true } } }, { Web: web() },
    { ...ours(), TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } } }, { ...ours(), TCP: { 443: { HTTPS: true, HTTP: true } } },
    { ...ours(), TCP: { 443: { HTTPS: 'true' } } }, { ...ours(), TCP: { 443: { TCPForward: '127.0.0.1:22' } } }, { TCP: { 22: { TCPForward: '127.0.0.1:22' } } },
    { ...ours(), Web: { ...web(), 'mac.example.com:443': web()[`${HOST}:443`] } }, { ...ours(), Web: web('mac.example.com') },
    { ...ours(), Web: { ...web(), [`${HOST}:8443`]: web()[`${HOST}:443`] } },
    { ...ours(), Web: { ...web(), 'a.made-up.ts.net:443': web('a', 3101)['a:443'], 'b.made-up.ts.net:443': web('b', 3102)['b:443'] } },
    proxy('http://127.0.0.1:3100'), proxy('http://127.0.0.1:3121'), proxy('http://127.0.0.1:03101'), proxy('http://127.0.0.1:3101/x'), proxy('https://127.0.0.1:3101'),
    proxy('http://localhost:3101'), proxy('http://192.168.0.2:3101'), proxy(3101),
    { ...ours(), Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3101', Path: '/etc' } } } } },
    { ...ours(), Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3101' } }, Extra: 1 } } },
    { ...ours(), Services: { 'svc:a': {} } }, { ...ours(), Extra: {} }, { ...ours(), Foreground: { abc: {} } },
    { TCP: [], Web: [] }, { TCP: 'x' }, { Web: 5 }, { ...ours(), Web: { [`${HOST}:443`]: null } },
  ];
  for (const value of odd) {
    const r = serve(value);
    assert.equal(r.other, true, JSON.stringify(value));
    assert.equal(r.at, undefined, JSON.stringify(value));
    assert.equal(r.stale, undefined, JSON.stringify(value));
  }
  for (const text of ['{"__proto__":{"x":1}}', '{"TCP":{"__proto__":{"HTTPS":true}}}', JSON.stringify(ours()).replace('"TCP"', '"__proto__":{},"TCP"')]) {
    const r = readServe(text, HOST);
    assert.equal(r.other, true, text);
    assert.equal(r.at, undefined, text);
  }
});

test('serve: our "/" stays known beside something else, so that it can still be closed', () => {
  const more = ours();
  more.Web[`${HOST}:443`].Handlers['/files'] = { Path: '/tmp/x' };
  assert.deepEqual(serve(more), { public: false, other: true, root: 3101 });
  assert.deepEqual(serve({ ...ours(), Extra: 1 }), { public: false, other: true, root: 3101 });
});

test('serve: what cannot be read is failed, and never throws', () => {
  for (const text of [null, undefined, '', 'no', '5', '"x"', '[]', 'true', `{"x":"${'x'.repeat(2 * 1024 * 1024)}"}`]) assert.deepEqual(readServe(text, HOST), { code: 'failed' });
  for (const value of [{ AllowFunnel: 'yes' }, { AllowFunnel: [true] }, { AllowFunnel: { a: 'true' } }, { Foreground: 'x' }, { Foreground: { a: 1 } }, { Foreground: { a: { AllowFunnel: 1 } } }]) {
    assert.deepEqual(serve(value), { code: 'failed' }, JSON.stringify(value));
  }
});
