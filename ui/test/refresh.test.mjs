// A page that says it updates by itself does so with and without a # in its address: the frame marks the tag (shell.mjs)
// and static/refresh.js reloads. The script runs here in node:vm with a fake page; the timers are moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { layout, selfAddress } from '../src/shell.mjs';
import { html, raw } from '../src/html.mjs';
import { startApp, get, TODAY } from './helpers.mjs';

const TAG = raw('<meta http-equiv="refresh" content="3">');
const draw = (self, body = html`${TAG}<p>Working</p>`, look = 'classic') =>
  layout({ title: 'T', body, path: '/notes', today: TODAY, self, look }).__html;

test('the frame wraps the tag and writes the escaped address into it', () => {
  for (const look of ['classic', 'route']) {
    const out = draw('/notes?fill=a&x="><b>', undefined, look);
    assert.ok(out.includes('<noscript data-refresh="3"><meta http-equiv="refresh" content="3; url=/notes?fill=a&amp;x=&quot;&gt;&lt;b&gt;"></noscript>'), look);
    assert.equal(out.match(/http-equiv="refresh"/g).length, 1, look);
  }
  assert.match(draw('/n'), /<script src="\/static\/refresh\.js" defer><\/script>/);
});

test('the tag stays as it is without an address on this site, with its own address, and in escaped text', () => {
  for (const self of ['', '//x', '/\\x', 'https://x.example/', 'x']) {
    const out = draw(self);
    assert.ok(out.includes(TAG.__html), self);
    assert.doesNotMatch(out, /noscript|url=/, self);
  }
  const own = '<meta http-equiv="refresh" content="6; url=/settings">';
  assert.ok(draw('/settings', html`${raw(own)}`).includes(own));
  assert.doesNotMatch(draw('/n', html`<p>${TAG.__html}</p>`), /data-refresh/);
  assert.doesNotMatch(draw('/n', html`<p>Finished</p>`), /data-refresh|http-equiv="refresh"|refresh\.js/); // a page that does not update loads no script for it
});

test('the address: no # part, GET and HEAD only, one leading slash', () => {
  assert.equal(selfAddress('GET', '/a?b=1#c'), '/a?b=1');
  assert.equal(selfAddress('HEAD', '/a#'), '/a');
  for (const [method, url] of [['POST', '/a'], ['GET', '//x'], ['GET', '/\\x'], ['GET', 'http://x/'], ['GET', '*']]) {
    assert.equal(selfAddress(method, url), '', `${method} ${url}`);
  }
});

test('refresh.js is served and the policy header is the same as on a page', async () => {
  const app = await startApp();
  try {
    const js = await get(app.port, '/static/refresh.js');
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /text\/javascript/);
    assert.match(js.body, /location\.reload\(\)/);
    const page = await get(app.port, '/');
    assert.equal(js.headers['content-security-policy'], page.headers['content-security-policy']);
    assert.match(page.headers['content-security-policy'], /script-src 'self'(;|$)/);
    assert.doesNotMatch(page.body, /data-refresh/);
  } finally { await app.close(); }
});

const SOURCE = readFileSync(new URL('../static/refresh.js', import.meta.url), 'utf8');
const field = (type, value = '', checked = false) => ({ type, value, checked });

function fakePage({ seconds = '3', fields = [], files = [], hash = '' } = {}) {
  const page = { reloads: 0, lines: [], timers: [], recording: false, listeners: {}, at: null, busy: '' };
  const marker = seconds === null ? null : {
    getAttribute: () => seconds,
    nextSibling: null,
    parentNode: { insertBefore: (el) => page.lines.push(el) },
  };
  const context = {
    document: {
      querySelector: (s) => {
        if (s === 'noscript[data-refresh]') return marker;
        page.busy = s;
        return page.recording ? {} : null;
      },
      addEventListener: (type, fn) => { page.listeners[type] = fn; },
      get activeElement() { return page.at; },
      querySelectorAll: (s) => (s === 'input[type="file"]' ? files : fields),
      createElement: () => ({ remove() { page.lines.splice(page.lines.indexOf(this), 1); } }),
    },
    window: { addEventListener: (type, fn) => { page.listeners[type] = fn; } },
    location: { hash, reload: () => { page.reloads += 1; } },
    setInterval: (fn, ms) => { page.timers.push({ fn, ms }); },
  };
  vm.runInNewContext(SOURCE, context);
  page.run = (seconds_) => { for (let i = 0; i < seconds_; i += 1) for (const t of page.timers) { assert.equal(t.ms, 1000); t.fn(); } };
  return page;
}

test('the page reloads after its seconds, with no #, with #x and with a bare #', () => {
  for (const hash of ['', '#x', '#']) {
    const p = fakePage({ hash });
    p.run(2);
    assert.equal(p.reloads, 0);
    p.run(1);
    assert.equal(p.reloads, 1);
    p.run(3); // one reload is asked for; a slow page is not started again at once
    assert.equal(p.reloads, 1);
  }
  assert.doesNotMatch(SOURCE, /location\.hash/);
});

test('a finished page has no marker, so no timer', () => {
  assert.equal(fakePage({ seconds: null }).timers.length, 0);
});

test('a changed field waits with one line, and clearing it goes on', () => {
  for (const [el, change, undo] of [
    [field('textarea'), (f) => { f.value = 'typed'; }, (f) => { f.value = ''; }],
    [field('checkbox', 'on', true), (f) => { f.checked = false; }, (f) => { f.checked = true; }],
    [field('select-one', 'a'), (f) => { f.value = 'b'; }, (f) => { f.value = 'a'; }],
  ]) {
    const p = fakePage({ fields: [el] });
    change(el);
    p.run(10);
    assert.equal(p.reloads, 0, el.type);
    assert.deepEqual(p.lines.map((l) => l.textContent), ['This page waits because you changed something here. It updates again when you send it or clear it.'], el.type);
    undo(el);
    p.run(3);
    assert.equal(p.reloads, 1, el.type);
    assert.equal(p.lines.length, 0, el.type);
  }
});

test('a hidden field does not wait; a chosen file does', () => {
  const hidden = field('hidden', 'a');
  const p = fakePage({ fields: [hidden] });
  hidden.value = 'b';
  p.run(3);
  assert.equal(p.reloads, 1);
  const files = [{ files: [] }];
  const q = fakePage({ files });
  files[0].files = [{}];
  q.run(10);
  assert.equal(q.reloads, 0);
  assert.equal(q.lines.length, 1);
});

test('a recording waits, without the line', () => {
  const p = fakePage();
  p.recording = true;
  p.run(10);
  assert.equal(p.reloads, 0);
  assert.equal(p.lines.length, 0);
  p.recording = false;
  p.run(3);
  assert.equal(p.reloads, 1);
});

test('the microphone question and the open phone menu wait like a recording', () => {
  const p = fakePage();
  p.run(1);
  for (const s of ['[data-mic-asked]', '#more-menu:target']) assert.ok(p.busy.split(', ').includes(s), s);
  for (const name of ['speak', 'notes-record']) {
    const js = readFileSync(new URL(`../static/${name}.js`, import.meta.url), 'utf8');
    const [asked, mic, done] = ["start.dataset.micAsked = ''", 'getUserMedia({ audio: true })', 'finally { delete start.dataset.micAsked; }'].map((x) => js.indexOf(x));
    assert.ok(asked > 0 && asked < mic && mic < done, name);
  }
});

test('a field the person just went to is left alone for a while, then the page goes on', () => {
  for (const type of ['focusin', 'pointerdown', 'keydown']) {
    const p = fakePage();
    p.at = { tagName: 'TEXTAREA' };
    p.listeners[type]();
    p.run(14);
    assert.equal(p.reloads, 0, type);
    assert.equal(p.lines.length, 0, type);
    p.run(4);
    assert.equal(p.reloads, 1, type);
  }
  const q = fakePage(); // a press on anything else does not hold the page
  q.at = { tagName: 'A' };
  q.listeners.pointerdown();
  q.run(3);
  assert.equal(q.reloads, 1);
});

test('a sent form skips reloads for 30 seconds; a prevented one does not', () => {
  const el = field('textarea');
  const p = fakePage({ fields: [el] });
  el.value = 'typed';
  p.run(1);
  p.listeners.submit({ defaultPrevented: false });
  assert.equal(p.lines.length, 0);
  el.value = '';
  p.run(30);
  assert.equal(p.reloads, 0);
  p.run(3);
  assert.equal(p.reloads, 1);
  const q = fakePage();
  q.listeners.submit({ defaultPrevented: true });
  q.run(3);
  assert.equal(q.reloads, 1);
});
