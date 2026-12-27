// QR code, icon, manifest and service worker of the phone pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { qrMatrix, qrSvg, QR_MAX_BYTES } from '../src/phone/qr.mjs';
import { loadStatics, loadPhoneStatics, PHONE_HEADERS } from '../src/statics.mjs';
import { HEADERS } from '../src/routes.mjs';

const STATIC = fileURLToPath(new URL('../static', import.meta.url));
const phone = loadPhoneStatics(STATIC);
const address = (n) => 'https://a.test/'.padEnd(n, 'a');
const print = (m) => createHash('sha256').update(m.map((r) => r.map((c) => (c ? '1' : '0')).join('')).join('\n')).digest('hex').slice(0, 16);

// Each of these was read back by macOS (CIDetector and Vision) before its print was written here.
const KNOWN = [
  [17, 21, 'dadf078e3a832bf0'], [32, 25, '270de49d137e25fc'], [53, 29, 'a2c41982e8b65371'], [78, 33, '82ca794cd7fffa73'], [106, 37, '84303084166ba9bf'], [120, 41, '0dcd66f156b826f1'], [134, 41, 'df6661442e3669f3'],
];

test('QR: the known pictures match, one size per version', () => {
  for (const [n, size, want] of KNOWN) {
    const m = qrMatrix(address(n));
    assert.equal(m.length, size, `${n} bytes`);
    assert.ok(m.every((r) => r.length === size));
    assert.equal(print(m), want, `${n} bytes`);
  }
});

test('QR: finder squares and timing lines are in place', () => {
  const m = qrMatrix(address(60));
  const n = m.length;
  for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    for (let i = 0; i < 7; i++) assert.ok(m[y][x + i] && m[y + 6][x + i] && m[y + i][x] && m[y + i][x + 6]);
    assert.equal(m[y + 1][x + 1], false);
    assert.equal(m[y + 3][x + 3], true);
  }
  for (let i = 8; i < n - 8; i++) assert.deepEqual([m[6][i], m[i][6]], [i % 2 === 0, i % 2 === 0]);
});

test('QR: a longer address gives no square, counted in bytes', () => {
  assert.equal(QR_MAX_BYTES, 134);
  assert.equal(qrMatrix(address(135)), null);
  assert.equal(qrSvg(address(135)), null);
  assert.equal(qrMatrix('é'.repeat(68)), null);
});

test('QR: the drawing is black on white with a quiet edge, whatever the theme', () => {
  const svg = qrSvg(address(40));
  assert.match(svg, /^<svg class="qr" viewBox="0 0 37 37"/); // 29 modules and 4 on each side
  assert.match(svg, /<rect width="37" height="37" fill="#fff"\/>/);
  assert.match(svg, /fill="#000"/);
  assert.doesNotMatch(svg, /style=|currentColor|var\(|a\.test/);
});

test('the phone files are not among the files port 3100 serves', () => {
  const mac = loadStatics(STATIC);
  assert.deepEqual(Object.keys(phone).sort(), ['/phone-sw.js', '/static/icon-180.png', '/static/manifest.webmanifest', '/static/phone-app.css', '/static/phone.css', '/static/phone.js']);
  for (const path of Object.keys(phone)) assert.equal(Object.hasOwn(mac, path), false, path);
});

test('only phone headers allow the manifest', () => {
  assert.doesNotMatch(HEADERS['Content-Security-Policy'], /manifest-src/);
  assert.equal(PHONE_HEADERS['Content-Security-Policy'], `${HEADERS['Content-Security-Policy']}; manifest-src 'self'`);
  assert.deepEqual({ ...PHONE_HEADERS, 'Content-Security-Policy': '' }, { ...HEADERS, 'Content-Security-Policy': '' });
});

test('manifest: name, app window, start at the root, the colour of --bg, the icon', () => {
  const [type, body] = phone['/static/manifest.webmanifest'];
  assert.equal(type, 'application/manifest+json; charset=utf-8');
  const m = JSON.parse(body);
  const bg = /data-theme="light"\] \{\s*--bg: (#[0-9a-f]{6})/.exec(readFileSync(join(STATIC, 'route.css'), 'utf8'))[1];
  assert.deepEqual(m, {
    name: 'Ownbuddy', short_name: 'Ownbuddy', start_url: '/', scope: '/', display: 'standalone',
    background_color: bg, theme_color: bg, icons: [{ src: '/static/icon-180.png', sizes: '180x180', type: 'image/png' }],
  });
});

test('icon: a 180 px PNG with no transparency at all', () => {
  const [type, png] = phone['/static/icon-180.png'];
  assert.equal(type, 'image/png');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [180, 180]);
  assert.equal(png[25], 2, 'colour type 2: red, green, blue, no alpha channel');
  assert.equal(png.includes('tRNS'), false);
});

function worker(fetch) {
  const listeners = {};
  const self = { addEventListener: (n, f) => { listeners[n] = f; }, skipWaiting() {}, clients: { claim: async () => {} } };
  vm.runInNewContext(phone['/phone-sw.js'][1], { self, fetch, Response });
  return (request) => {
    let answer = null;
    listeners.fetch({ request, respondWith: (p) => { answer = p; } });
    return answer;
  };
}
const load = { method: 'GET', mode: 'navigate' };

test('worker: never opens a cache or any other store', () => {
  const [type, js] = phone['/phone-sw.js'];
  assert.equal(type, 'text/javascript; charset=utf-8');
  assert.doesNotMatch(js, /caches|indexedDB|localStorage|importScripts|\.put\(|https?:/);
});

test('worker: only page loads are touched', () => {
  const run = worker(() => assert.fail('no fetch expected'));
  assert.equal(run({ method: 'POST', mode: 'navigate' }), null);
  assert.equal(run({ method: 'GET', mode: 'no-cors' }), null);
});

test('worker: a good or refused answer passes through untouched', async () => {
  for (const status of [200, 0, 401, 403, 404, 500]) {
    const answer = { status };
    assert.equal(await worker(async () => answer)(load), answer);
  }
});

test('worker: no answer, 502 and 504 give the one page inside the script', async () => {
  for (const fetch of [async () => { throw new TypeError('offline'); }, async () => ({ status: 502 }), async () => ({ status: 504 })]) {
    const r = await worker(fetch)(load);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.match(r.headers.get('content-security-policy'), /^default-src 'none'; style-src 'sha256-/);
    const html = await r.text();
    for (const words of ['Your Mac cannot be reached', 'Check these, then try again.', 'Your Mac is switched on and awake.', 'Ownbuddy is running on it.', 'Phone access is on, in Settings on your Mac.', 'Tailscale is switched on, on both your iPhone and your Mac.', 'Try again']) assert.ok(html.includes(words), words);
    assert.match(html, /viewport-fit=cover/);
    const css = /<style>([\s\S]*)<\/style>/.exec(html)[1];
    assert.ok(r.headers.get('content-security-policy').includes(`'sha256-${createHash('sha256').update(css).digest('base64')}'`), 'the style hash fits');
  }
});

test('worker: the app\'s own 503 (a backup being put back) passes through untouched', async () => {
  const answer = { status: 503 };
  assert.equal(await worker(async () => answer)(load), answer);
});
