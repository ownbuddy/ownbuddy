import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPhoneStore, MAX_PHONES } from '../src/phone/store.mjs';
import { createPairing } from '../src/phone/pairing.mjs';

const DOOR = { port: 3101, origin: 'https://mac.example.test' };
const SECOND = 1000;
const MINUTE = 60 * SECOND;

function world(t, { on = true } = {}) {
  const data = mkdtempSync(join(tmpdir(), 'ob-pairing-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  let at = Date.parse('2026-12-28T10:00:00Z');
  const clock = { now: () => new Date(at), add: (ms) => { at += ms; } };
  const store = createPhoneStore(data, { now: clock.now });
  if (on) store.turnOn(DOOR);
  const open = () => createPairing({ store, now: clock.now });
  return { data, clock, store, open, pairing: open(), phones: () => store.status().phones };
}
const wrong = (code) => String((Number(code) + 1) % 1e6).padStart(6, '0');
// A code made, typed, and waiting for the yes.
function ask(w) {
  const { code } = w.pairing.newCode();
  const typed = w.pairing.submit(code);
  return { code, ticket: typed.ticket, number: typed.number, request: w.pairing.mac().request };
}

test('code, number, yes, then the waiting phone gets the key once', (t) => {
  const w = world(t);
  assert.deepEqual(w.pairing.mac(), { state: 'none' });
  const made = w.pairing.newCode();
  assert.equal(made.ok, true);
  assert.match(made.code, /^\d{6}$/);
  assert.equal(made.until, '2026-12-28T10:10:00.000Z');
  assert.deepEqual(w.pairing.mac(), { state: 'code', code: made.code, until: made.until });

  const typed = w.pairing.submit(`${made.code.slice(0, 3)} ${made.code.slice(3)}`);
  assert.equal(typed.ok, true);
  assert.match(typed.number, /^\d{4}$/);
  const asked = w.pairing.mac();
  assert.equal(asked.state, 'ask');
  assert.equal(asked.number, typed.number, 'the same number on both sides');
  assert.equal(asked.until, '2026-12-28T10:02:00.000Z');
  assert.notEqual(asked.request, typed.ticket);
  assert.equal(JSON.stringify(asked).includes(typed.ticket), false);
  assert.deepEqual(w.pairing.wait(typed.ticket), { state: 'waiting', number: typed.number, until: asked.until });
  assert.deepEqual(w.phones(), [], 'no phone and no key before the yes');

  assert.deepEqual(w.pairing.answer(asked.request, true), { ok: true });
  assert.deepEqual(w.phones(), [], 'the key is made when the phone looks, not at the yes');
  assert.deepEqual(w.pairing.mac(), { state: 'allowed' });
  const got = w.pairing.wait(typed.ticket);
  assert.equal(got.state, 'yes');
  assert.equal(w.store.findPhone(got.key).id, got.phone.id);
  assert.deepEqual(w.pairing.wait(typed.ticket), { state: 'gone' }, 'handed over once');
  assert.deepEqual(w.pairing.mac(), { state: 'connected', phone: got.phone });
  assert.equal(w.phones().length, 1);
});

test('a code works once, also for two phones at the same moment', (t) => {
  const w = world(t);
  const { code } = w.pairing.newCode();
  const [first, second] = [w.pairing.submit(code), w.pairing.submit(code)];
  assert.equal(first.ok, true);
  assert.deepEqual(second, { ok: false, why: 'used' });
  assert.equal(w.pairing.mac().number, first.number);
  assert.deepEqual(w.pairing.submit(wrong(code)), { ok: false, why: 'old' });
  w.pairing.answer(w.pairing.mac().request, true);
  w.pairing.wait(first.ticket);
  assert.deepEqual(w.pairing.submit(code), { ok: false, why: 'used' });
});

test('a code ends after 10 minutes, and with a clock that was set back', (t) => {
  const w = world(t);
  let { code } = w.pairing.newCode();
  w.clock.add(10 * MINUTE - 1);
  assert.equal(w.pairing.submit(code).ok, true);
  ({ code } = w.pairing.newCode());
  w.clock.add(10 * MINUTE);
  assert.deepEqual(w.pairing.submit(code), { ok: false, why: 'old' });
  assert.deepEqual(w.pairing.mac(), { state: 'old' });
  ({ code } = w.pairing.newCode());
  w.clock.add(-MINUTE);
  assert.deepEqual(w.pairing.submit(code), { ok: false, why: 'old' });
});

test('5 wrong tries in total close the code, and a new one waits 1 minute', (t) => {
  const w = world(t);
  const { code } = w.pairing.newCode();
  for (const [bad, left] of [[wrong(code), 4], ['', 3], [undefined, 2], [`${code}0`, 1]]) {
    assert.deepEqual(w.pairing.submit(bad), { ok: false, why: 'wrong', left });
  }
  assert.deepEqual(w.pairing.submit(wrong(code)), { ok: false, why: 'locked' });
  assert.deepEqual(w.pairing.submit(code), { ok: false, why: 'locked' }, 'the right code no longer works');
  assert.deepEqual(w.pairing.mac(), { state: 'locked', until: '2026-12-28T10:01:00.000Z' });
  w.pairing.end();
  w.clock.add(MINUTE - 1);
  assert.deepEqual(w.pairing.newCode(), { ok: false, why: 'wait', until: '2026-12-28T10:01:00.000Z' }, 'Cancel does not cut the wait short');
  w.clock.add(1);
  const next = w.pairing.newCode();
  assert.equal(next.ok, true);
  assert.deepEqual(w.pairing.submit(wrong(next.code)), { ok: false, why: 'wrong', left: 4 });
});

test('a new code ends the old one and the phone that was waiting', (t) => {
  const w = world(t);
  const old = w.pairing.newCode().code;
  let next = w.pairing.newCode().code;
  while (next === old) next = w.pairing.newCode().code;
  assert.equal(w.pairing.submit(old).why, 'wrong');

  const first = ask(w);
  w.pairing.answer(first.request, true);
  const second = ask(w);
  assert.deepEqual(w.pairing.wait(first.ticket), { state: 'gone' }, 'a yes not yet collected ends too');
  assert.deepEqual(w.pairing.answer(first.request, true), { ok: false, why: 'gone' });
  assert.equal(w.pairing.wait(second.ticket).state, 'waiting');
  assert.deepEqual(w.phones(), []);
});

test('a yes for another request, or a second answer, changes nothing', (t) => {
  const w = world(t);
  const a = ask(w);
  for (const bad of [undefined, '', a.ticket, a.number, '0'.repeat(16)]) assert.deepEqual(w.pairing.answer(bad, true), { ok: false, why: 'gone' });
  assert.equal(w.pairing.wait(a.ticket).state, 'waiting');
  for (const bad of [undefined, null, '', 'x'.repeat(43), a.request]) assert.deepEqual(w.pairing.wait(bad), { state: 'gone' });
  assert.deepEqual(w.pairing.answer(a.request, 'yes'), { ok: true }, 'only true is a yes');
  assert.deepEqual(w.pairing.answer(a.request, true), { ok: false, why: 'gone' });
  assert.deepEqual(w.pairing.wait(a.ticket), { state: 'no' });
  assert.deepEqual(w.pairing.mac(), { state: 'no' });
  assert.deepEqual(w.phones(), []);
});

test('no answer in 2 minutes counts as no, and a late yes is refused', (t) => {
  const w = world(t);
  const a = ask(w);
  w.clock.add(2 * MINUTE);
  assert.deepEqual(w.pairing.answer(a.request, true), { ok: false, why: 'gone' });
  assert.deepEqual(w.pairing.wait(a.ticket), { state: 'late' });
  assert.deepEqual(w.pairing.mac(), { state: 'unanswered' });

  const b = ask(w);
  w.clock.add(2 * MINUTE - 1);
  assert.deepEqual(w.pairing.answer(b.request, true), { ok: true });
  w.clock.add(2 * MINUTE);
  assert.deepEqual(w.pairing.wait(b.ticket), { state: 'late' }, 'a yes nobody collects ends as well');
  assert.deepEqual(w.phones(), []);
});

test('only the waiting phone can cancel; Cancel on the Mac ends everything', (t) => {
  const w = world(t);
  const a = ask(w);
  assert.equal(w.pairing.cancel('x'.repeat(43)), false);
  assert.equal(w.pairing.cancel(a.ticket), true);
  assert.deepEqual(w.pairing.answer(a.request, true), { ok: false, why: 'gone' });
  assert.deepEqual(w.pairing.mac(), { state: 'none' });

  const b = ask(w);
  w.pairing.answer(b.request, true);
  w.pairing.end();
  assert.deepEqual(w.pairing.wait(b.ticket), { state: 'gone' });
  assert.deepEqual(w.phones(), []);
});

test('off: no code, no yes, no key', (t) => {
  const w = world(t, { on: false });
  assert.deepEqual(w.pairing.newCode(), { ok: false, why: 'off' });
  assert.deepEqual(w.pairing.submit('000000'), { ok: false, why: 'old' });
  assert.deepEqual(w.pairing.mac(), { state: 'none' });

  w.store.turnOn(DOOR);
  const a = ask(w);
  w.store.turnOff();
  assert.deepEqual(w.pairing.answer(a.request, true), { ok: false, why: 'off' });
  w.store.turnOn(DOOR);
  assert.deepEqual(w.pairing.wait(a.ticket), { state: 'gone' });

  const b = ask(w);
  w.pairing.answer(b.request, true);
  w.store.turnOff();
  assert.deepEqual(w.pairing.wait(b.ticket), { state: 'gone' });
  w.store.turnOn(DOOR);
  assert.deepEqual(w.phones(), []);
});

test('full: no code, no yes, no key', (t) => {
  const w = world(t);
  const a = ask(w);
  const fill = () => { while (w.phones().length < MAX_PHONES) w.store.addPhone(); };
  fill();
  assert.deepEqual(w.pairing.answer(a.request, true), { ok: false, why: 'full' });
  assert.deepEqual(w.pairing.newCode(), { ok: false, why: 'full' });

  w.store.removePhone(w.phones()[0].id);
  const b = ask(w);
  assert.deepEqual(w.pairing.answer(b.request, true), { ok: true });
  fill();
  assert.deepEqual(w.pairing.wait(b.ticket), { state: 'failed' });
  assert.deepEqual(w.pairing.mac(), { state: 'failed' });
});

test('a key that cannot be saved is not handed over', (t) => {
  const w = world(t);
  const store = { status: w.store.status, addPhone: () => { throw new Error('disk full'); } };
  const pairing = createPairing({ store, now: w.clock.now });
  const { ticket } = pairing.submit(pairing.newCode().code);
  pairing.answer(pairing.mac().request, true);
  assert.deepEqual(pairing.wait(ticket), { state: 'failed' });
  assert.deepEqual(pairing.wait(ticket), { state: 'failed' });
});

test('a restart ends it, and nothing of it is written or logged', (t) => {
  const w = world(t);
  const said = ['log', 'info', 'warn', 'error', 'debug'].map((name) => t.mock.method(console, name, () => {}));
  const before = readFileSync(join(w.data, 'ui-state', 'phones.json'), 'utf8');
  const a = ask(w);
  assert.equal(readFileSync(join(w.data, 'ui-state', 'phones.json'), 'utf8'), before);
  assert.deepEqual(readdirSync(join(w.data, 'ui-state')), ['phones.json']);

  const after = w.open();
  assert.deepEqual(after.mac(), { state: 'none' });
  assert.deepEqual(after.wait(a.ticket), { state: 'gone' });
  assert.deepEqual(after.answer(a.request, true), { ok: false, why: 'gone' });
  assert.deepEqual(after.submit(a.code), { ok: false, why: 'old' });
  for (const spy of said) assert.equal(spy.mock.callCount(), 0);
});

test('a clock set back does not stretch the one minute lock', (t) => {
  const w = world(t);
  const { code } = w.pairing.newCode();
  for (let i = 0; i < 5; i += 1) w.pairing.submit(wrong(code));
  assert.equal(w.pairing.newCode().why, 'wait');
  w.clock.add(-24 * 60 * MINUTE);
  assert.equal(w.pairing.newCode().why, 'wait', 'still locked right after the clock moves');
  w.clock.add(MINUTE);
  assert.equal(w.pairing.newCode().ok, true);
});

test('connected() is called once for each key that is handed out, and never without one', (t) => {
  const w = world(t);
  let told = 0;
  w.pairing = createPairing({ store: w.store, now: w.clock.now, connected: () => { told += 1; throw new Error('an alert that fails'); } });
  const { ticket, request } = ask(w);
  w.pairing.wait(ticket);
  assert.equal(told, 0);
  w.pairing.answer(request, true);
  assert.equal(w.pairing.wait(ticket).state, 'yes', 'a failed alert does not stop the key');
  w.pairing.wait(ticket);
  assert.equal(told, 1);
});
