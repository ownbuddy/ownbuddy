// Report a problem, acceptance criterion 5: the page is built, previewed and warned about with every way out of this
// computer blocked. Only the test's own calls to 127.0.0.1 are let through.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { request } from 'node:http';
import { startApp } from './helpers.mjs';

const TOKEN = 'b'.repeat(64);

function call(port, method, path, fields) {
  const data = fields ? new URLSearchParams({ csrf: TOKEN, ...fields }).toString() : '';
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: fields ? {
      'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(data),
      cookie: `lo_csrf=${TOKEN}`, origin: `http://127.0.0.1:${port}` } : {} }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => ok({ status: res.statusCode, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}

test('the report page works with the network off', async () => {
  const app = await startApp({ csrfToken: TOKEN });
  const connect = net.Socket.prototype.connect;
  const realFetch = globalThis.fetch;
  const tried = [];
  net.Socket.prototype.connect = function connectLocalOnly(...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = typeof first === 'object' ? first?.host : args[1];
    if (host !== '127.0.0.1') { tried.push(String(host)); throw new Error('network is off'); }
    return connect.apply(this, args);
  };
  globalThis.fetch = () => { tried.push('fetch'); return Promise.reject(new Error('network is off')); };
  try {
    assert.equal((await call(app.port, 'GET', '/report?from=%2Fsettings')).status, 200);
    const shown = await call(app.port, 'POST', '/report', { what: 'It stops', details: '1', from: '/settings' });
    assert.equal(shown.status, 200);
    assert.match(shown.body, /href="https:\/\/github\.com\/[^"]*\/issues\/new/);
    const warned = await call(app.port, 'POST', '/report', { what: 'write alex@example.com', from: '/settings' });
    assert.match(warned.body, /email address: /);
    assert.deepEqual(tried, []);
  } finally {
    net.Socket.prototype.connect = connect;
    globalThis.fetch = realFetch;
    await app.close();
  }
});
