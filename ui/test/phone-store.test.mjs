import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createPhoneStore, MAX_PHONES } from '../src/phone/store.mjs';

const DOOR = { port: 3101, origin: 'https://mac.example.test' };
const NONE = { on: false, port: null, origin: null, phones: [] };

function world(t) {
  const data = mkdtempSync(join(tmpdir(), 'ob-phones-'));
  const file = join(data, 'ui-state', 'phones.json');
  t.after(() => {
    try { chmodSync(join(data, 'ui-state'), 0o700); } catch { /* not there */ }
    rmSync(data, { recursive: true, force: true });
  });
  let at = Date.parse('2026-12-28T10:00:00Z');
  const clock = { now: () => new Date(at), add: (ms) => { at += ms; } };
  const open = () => createPhoneStore(data, { now: clock.now });
  return { data, file, clock, open, store: open(), saved: () => JSON.parse(readFileSync(file, 'utf8')) };
}
const mode = (file) => statSync(file).mode & 0o777;

test('with no file nothing is on, and looking makes nothing', (t) => {
  const w = world(t);
  assert.deepEqual(w.store.status(), { state: 'none', ...NONE });
  assert.equal(w.store.findPhone('a'.repeat(43)), null);
  assert.equal(w.store.addPhone(), null);
  assert.equal(w.store.setDoor(DOOR), false);
  assert.equal(w.store.removePhone('0'.repeat(16)), false);
  assert.equal(w.store.turnOff(), true);
  w.store.used('0'.repeat(16));
  assert.deepEqual(readdirSync(w.data), []);
});

test('a phone gets a key once; the file holds only its hash and is 0600, also when it was not before', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  assert.equal(mode(w.file), 0o600);
  chmodSync(w.file, 0o644);
  const { key, phone } = w.store.addPhone();
  assert.equal(mode(w.file), 0o600);
  assert.equal(Buffer.from(key, 'base64url').length, 32);
  assert.equal(phone.name, 'iPhone');
  const text = readFileSync(w.file, 'utf8');
  assert.equal(text.includes(key), false);
  assert.equal(w.saved().phones[0].hash, createHash('sha256').update(key).digest('hex'));
  assert.deepEqual(w.saved(), { v: 1, on: true, ...DOOR, next: 2, phones: [{ id: phone.id, name: 'iPhone', hash: w.saved().phones[0].hash, added: '2026-12-28T10:00:00.000Z', last: null, unseen: true }] });
  assert.equal(JSON.stringify(w.store.status()).includes('hash'), false);
  assert.equal(w.open().findPhone(key).id, phone.id, 'kept over a restart');
  for (const bad of [null, undefined, 1, '', `${key}x`, key.slice(1), 'A'.repeat(43), w.saved().phones[0].hash]) assert.equal(w.store.findPhone(bad), null, String(bad));
  assert.deepEqual(readdirSync(join(w.data, 'ui-state')), ['phones.json'], 'no temporary file left');
});

test('names count on, and there are never more than the limit', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const first = w.store.addPhone();
  assert.equal(w.store.addPhone().phone.name, 'iPhone 2');
  assert.equal(w.store.removePhone(first.phone.id), true);
  assert.equal(w.store.addPhone().phone.name, 'iPhone 3');
  while (w.store.status().phones.length < MAX_PHONES) assert.ok(w.store.addPhone());
  assert.equal(w.store.addPhone(), null);
  assert.equal(MAX_PHONES, 10);
});

test('remove ends one phone, turn off ends all, and a new start on keeps none', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const a = w.store.addPhone();
  const b = w.store.addPhone();
  assert.equal(w.store.removePhone(a.phone.id), true);
  assert.equal(w.store.findPhone(a.key), null);
  assert.equal(w.store.findPhone(b.key).id, b.phone.id);
  assert.equal(w.store.setDoor({ port: 3102, origin: DOOR.origin }), true);
  w.store.turnOn({ port: 3103, origin: DOOR.origin });
  assert.equal(w.store.findPhone(b.key).id, b.phone.id, 'on while already on keeps the phones');
  assert.equal(w.store.status().port, 3103);
  assert.equal(w.store.turnOff(), true);
  assert.equal(w.store.findPhone(b.key), null);
  assert.deepEqual(w.saved().phones, []);
  assert.equal(w.saved().on, false);
  w.store.turnOn(DOOR);
  assert.equal(w.store.findPhone(b.key), null);
  assert.equal(w.store.addPhone().phone.name, 'iPhone');
});

test('a phone in a file that says off has no access', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const { key } = w.store.addPhone();
  writeFileSync(w.file, JSON.stringify({ ...w.saved(), on: false }));
  assert.equal(w.store.findPhone(key), null);
});

test('last use is written at most every 5 minutes', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const { phone } = w.store.addPhone();
  w.store.used(phone.id);
  assert.equal(w.saved().phones[0].last, '2026-12-28T10:00:00.000Z');
  w.clock.add(299_000);
  w.store.used(phone.id);
  assert.equal(w.saved().phones[0].last, '2026-12-28T10:00:00.000Z');
  w.clock.add(1000);
  w.store.used(phone.id);
  assert.equal(w.saved().phones[0].last, '2026-12-28T10:05:00.000Z');
});

test('a damaged file means nobody is paired, and only turning on replaces it', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const { key, phone } = w.store.addPhone();
  const good = w.saved();
  const one = good.phones[0];
  const damaged = ['', '{', 'null', '[]', '{}', JSON.stringify(good).slice(0, -5),
    ...[{ v: 2 }, { on: 'yes' }, { port: 3100 }, { port: '3101' }, { origin: 'http://mac.example.test' }, { origin: 'https://mac.example.test/x' }, { next: 0 }, { phones: {} },
      { phones: [null] }, { phones: [{ ...one, hash: 'zz' }] }, { phones: [{ ...one, id: 1 }] }, { phones: [{ ...one, name: '' }] }, { phones: [{ ...one, added: 'x' }] },
      { phones: [{ ...one, last: 5 }] }, { phones: [one, one] }, { phones: Array.from({ length: 11 }, (_, i) => ({ ...one, id: String(i).padStart(16, '0') })) }]
      .map((change) => JSON.stringify({ ...good, ...change }))];
  for (const text of damaged) {
    writeFileSync(w.file, text);
    for (const store of [w.store, w.open()]) {
      assert.deepEqual(store.status(), { state: 'broken', ...NONE }, text);
      assert.equal(store.findPhone(key), null, text);
      assert.equal(store.addPhone(), null, text);
      assert.equal(store.setDoor(DOOR), false, text);
      assert.equal(store.removePhone(phone.id), false, text);
      assert.equal(store.turnOff(), false, text);
      store.used(phone.id);
    }
    assert.equal(readFileSync(w.file, 'utf8'), text, 'left as it was');
  }
  w.store.turnOn(DOOR);
  assert.equal(w.store.status().state, 'ok');
  assert.equal(w.store.findPhone(key), null);
});

test('a link or a folder in place of the file is broken, not followed', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const { key } = w.store.addPhone();
  const other = join(w.data, 'other.json');
  writeFileSync(other, readFileSync(w.file));
  rmSync(w.file);
  symlinkSync(other, w.file);
  assert.equal(w.store.status().state, 'broken');
  assert.equal(w.store.findPhone(key), null);
  assert.throws(() => w.store.turnOn(DOOR));
  rmSync(w.file);
  mkdirSync(w.file);
  assert.equal(w.store.status().state, 'broken');
});

test('a file that is gone ends access at once', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const { key } = w.store.addPhone();
  rmSync(w.file);
  assert.equal(w.store.findPhone(key), null);
  assert.equal(existsSync(w.file), false);
});

test('remove and turn off hold even when the file cannot be written', { skip: process.getuid?.() === 0 }, (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const a = w.store.addPhone();
  const b = w.store.addPhone();
  chmodSync(join(w.data, 'ui-state'), 0o500);
  assert.throws(() => w.store.removePhone(a.phone.id));
  assert.equal(w.store.findPhone(a.key), null);
  assert.ok(w.store.findPhone(b.key));
  assert.deepEqual(w.store.status().phones.map((p) => p.id), [a.phone.id, b.phone.id], 'it stays in the list, so Remove can be pressed again');
  chmodSync(join(w.data, 'ui-state'), 0o700);
  assert.equal(w.store.removePhone(a.phone.id), true);
  assert.deepEqual(w.store.status().phones.map((p) => p.id), [b.phone.id]);
  chmodSync(join(w.data, 'ui-state'), 0o500);
  assert.doesNotThrow(() => w.store.used(b.phone.id), 'a last use that cannot be written stops nothing');
  assert.throws(() => w.store.turnOff());
  assert.equal(w.store.findPhone(b.key), null);
  assert.equal(w.store.status().on, false);
  assert.equal(w.store.addPhone(), null);
  chmodSync(join(w.data, 'ui-state'), 0o700);
  w.store.turnOn(DOOR);
  assert.equal(w.store.findPhone(a.key), null);
  assert.equal(w.store.findPhone(b.key), null, 'turning on again brings no old phone back');
});

test('a port or an address that could not be read back is not saved', (t) => {
  const w = world(t);
  for (const door of [{ port: 3100, origin: DOOR.origin }, { port: 3121, origin: DOOR.origin }, { port: 3101, origin: 'http://x' }, { port: 3101 }]) assert.throws(() => w.store.turnOn(door));
  assert.equal(existsSync(w.file), false);
});

test('a key ends after 400 days, and after 90 days without use', (t) => {
  const data = mkdtempSync(join(tmpdir(), 'ob-ends-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const day = 24 * 60 * 60 * 1000;
  const from = Date.parse('2026-12-28T10:00:00Z');
  let at = from;
  const store = createPhoneStore(data, { now: () => new Date(at) });
  const go = (days, ms = 0) => { at = from + days * day + ms; };
  store.turnOn(DOOR);
  const used = store.addPhone();
  const idle = store.addPhone();
  go(89); store.used(used.phone.id);
  go(90, -1); assert.equal(store.findPhone(idle.key).id, idle.phone.id);
  go(90); assert.equal(store.findPhone(idle.key), null);
  assert.deepEqual(store.status().phones.map((p) => p.id), [used.phone.id], 'not listed any more');
  for (let d = 150; d < 400; d += 60) { go(d); store.used(used.phone.id); }
  go(400, -1); assert.equal(store.findPhone(used.key).id, used.phone.id);
  go(400); assert.equal(store.findPhone(used.key), null);
  assert.deepEqual(store.status().phones, []);
});

test('a connected phone counts as unseen until someone says so', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  w.store.addPhone();
  w.store.addPhone();
  assert.equal(w.store.unseen(), 2);
  w.store.seen();
  assert.equal(w.open().unseen(), 0);
  assert.equal(w.store.status().phones.length, 2);
});

test('turn off leaves "closing" until the connection is closed; an old file without it is fine', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  assert.equal('closing' in w.saved(), false);
  w.store.addPhone();
  w.store.turnOff();
  assert.deepEqual(w.saved(), { v: 1, on: false, ...DOOR, next: 1, phones: [], closing: true });
  assert.equal(w.open().status().closing, true);
  w.store.turnOff(); // a second press keeps it
  assert.equal(w.saved().closing, true);
  w.store.closed();
  assert.equal('closing' in w.saved(), false);
  assert.equal(w.store.status().closing, undefined);
  w.store.turnOff(); // off already: nothing is owed
  assert.equal('closing' in w.saved(), false);
});

test('an entry left behind before anything was on; turning on takes "closing" away', (t) => {
  const w = world(t);
  w.store.leftOpen(DOOR);
  assert.deepEqual(w.saved(), { v: 1, on: false, ...DOOR, next: 1, phones: [], closing: true });
  w.store.turnOn(DOOR);
  assert.equal('closing' in w.saved(), false);
  for (const closing of [false, 'yes', 1]) {
    writeFileSync(w.file, JSON.stringify({ ...w.saved(), closing }));
    assert.equal(w.store.status().state, 'broken', String(closing));
    w.store.turnOn(DOOR);
  }
});

test('a phone connected under an earlier address needs to connect again; a later one does not', (t) => {
  const w = world(t);
  w.store.turnOn(DOOR);
  const old = w.store.addPhone();
  w.store.setDoor({ port: 3102, origin: 'https://new.example.test' });
  w.store.addPhone();
  assert.deepEqual(w.open().status().phones.map((p) => p.again), [true, undefined]);
  w.store.setDoor({ port: 3102, origin: 'https://third.example.test' });
  assert.deepEqual(w.store.status().phones.map((p) => p.again), [true, true]);
  w.store.setDoor(DOOR); // the first name again: the first phone works as before
  assert.deepEqual(w.store.status().phones.map((p) => p.again), [undefined, true]);
  assert.ok(w.store.findPhone(old.key));
});

test('the ports our entry may still be at are kept, checked on reading, and an old file without them reads', (t) => {
  const w = world(t);
  w.store.setHeld([3102]); // no file yet: nothing is made
  assert.equal(existsSync(w.file), false);
  w.store.turnOn(DOOR);
  assert.equal('held' in w.saved(), false);
  w.store.setHeld([3101, 3102, 3103, 3100, 3121]); // the door's own port and odd ones are left out
  assert.deepEqual(w.saved().held, [3102, 3103]);
  assert.deepEqual(w.open().status().held, [3102, 3103]);
  w.store.turnOff();
  assert.deepEqual([w.saved().held, w.saved().closing], [[3102, 3103], true]);
  w.store.setHeld([3104, 3105, 3106, 3107, 3108]);
  assert.deepEqual(w.saved().held, [3105, 3106, 3107, 3108], 'at most a few');
  w.store.setHeld([]);
  assert.equal('held' in w.saved(), false);
  assert.equal(w.saved().closing, true);
  const good = w.saved();
  for (const held of [3102, '3102', ['3102'], [3100], [3121], [3102.5], [null], [3102, 3103, 3104, 3105, 3106]]) {
    writeFileSync(w.file, JSON.stringify({ ...good, held }));
    assert.equal(w.store.status().state, 'broken', JSON.stringify(held));
  }
});
