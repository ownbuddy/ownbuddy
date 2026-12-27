import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { prepareRestore, readyRestore } from './restore.mjs';
import { finishRestore } from './finish.mjs';
import { writeCare, readCare } from './care-state.mjs';
import { sealSummary, SUMMARY, LIST } from './manifest.mjs';
import { kindOf, hasParserKey } from './kinds.mjs';
import { put, world, tree, fault, COPY, NOW } from './helpers.mjs';

const PEM = '-----BEGIN MADE UP-----\nmade up\n';
const RUN = '2026-12-26T14-05-09-abcd';
// What the app's hold does: .restore with `hold` in it, and on release the folder goes unless old/ is in it.
function take(data) {
  nodeFs.mkdirSync(join(data, '.restore'), { recursive: true, mode: 0o700 });
  nodeFs.writeFileSync(join(data, '.restore', 'hold'), 'held');
}
function release(data) {
  if (!nodeFs.existsSync(join(data, '.restore', 'old'))) nodeFs.rmSync(join(data, '.restore'), { recursive: true, force: true });
}
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

// The fingerprint of a restore holds times to the nanosecond, which a copy of the folder cannot: whole seconds can.
function wholeSeconds(dir) {
  for (const name of nodeFs.readdirSync(dir)) {
    const file = join(dir, name);
    const st = nodeFs.lstatSync(file);
    if (st.isDirectory()) wholeSeconds(file);
    else if (st.isFile()) nodeFs.utimesSync(file, new Date(2026, 0, 2), new Date(2026, 0, 2));
  }
}

// These tests run without packages: the company lists here are JSON, which YAML reads the same way.
// The real reader is tried in ui/test/restore-review.test.mjs.
const yaml = async () => JSON.parse;

// The data at the time of the backup, then today's: changed, added, removed, and everything a backup leaves out.
async function scene(t, { before = {}, after = () => {}, small = false, mode = {} } = {}) {
  const w = world(t, {
    'notes/a.md': 'alpha', 'reminders.md': 'then',
    ...(small ? {} : {
      'notes/deep/b.md': 'beta', 'career/cv.md': 'cv', '.env': 'KEY=placeholder',
      'ui-state/settings.json': json({ morning: { on: false }, backup: { weekly: false } }),
    }),
    ...before,
  });
  for (const [rel, bits] of Object.entries(mode)) nodeFs.chmodSync(join(w.data, rel), bits);
  const made = await w.run();
  assert.equal(made.ok, true);
  put(w.data, 'reminders.md', 'today');
  put(w.data, 'notes/new.md', 'added since');
  nodeFs.rmSync(join(w.data, 'notes/a.md'));
  if (!small) {
    put(w.data, '.env', 'KEY=todays-placeholder');
    put(w.data, 'career/server.pem', PEM);
    put(w.data, 'notes/node_modules/x/index.js', 'x');
    nodeFs.mkdirSync(join(w.data, 'notes/.git/refs/tags'), { recursive: true });
    put(w.data, 'ui-state/settings.json', json({ morning: { on: false }, backup: { weekly: true, place: 'x' } }));
    writeCare(w.data, { copyId: COPY });
  }
  after(w.data);
  wholeSeconds(w.data);
  const restore = (more = {}) => prepareRestore({ dataDir: w.data, place: w.place, name: made.name, copyId: COPY, version: '0.2.0', runId: RUN, now: () => NOW, free: () => 1e12, stopped: () => false, yaml, ...more });
  return { ...w, name: made.name, restore };
}

// The person's data as it looks: no .restore, and not the care file, which the restore itself writes.
function snap(dir, rel = '') {
  const out = {};
  if (!nodeFs.existsSync(join(dir, rel))) return out;
  for (const name of nodeFs.readdirSync(join(dir, rel)).sort()) {
    const p = rel ? `${rel}/${name}` : name;
    if (p === '.restore' || p === '.restore-kept' || /^ui-state\/(care\.json|backup-.*\.lock)/.test(p)) continue;
    const st = nodeFs.lstatSync(join(dir, p));
    if (st.isDirectory()) Object.assign(out, snap(dir, p));
    else out[p] = st.isSymbolicLink() ? `-> ${nodeFs.readlinkSync(join(dir, p))}` : nodeFs.readFileSync(join(dir, p), 'utf8');
  }
  return out;
}
const keptOf = (data) => {
  const dir = join(data, '.restore-kept');
  return nodeFs.existsSync(dir) ? nodeFs.readdirSync(dir).map((n) => join(dir, n)) : [];
};

async function whole(w, more) {
  take(w.data);
  const r = await w.restore(more);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(readyRestore(w.data).ok, true);
  return r;
}

// node:fs with one call counter over every call, sync, promise and file handle. At call `at` it fails: once, or
// (dead) for that call and every later one, as if the process were killed there. close always really closes.
function faulty({ at, dead = true, code = 'EIO', base = nodeFs }) {
  const s = { calls: 0 };
  const hit = (real, args, closes) => {
    s.calls++;
    if (real === base.fsyncSync) real = () => {};
    if (s.calls === at || (dead && s.calls > at)) {
      if (closes) real(...args);
      throw fault(code);
    }
    return real(...args);
  };
  const wrap = (mod, over = {}) => Object.fromEntries(Object.entries(mod).map(([k, f]) => [k, typeof f === 'function' ? (over[k] ?? ((...a) => hit(f, a, k === 'closeSync'))) : f]));
  const handle = (h) => new Proxy(h, { get: (o, k) => (typeof o[k] !== 'function' ? o[k] : async (...a) => {
    if (k !== 'close') return hit(k === 'sync' ? async () => {} : o[k].bind(o), a);
    s.calls++;
    await o.close();
    if (s.calls === at || (dead && s.calls > at)) throw fault(code);
    return undefined;
  }) });
  const p = wrap(base.promises);
  p.open = async (...a) => handle(await hit(base.promises.open, a));
  s.fs = { ...wrap(base), promises: p };
  return s;
}

test('a restore brings the backup back, keeps what a backup leaves out and keeps the old data', async (t) => {
  const w = await scene(t);
  const old = snap(w.data);
  assert.deepEqual(finishRestore(w.data), { state: 'none' });
  const r = await whole(w);
  assert.ok(r.safety);
  assert.deepEqual(snap(w.data), old, 'nothing moves before the restart');
  const done = finishRestore(w.data, { now: () => NOW });
  assert.equal(done.state, 'restored');
  const now = snap(w.data);
  assert.equal(now['reminders.md'], 'then');
  assert.equal(now['notes/a.md'], 'alpha');
  assert.equal(now['notes/new.md'], undefined);
  assert.equal(now['.env'], 'KEY=todays-placeholder');
  assert.equal(now['career/server.pem'], PEM);
  assert.equal(now['notes/node_modules/x/index.js'], 'x');
  assert.ok(nodeFs.statSync(join(w.data, 'notes/.git/refs/tags')).isDirectory());
  assert.deepEqual(JSON.parse(now['ui-state/settings.json']), { morning: { on: false }, backup: { weekly: true, place: 'x' } });
  assert.deepEqual(snap(join(w.data, done.kept)), old, 'today is all there in kept/');
  assert.deepEqual(readCare(w.data).lastRestore.name, w.name);
  assert.equal(nodeFs.existsSync(join(w.data, '.restore')), false);
  assert.equal(readCare(w.data).restoredOn, '2026-12-26');
  assert.match(done.kept, /^\.restore-kept\//);
  assert.deepEqual(finishRestore(w.data), { state: 'none' });
  // and a second restore leaves the first kept folder alone
  await whole(w);
  assert.equal(finishRestore(w.data, { now: () => NOW }).state, 'restored');
  assert.equal(keptOf(w.data).length, 2);
  release(w.data);
  assert.equal(keptOf(w.data).length, 2);
  assert.deepEqual(snap(join(w.data, done.kept)), old);
});

// Which way a start after this cut goes, seen on a copy.
function phaseAfter(w) {
  const try_ = join(w.base, 'try');
  nodeFs.rmSync(try_, { recursive: true, force: true });
  nodeFs.cpSync(w.data, try_, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  finishRestore(try_, { fs: quiet() });
  return nodeFs.readFileSync(join(try_, 'reminders.md'), 'utf8') === 'then' ? 'fresh' : 'old';
}

// Names, kinds and sizes of everything, .restore included (not the care file, whose text holds no state of the swap).
const shape = (dir, rel = '') => nodeFs.readdirSync(join(dir, rel)).sort().flatMap((name) => {
  const p = rel ? `${rel}/${name}` : name;
  const st = nodeFs.lstatSync(join(dir, p));
  return st.isDirectory() ? [`${p}/`, ...shape(dir, p)] : [`${p} ${/care\.json|hold|journal/.test(name) ? '' : st.size}`];
});

// A scene that is ready to be swapped, and a way back to that moment.
async function prepared(t, small) {
  const w = await scene(t, { small });
  await whole(w);
  const saved = join(w.base, 'saved');
  const copy = (from, to) => nodeFs.cpSync(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  copy(w.data, saved);
  return { ...w, reset: () => { nodeFs.rmSync(w.data, { recursive: true, force: true }); copy(saved, w.data); } };
}
const quiet = () => faulty({ at: Infinity }).fs; // real calls, without the flushing

// The two ends a cut may lead to.
async function ends(t, small) {
  const w = await scene(t, { small });
  const old = snap(w.data);
  await whole(w);
  finishRestore(w.data, { now: () => NOW });
  return { old, fresh: snap(w.data) };
}
const oneOfTwo = (w, result, { old, fresh }, where) => {
  const got = snap(w.data);
  assert.notEqual(result.state, 'blocked', where);
  // 'changed' would mean the test itself, not the swap, made the data look worked on
  assert.notEqual(result.code, 'changed', where);
  if (got['reminders.md'] === 'then') {
    assert.deepEqual(got, fresh, where);
    assert.equal(keptOf(w.data).length, 1, where);
    assert.deepEqual(snap(keptOf(w.data)[0]), old, where);
  } else assert.deepEqual(got, old, where);
  assert.equal(nodeFs.existsSync(join(w.data, '.restore', 'hold')), false, where);
};

test('cut after every step of the finishing, and again while it is repeated: all old or all new', { timeout: 600000 }, async (t) => {
  const want = await ends(t, true);
  let points = 0;
  let again = 0;
  const ended = { old: 0, fresh: 0 };
  const seen = new Set(); // what a cut left on disk: the same leftovers behave the same, so they are cut again once
  const w = await prepared(t, true);
  for (let n = 1; ; n++) {
    w.reset();
    const first = faulty({ at: n });
    const r = finishRestore(w.data, { fs: first.fs, now: () => NOW });
    if (first.calls < n) { oneOfTwo(w, r, want, `no cut ${n}`); break; }
    points++;
    const left = JSON.stringify(shape(w.data));
    ended[phaseAfter(w)]++;
    if (seen.has(left)) { oneOfTwo(w, finishRestore(w.data, { now: () => NOW }), want, `cut ${n}`); continue; }
    seen.add(left);
    // cut the repeat at every point too, and then once more
    const cutAt = join(w.base, 'cut');
    nodeFs.rmSync(cutAt, { recursive: true, force: true });
    nodeFs.cpSync(w.data, cutAt, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    for (let m = 1; ; m++) {
      nodeFs.rmSync(w.data, { recursive: true });
      nodeFs.cpSync(cutAt, w.data, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
      const second = faulty({ at: m });
      finishRestore(w.data, { fs: second.fs, now: () => NOW });
      finishRestore(w.data, { fs: faulty({ at: 3 + (m % 7) }).fs, now: () => NOW });
      oneOfTwo(w, finishRestore(w.data, { fs: quiet(), now: () => NOW }), want, `cut ${n} then ${m}`);
      if (second.calls < m) break;
      again++;
    }
  }
  t.diagnostic(`finishing: ${points} cut points, ${seen.size} different leftovers, ${again} second cuts`);
  // Once the restart was asked for, a cut never turns a restore into the old data: the next start goes on.
  assert.deepEqual(ended, { old: 0, fresh: points });
  assert.ok(points > 100);
});

test('cut at every step while it goes back: from a failed swap, and from changed data', { timeout: 600000 }, async (t) => {
  const want = await ends(t, true);
  const w = await prepared(t, true);
  // one move of the swap fails, as between two disks
  const broken = () => {
    let moves = 0;
    return { ...nodeFs, renameSync: (a, b) => { if (/\/new\/[^/]+$/.test(a) && ++moves === 2) throw fault('EXDEV'); return nodeFs.renameSync(a, b); } };
  };
  let undoing = 0;
  for (let n = 1; ; n++) {
    w.reset();
    const cut = faulty({ at: n, base: broken() });
    finishRestore(w.data, { fs: cut.fs, now: () => NOW });
    const wasUndoing = nodeFs.existsSync(join(w.data, '.restore', 'at-undoing')) || nodeFs.existsSync(join(w.data, '.restore', 'at-back'));
    const r = finishRestore(w.data, { fs: quiet(), now: () => NOW });
    oneOfTwo(w, r, want, `undo, cut ${n}`);
    if (wasUndoing) { undoing++; assert.deepEqual(snap(w.data), want.old, `undo, cut ${n}`); }
    if (cut.calls < n) break;
  }
  let changed = 0;
  w.reset();
  put(w.data, 'notes/late.md', 'late');
  const late = snap(w.data);
  const saved = join(w.base, 'late');
  nodeFs.cpSync(w.data, saved, { recursive: true, preserveTimestamps: true });
  for (let n = 1; ; n++) {
    nodeFs.rmSync(w.data, { recursive: true });
    nodeFs.cpSync(saved, w.data, { recursive: true, preserveTimestamps: true });
    const cut = faulty({ at: n });
    finishRestore(w.data, { fs: cut.fs });
    assert.notEqual(finishRestore(w.data, { fs: quiet() }).state, 'blocked');
    assert.deepEqual(snap(w.data), late, `changed, cut ${n}`);
    assert.equal(nodeFs.existsSync(join(w.data, '.restore', 'hold')), false); // an empty .restore may stay
    if (cut.calls < n) break;
    changed++;
  }
  t.diagnostic(`going back: ${undoing} cuts while undoing a swap, ${changed} cuts while giving up over changed data`);
  assert.ok(undoing > 20 && changed > 20);
});

test('one failing call anywhere in the finishing: all old or all new', { timeout: 600000 }, async (t) => {
  const want = await ends(t);
  const w = await prepared(t);
  let fresh = 0;
  let old = 0;
  for (const code of ['ENOSPC', 'EACCES', 'EXDEV']) {
    for (let n = 1; ; n++) {
      w.reset();
      const one = faulty({ at: n, dead: false, code });
      const r = finishRestore(w.data, { fs: one.fs, now: () => NOW });
      if (r.state === 'blocked') finishRestore(w.data, { fs: quiet(), now: () => NOW });
      oneOfTwo(w, finishRestore(w.data, { fs: quiet(), now: () => NOW }), want, `${code} at ${n}`);
      if (snap(w.data)['reminders.md'] === 'then') fresh++; else old++;
      if (one.calls < n) break;
    }
  }
  assert.ok(fresh > 0 && old > 0);
  t.diagnostic(`one failing call: ${fresh + old} tries, ${fresh} ended new, ${old} ended old`);
});

test('cut after every step of the preparation: the data stays, and the next start cleans up', { timeout: 600000 }, async (t) => {
  let points = 0;
  for (let n = 1; ; n++) {
    const w = await scene(t, { small: true });
    const old = snap(w.data);
    const cut = faulty({ at: n });
    take(w.data);
    const r = await w.restore({ fs: cut.fs });
    if (r.ok) readyRestore(w.data, { fs: cut.fs });
    const after = finishRestore(w.data, { now: () => NOW });
    assert.notEqual(after.state, 'blocked', `cut ${n}`);
    if (after.state === 'restored') assert.deepEqual(snap(keptOf(w.data)[0]), old, `cut ${n}`);
    else assert.deepEqual(snap(w.data), old, `cut ${n}`);
    assert.equal(nodeFs.existsSync(join(w.data, '.restore', 'hold')), false, `cut ${n}`);
    for (const name of nodeFs.readdirSync(w.place)) if (!name.startsWith('.')) assert.ok(nodeFs.existsSync(join(w.place, name, SUMMARY)), `cut ${n}: half a backup under a date`);
    if (cut.calls < n) break;
    points++;
  }
  t.diagnostic(`preparation: ${points} cut points`);
  assert.ok(points > 100);
});

test('a full disk at any point of the preparation leaves the data as it was', { timeout: 600000 }, async (t) => {
  for (let n = 1; ; n++) {
    const w = await scene(t, { small: true });
    const old = snap(w.data);
    const one = faulty({ at: n, dead: false, code: 'ENOSPC' });
    take(w.data);
    const r = await w.restore({ fs: one.fs });
    assert.doesNotMatch(JSON.stringify(r), /made|up\/|notes/);
    assert.deepEqual(snap(w.data), old, `call ${n}`);
    release(w.data);
    finishRestore(w.data);
    assert.deepEqual(snap(w.data), old, `call ${n}`);
    if (one.calls < n) break;
  }
});

const inBackup = (w, rel = '') => join(w.place, w.name, 'files', rel);
// Rewrites the list and seals the summary again, as someone who edits a backup with care would.
function forge(w, change) {
  const dir = join(w.place, w.name);
  const lines = change(nodeFs.readFileSync(join(dir, LIST), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  const text = lines.map((l) => `${JSON.stringify(l)}\n`).join('');
  nodeFs.writeFileSync(join(dir, LIST), text);
  summary(w, { listSha: sha(text), files: lines.filter((l) => l.p).length, bytes: lines.reduce((n, l) => n + (l.s ?? 0), 0) });
}
const sha = (text) => createHash('sha256').update(text).digest('hex');
function summary(w, change) {
  const file = join(w.place, w.name, SUMMARY);
  nodeFs.writeFileSync(file, JSON.stringify(sealSummary({ ...JSON.parse(nodeFs.readFileSync(file, 'utf8')), ...change })));
}
const line = (p, text) => ({ p, s: Buffer.byteLength(text), m: 1, h: sha(text) });
const add = (w, p, text) => { put(inBackup(w), p, text); forge(w, (l) => [...l, line(p, text)]); };

const BAD = {
  'changed content, same size': (w) => put(inBackup(w), 'notes/a.md', 'ALPHA'),
  'shorter file': (w) => put(inBackup(w), 'notes/a.md', 'a'),
  'missing file': (w) => nodeFs.rmSync(inBackup(w, 'notes/a.md')),
  'extra file': (w) => put(inBackup(w), 'notes/extra.md', 'x'),
  'extra folder': (w) => nodeFs.mkdirSync(inBackup(w, 'more')),
  'link for a file': (w) => { nodeFs.rmSync(inBackup(w, 'notes/a.md')); nodeFs.symlinkSync(join(w.data, 'reminders.md'), inBackup(w, 'notes/a.md')); },
  'link for a folder': (w) => { nodeFs.renameSync(inBackup(w, 'notes'), join(w.base, 'out')); nodeFs.symlinkSync(join(w.base, 'out'), inBackup(w, 'notes')); },
  'extra link': (w) => nodeFs.symlinkSync(w.data, inBackup(w, 'more')),
  'a path that leads out': (w) => forge(w, (l) => [...l, line('../escape.md', 'x')]),
  'a path from the root': (w) => forge(w, (l) => [...l, line('/made/up.md', 'x')]),
  'a secrets file': (w) => add(w, 'notes/.env', 'x'),
  'a git folder': (w) => add(w, 'notes/.git/config', 'x'),
  'an alerts file': (w) => add(w, 'ui-state/alerts/a.json', 'x'),
  'the restore folder': (w) => add(w, '.restore/journal.json', 'x'),
  'a private key': (w) => add(w, 'notes/my.key', PEM),
  'a name twice': (w) => forge(w, (l) => [...l, l.find((x) => x.p)]),
  'a file and a folder at once': (w) => forge(w, (l) => [...l, { d: 'notes/a.md' }]),
  'a list that was changed': (w) => nodeFs.appendFileSync(join(w.place, w.name, LIST), '{"d":"x"}\n'),
  'a summary that was changed': (w) => nodeFs.appendFileSync(join(w.place, w.name, SUMMARY), 'x'),
  'no files folder': (w) => nodeFs.rmSync(inBackup(w), { recursive: true }),
  'a newer format': (w) => summary(w, { format: 2 }),
  'a newer version': (w) => summary(w, { version: '9.0.0' }),
  'a not complete backup without the tick': (w) => summary(w, { complete: false, missingCount: 1, missing: [{ p: 'notes/c.md', why: 'gone' }] }),
};

test('a bad backup is refused and the data stays byte for byte, with no safety copy made', async (t) => {
  for (const [what, spoil] of Object.entries(BAD)) {
    const w = await scene(t);
    spoil(w);
    take(w.data);
    const old = tree(w.data);
    const count = nodeFs.readdirSync(w.place).length;
    const r = await w.restore();
    assert.equal(r.ok, false, what);
    assert.match(r.code, /^(damaged|newer|incomplete)$/, `${what}: ${r.code}`);
    assert.deepEqual(tree(w.data), old, what);
    assert.equal(nodeFs.readdirSync(w.place).length, count, what);
    assert.deepEqual(nodeFs.readdirSync(join(w.data, '.restore')), ['hold'], what);
  }
});

test('what a Mac adds by itself does not make a backup bad and does not come back', async (t) => {
  const w = await scene(t);
  put(inBackup(w), '.DS_Store', 'x');
  put(inBackup(w), 'notes/._a.md', 'x');
  await whole(w);
  assert.equal(finishRestore(w.data).state, 'restored');
  assert.equal(snap(w.data)['notes/._a.md'], undefined);
});

test('a not complete backup with the tick: today keeps the files it could not copy', async (t) => {
  const w = await scene(t, { after: (data) => put(data, 'notes/c.md', 'today only') });
  summary(w, { complete: false, missingCount: 1, missing: [{ p: 'notes/c.md', why: 'unreadable' }] });
  take(w.data);
  assert.equal((await w.restore({ incomplete: true })).ok, true);
  readyRestore(w.data);
  assert.equal(finishRestore(w.data).state, 'restored');
  assert.equal(snap(w.data)['notes/c.md'], 'today only');
});

test('work done after the preparation is not thrown away', async (t) => {
  const w = await scene(t);
  await whole(w);
  put(w.data, 'notes/late.md', 'late');
  const old = snap(w.data);
  assert.deepEqual(finishRestore(w.data), { state: 'back', code: 'changed' });
  assert.deepEqual(snap(w.data), old);
});

test('the hold: only .restore with the hold alone is prepared in, and a failure leaves it so', async (t) => {
  const w = await scene(t);
  assert.equal((await w.restore()).code, 'state');
  take(w.data);
  put(w.data, '.restore/other', 'x');
  const before = tree(w.data);
  assert.equal((await w.restore()).code, 'busy');
  assert.deepEqual(tree(w.data), before);
  nodeFs.rmSync(join(w.data, '.restore/other'));
  assert.equal((await w.restore({ free: () => 10 })).code, 'space');
  assert.deepEqual(nodeFs.readdirSync(join(w.data, '.restore')), ['hold']);
  assert.equal((await w.restore()).ok, true);
});

const runFile = (data, id, status) => put(data, `ui-state/runs/${id}/meta.json`, JSON.stringify({ id, status }));

test('the restore run writes its own folder all along; it is kept with the old data and named in the result', async (t) => {
  const w = await scene(t);
  runFile(w.data, RUN, 'running');
  take(w.data);
  let written = false;
  const r = await w.restore({ now: () => { if (!written) put(w.data, `ui-state/runs/${RUN}/events.jsonl`, 'x'); written = true; return NOW; } });
  assert.equal(r.ok, true, JSON.stringify(r));
  readyRestore(w.data);
  runFile(w.data, RUN, 'done');
  // files that stay today's may change too: they are taken again after the swap, so nothing is lost
  put(w.data, 'ui-state/launcher.pid', '4242');
  put(w.data, 'ui-state/update-check.json', '{"late":true}');
  put(w.data, 'ui-state/alerts/late.json', 'late');
  const done = finishRestore(w.data, { now: () => NOW });
  assert.equal(done.state, 'restored');
  assert.equal(done.run, RUN);
  assert.equal(snap(w.data)['ui-state/launcher.pid'], '4242');
  assert.equal(snap(w.data)['ui-state/update-check.json'], '{"late":true}');
  assert.equal(snap(w.data)['ui-state/alerts/late.json'], 'late');
  assert.equal(nodeFs.existsSync(join(w.data, 'ui-state/runs', RUN)), false);
  assert.match(nodeFs.readFileSync(join(w.data, done.kept, 'ui-state/runs', RUN, 'meta.json'), 'utf8'), /done/);
  const { lastRestore } = readCare(w.data);
  assert.deepEqual([lastRestore.ok, lastRestore.run, lastRestore.kept], [true, RUN, done.kept]);
});

test('a change in any other file still means going back, in ui-state too', async (t) => {
  for (const rel of ['ui-state/runs/another/meta.json', `ui-state/runs/${RUN}x/meta.json`, 'ui-state/settings.json', 'ui-state/paste/new.json']) {
    const w = await scene(t);
    await whole(w);
    put(w.data, rel, '{"late":true}');
    const old = snap(w.data);
    assert.deepEqual(finishRestore(w.data), { state: 'back', code: 'changed' }, rel);
    assert.deepEqual(snap(w.data), old, rel);
    assert.deepEqual([readCare(w.data).lastRestore.ok, readCare(w.data).lastRestore.code], [false, 'changed']);
    // and during the preparation
    take(w.data);
    let written = false;
    const r = await w.restore({ now: () => { if (!written) put(w.data, rel, '{"later":"than that"}'); written = true; return NOW; } });
    assert.equal(r.code, 'changed', rel);
  }
});

test('work done during the preparation stops it', async (t) => {
  const w = await scene(t);
  take(w.data);
  let written = false; // once, before the safety copy reads anything: writing again could land in the middle of its copy
  const r = await w.restore({ now: () => { if (!written) put(w.data, 'notes/late.md', 'late'); written = true; return NOW; } });
  assert.equal(r.code, 'changed');
});

test('a start before the restart was asked for goes back', async (t) => {
  const w = await scene(t);
  const old = snap(w.data);
  take(w.data);
  await w.restore();
  assert.equal((await w.restore()).code, 'busy');
  assert.deepEqual(finishRestore(w.data), { state: 'back', code: 'unfinished' });
  assert.deepEqual(snap(w.data), old);
});

test('the launcher makes ui-state in the gap of a cut swap: set aside, all new', async (t) => {
  const want = await ends(t);
  const w = await scene(t);
  await whole(w);
  const cutFs = { ...nodeFs, renameSync: (a, b) => { if (b === join(nodeFs.realpathSync(w.data), 'ui-state')) { dead = true; } if (dead) throw fault('EIO'); return nodeFs.renameSync(a, b); } };
  let dead = false;
  finishRestore(w.data, { fs: cutFs, now: () => NOW });
  assert.equal(nodeFs.existsSync(join(w.data, 'ui-state')), false);
  nodeFs.mkdirSync(join(w.data, 'ui-state'));
  assert.equal(finishRestore(w.data, { now: () => NOW }).state, 'restored');
  assert.deepEqual(snap(w.data), want.fresh);
});

test('when neither way works the answer is blocked, and a later start finishes', async (t) => {
  const w = await scene(t);
  const old = snap(w.data);
  await whole(w);
  let n = 0;
  const stuck = { ...nodeFs, renameSync: (a, b) => { if (/\/(old|new)\/[^/]+$/.test(`${a}`) || /\/(old|new)\/[^/]+$/.test(`${b}`)) { if (++n > 2) throw fault('EACCES'); } return nodeFs.renameSync(a, b); } };
  assert.deepEqual(finishRestore(w.data, { fs: stuck }), { state: 'blocked' });
  assert.deepEqual(finishRestore(w.data), { state: 'back', code: 'failed' });
  assert.deepEqual(snap(w.data), old);
});

test('a linked career folder stays linked and what is behind it is not touched', async (t) => {
  const w = await scene(t, { small: true });
  const away = join(w.base, 'away');
  put(away, 'cv.md', 'mine');
  put(away, 'data/scheduled-jobs.json', json({ jobs: [{ status: 'active' }] }));
  nodeFs.symlinkSync(away, join(w.data, 'career'));
  const behind = tree(away);
  await whole(w);
  assert.equal(finishRestore(w.data).state, 'restored');
  assert.equal(nodeFs.readlinkSync(join(w.data, 'career')), away);
  assert.deepEqual(tree(away), behind);
});

test('a link today where the backup has files is refused', async (t) => {
  const w = await scene(t);
  nodeFs.renameSync(join(w.data, 'career'), join(w.base, 'away'));
  nodeFs.symlinkSync(join(w.base, 'away'), join(w.data, 'career'));
  const away = tree(join(w.base, 'away'));
  take(w.data);
  assert.equal((await w.restore()).code, 'linked');
  assert.deepEqual(tree(join(w.base, 'away')), away);
});

test('ui-state itself a link: its files are never rewritten', async (t) => {
  const w = await scene(t, { small: true });
  const away = join(w.base, 'away');
  put(away, 'settings.json', json({ backup: { weekly: true } }));
  nodeFs.rmSync(join(w.data, 'ui-state'), { recursive: true, force: true });
  nodeFs.symlinkSync(away, join(w.data, 'ui-state'));
  const behind = tree(away);
  take(w.data);
  assert.equal((await w.restore()).ok, true);
  assert.deepEqual(tree(away), behind);
});

test('the data folder as a link, and a data folder that is missing or empty', async (t) => {
  const w = await scene(t);
  const link = join(w.base, 'link');
  nodeFs.symlinkSync(w.data, link);
  take(link);
  assert.equal((await w.restore({ dataDir: link })).ok, true);
  readyRestore(link);
  assert.equal(finishRestore(link).state, 'restored');
  assert.equal(nodeFs.lstatSync(link).isSymbolicLink(), true);
  for (const empty of [false, true]) {
    nodeFs.rmSync(w.data, { recursive: true });
    if (empty) nodeFs.mkdirSync(w.data);
    assert.deepEqual(finishRestore(w.data), { state: 'none' });
    take(w.data);
    const r = await w.restore();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.safety, null);
    readyRestore(w.data);
    assert.equal(finishRestore(w.data).state, 'restored');
    assert.equal(snap(w.data)['notes/a.md'], 'alpha');
  }
  nodeFs.rmSync(w.data, { recursive: true });
  nodeFs.symlinkSync(join(w.base, 'nowhere'), w.data);
  assert.equal((await w.restore()).code, 'data');
});

test('no room, a safety copy that cannot be complete, a stop and a gone backup all refuse', async (t) => {
  const w = await scene(t);
  const old = snap(w.data);
  take(w.data);
  assert.equal((await w.restore({ free: () => 10 })).code, 'space');
  assert.equal((await w.restore({ name: '2020-01-01 00.00.00' })).code, 'gone');
  assert.equal((await w.restore({ name: '../data' })).code, 'gone');
  assert.equal((await w.restore({ stopped: () => true })).code, 'stopped');
  const unreadable = { ...nodeFs, promises: { ...nodeFs.promises, open: async (file, ...a) => { if (`${file}`.endsWith(join('data', 'notes', 'new.md'))) throw fault('EACCES'); return nodeFs.promises.open(file, ...a); } } };
  const r = await w.restore({ fs: unreadable });
  assert.deepEqual([r.code, r.why], ['safety', 'incomplete']);
  assert.deepEqual(snap(w.data), old);
});

test('another disk inside the data folder is refused', async (t) => {
  const w = await scene(t);
  take(w.data);
  const at = join(nodeFs.realpathSync(w.data), 'notes', 'deep');
  const lstatSync = (file, o) => { const st = nodeFs.lstatSync(file, o); if (file === at) st.dev += 1n; return st; };
  assert.equal((await w.restore({ fs: { ...nodeFs, lstatSync } })).code, 'mounted');
});

test('a read only file that stays keeps its rights', async (t) => {
  const w = await scene(t);
  nodeFs.chmodSync(join(w.data, 'career/server.pem'), 0o400);
  await whole(w);
  assert.equal(finishRestore(w.data).state, 'restored');
  assert.equal(nodeFs.statSync(join(w.data, 'career/server.pem')).mode & 0o777, 0o400);
});

test('nothing personal shows up in git at any step of the swap', async (t) => {
  const w = await scene(t, { small: true });
  execFileSync('git', ['init', '-q', w.base]);
  nodeFs.writeFileSync(join(w.base, '.gitignore'), 'data/\nOwnbuddy Backups/\n.gitignore\n');
  await whole(w);
  const clean = () => assert.equal(execFileSync('git', ['-C', w.base, 'status', '--porcelain'], { encoding: 'utf8' }), '');
  clean();
  finishRestore(w.data, { fs: { ...nodeFs, renameSync: (a, b) => { clean(); return nodeFs.renameSync(a, b); } } });
  clean();
});

const ADDONS = ['career/plugins.local/x/index.mjs', 'career/config/plugins.yml', 'career/plugins.lock', 'career/local/parse.sh', 'career/data/agent-inbox.md',
  'CLAUDE.md', 'notes/claude.local.md', 'AGENTS.md', 'notes/.claude/settings.json', '.codex/config.toml', '.mcp.json', 'career/opencode.json'];
const PARSER = json({ tracked_companies: [{ name: 'Made Up', parser: { command: 'sh', script: 'local/parse.sh' } }] });
const PLAIN = json({ title_filter: { negative: ['Parser Engineer'] }, tracked_companies: [] });

test('programs in a backup are kept in the backup and never put back; today’s stay', async (t) => {
  const theirs = Object.fromEntries([...ADDONS, 'career/portals.yml'].map((rel) => [rel, rel === 'career/portals.yml' ? PARSER : 'from the backup']));
  const w = await scene(t, {
    before: { ...theirs, 'career/employers.yml': PLAIN },
    after: (data) => { for (const rel of Object.keys(theirs)) nodeFs.rmSync(join(data, rel)); put(data, 'CLAUDE.md', 'mine'); put(data, 'career/local/mine.sh', 'mine'); put(data, 'career/employers.yml', 'today'); },
  });
  for (const rel of ADDONS) assert.equal(nodeFs.readFileSync(inBackup(w, rel), 'utf8'), 'from the backup', `${rel} goes into a backup`);
  const r = await whole(w);
  assert.equal(r.addons, ADDONS.length);
  assert.equal(r.lists, 'program', 'the company list is told apart');
  const done = finishRestore(w.data);
  assert.equal(done.addons, ADDONS.length);
  assert.equal(done.lists, 'program');
  const now = snap(w.data);
  for (const rel of Object.keys(theirs).filter((x) => x !== 'CLAUDE.md')) assert.equal(now[rel], undefined, rel);
  assert.equal(now['CLAUDE.md'], 'mine');
  assert.equal(now['career/local/mine.sh'], 'mine');
  assert.equal(now['career/employers.yml'], PLAIN, 'a company list that names no program comes back');
});

test('the key parser is found at any depth, and only as a key', () => {
  assert.equal(hasParserKey({ a: [{ b: { parser: {} } }] }), true);
  assert.equal(hasParserKey(JSON.parse(PLAIN)), false);
  const loop = { a: 1 };
  loop.self = loop;
  assert.equal(hasParserKey(loop), false);
});

test('when the YAML reader cannot be loaded, the company lists are held back and said to be unchecked', async (t) => {
  const w = await scene(t, { small: true, before: { 'career/portals.yml': PLAIN } });
  nodeFs.rmSync(join(w.data, 'career/portals.yml'));
  const r = await whole(w, { yaml: async () => { throw new Error('not installed'); } });
  assert.equal(r.lists, 'unread');
  assert.equal(r.addons, 0);
});

test('a folder under a ui-state file name is left as it is', () => {
  for (const rel of ['ui-state/launcher.pid/x', 'ui-state/care.json/a/b', 'ui-state/health.json/x']) assert.equal(kindOf(rel), 'keep', rel);
});

// A swap that stopped after its first moves, as a damaged disk or a hand could leave it.
async function halfSwapped(t) {
  const w = await scene(t);
  const old = snap(w.data);
  await whole(w);
  let moves = 0;
  let dead = false;
  finishRestore(w.data, { fs: { ...nodeFs, renameSync: (a, b) => { if (dead || (`${b}`.includes('/.restore/old/') && ++moves === 3)) { dead = true; throw fault('EIO'); } return nodeFs.renameSync(a, b); } } });
  return { ...w, old, at: (name) => join(w.data, '.restore', name) };
}

test('no phase file but a filled old/: put back from the journal, or shut; never called unchanged while mixed', async (t) => {
  const w = await halfSwapped(t);
  nodeFs.rmSync(w.at('at-swapping'));
  assert.deepEqual(finishRestore(w.data), { state: 'back', code: 'failed' });
  assert.deepEqual(snap(w.data), w.old);
  const x = await halfSwapped(t);
  nodeFs.rmSync(x.at('at-swapping'));
  nodeFs.rmSync(x.at('journal.json'));
  const mixed = snap(x.data);
  assert.deepEqual(finishRestore(x.data), { state: 'blocked' });
  assert.deepEqual(snap(x.data), mixed);
});

test('a journal damaged in the middle of a swap keeps the app shut and everything in place', async (t) => {
  const w = await halfSwapped(t);
  nodeFs.writeFileSync(w.at('journal.json'), '{ broken');
  const before = tree(w.data);
  assert.deepEqual(finishRestore(w.data), { state: 'blocked' });
  assert.deepEqual(tree(w.data), before);
});

test('rests that must not block: noise files, an unreadable journal at the end, a hold that is a folder', async (t) => {
  const w = await scene(t);
  put(w.data, '.restore/.DS_Store', 'x');
  put(w.data, '.restore/old/.DS_Store', 'x');
  assert.deepEqual(finishRestore(w.data), { state: 'none' });
  assert.equal(nodeFs.existsSync(join(w.data, '.restore')), false);
  take(w.data);
  put(w.data, '.restore/.DS_Store', 'x');
  assert.equal((await w.restore()).ok, true);
  readyRestore(w.data);
  let last = false;
  finishRestore(w.data, { fs: { ...nodeFs, renameSync: (a, b) => { if (last) throw fault('EIO'); const r = nodeFs.renameSync(a, b); if (`${b}`.endsWith('at-done')) last = true; return r; }, readFileSync: (...a) => { if (last) throw fault('EIO'); return nodeFs.readFileSync(...a); } } });
  nodeFs.writeFileSync(join(w.data, '.restore', 'journal.json'), 'x');
  assert.equal(finishRestore(w.data).state, 'restored');
  assert.equal(nodeFs.existsSync(join(w.data, '.restore')), false);
  nodeFs.mkdirSync(join(w.data, '.restore', 'hold', 'x'), { recursive: true });
  assert.equal(finishRestore(w.data).state, 'back');
  assert.equal(nodeFs.existsSync(join(w.data, '.restore')), false);
});

test('.restore as a link, or a file, is removed and nothing behind it is touched', async (t) => {
  const w = await scene(t);
  const away = join(w.base, 'away');
  put(away, 'hold', 'x');
  put(away, 'old/mine', 'x');
  const behind = tree(away);
  nodeFs.symlinkSync(away, join(w.data, '.restore'));
  assert.deepEqual(finishRestore(w.data), { state: 'none' });
  assert.equal(nodeFs.existsSync(join(w.data, '.restore')), false);
  assert.deepEqual(tree(away), behind);
});

test('links planted where old data goes never take it outside', async (t) => {
  for (const at of ['.restore-kept', '.restore/old', '.restore/new']) {
    const w = await scene(t);
    const away = join(w.base, 'away');
    nodeFs.mkdirSync(away);
    await whole(w);
    if (at === '.restore/new') nodeFs.renameSync(join(w.data, at), join(w.base, 'moved'));
    nodeFs.symlinkSync(away, join(w.data, at));
    const old = snap(w.data);
    const r = finishRestore(w.data);
    assert.deepEqual(nodeFs.readdirSync(away), [], at);
    if (r.state === 'back') assert.deepEqual(snap(w.data), old, at);
    else assert.deepEqual(snap(join(w.data, r.kept)), old, at);
  }
});

test('every script, program and app bundle is kept in the backup and never put back', async (t) => {
  const scripts = [...'mjs js cjs ts sh command py rb pl applescript scpt plist bat cmd ps1'.split(' ').map((end) => `data/made-up.${end}`), 'data/loud.MJS', 'tools/Made.app/Contents/Info.txt'];
  const bits = ['data/run-me', 'notes/flagged']; // no ending that says so, and no plain document, but the program bit
  const w = await scene(t, {
    before: Object.fromEntries([...scripts, ...bits].map((rel) => [rel, 'from the backup'])),
    mode: Object.fromEntries(bits.map((rel) => [rel, 0o755])),
    after: (data) => { for (const rel of [...scripts, ...bits]) nodeFs.rmSync(join(data, rel)); put(data, 'data/mine-now', 'mine'); nodeFs.chmodSync(join(data, 'data/mine-now'), 0o755); put(data, 'data/run-me', 'today'); },
  });
  for (const rel of [...scripts, ...bits]) assert.equal(nodeFs.readFileSync(inBackup(w, rel), 'utf8'), 'from the backup', `${rel} goes into a backup`);
  assert.equal((await whole(w)).addons, scripts.length + bits.length);
  assert.equal(finishRestore(w.data).state, 'restored');
  const now = snap(w.data);
  for (const rel of [...scripts, 'notes/flagged']) assert.equal(now[rel], undefined, rel);
  assert.equal(now['data/run-me'], 'today');
  assert.equal(now['data/mine-now'], 'mine', 'today’s program stays');
});
