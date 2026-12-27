// What the restore tests share: a data folder with a backup of it, and a disk that fails where asked. Made-up data only.
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { prepareRestore, readyRestore } from './restore.mjs';
import { finishRestore } from './finish.mjs';
import { writeCare } from './care-state.mjs';
import { put, world, fault, COPY, NOW } from './helpers.mjs';

export const PEM = '-----BEGIN MADE UP-----\nmade up\n';
export const RUN = '2026-12-26T14-05-09-abcd';
// What the app's hold does: .restore with `hold` in it, and on release the folder goes unless old/ is in it.
export function take(data) {
  nodeFs.mkdirSync(join(data, '.restore'), { recursive: true, mode: 0o700 });
  nodeFs.writeFileSync(join(data, '.restore', 'hold'), 'held');
}
export function release(data) {
  if (!nodeFs.existsSync(join(data, '.restore', 'old'))) nodeFs.rmSync(join(data, '.restore'), { recursive: true, force: true });
}
export const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

// The fingerprint of a restore holds times to the nanosecond, which a copy of the folder cannot: whole seconds can.
export function wholeSeconds(dir) {
  for (const name of nodeFs.readdirSync(dir)) {
    const file = join(dir, name);
    const st = nodeFs.lstatSync(file);
    if (st.isDirectory()) wholeSeconds(file);
    else if (st.isFile()) nodeFs.utimesSync(file, new Date(2026, 0, 2), new Date(2026, 0, 2));
  }
}

// These tests run without packages: the company lists here are JSON, which YAML reads the same way.
// The real reader is tried in ui/test/restore-review.test.mjs.
export const yaml = async () => JSON.parse;

// The data at the time of the backup, then today's: changed, added, removed, and everything a backup leaves out.
export async function scene(t, { before = {}, after = () => {}, small = false, mode = {} } = {}) {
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
export function snap(dir, rel = '') {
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
export const keptOf = (data) => {
  const dir = join(data, '.restore-kept');
  return nodeFs.existsSync(dir) ? nodeFs.readdirSync(dir).map((n) => join(dir, n)) : [];
};

export async function whole(w, more) {
  take(w.data);
  const r = await w.restore(more);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(readyRestore(w.data).ok, true);
  return r;
}

// node:fs with one call counter over every call, sync, promise and file handle. At call `at` it fails: once, or
// (dead) for that call and every later one, as if the process were killed there. close always really closes.
export function faulty({ at, dead = true, code = 'EIO', base = nodeFs }) {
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

// Which way a start after this cut goes, seen on a copy.
export function phaseAfter(w) {
  const try_ = join(w.base, 'try');
  nodeFs.rmSync(try_, { recursive: true, force: true });
  nodeFs.cpSync(w.data, try_, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  finishRestore(try_, { fs: quiet() });
  return nodeFs.readFileSync(join(try_, 'reminders.md'), 'utf8') === 'then' ? 'fresh' : 'old';
}

// Names, kinds and sizes of everything, .restore included (not the care file, whose text holds no state of the swap).
export const shape = (dir, rel = '') => nodeFs.readdirSync(join(dir, rel)).sort().flatMap((name) => {
  const p = rel ? `${rel}/${name}` : name;
  const st = nodeFs.lstatSync(join(dir, p));
  return st.isDirectory() ? [`${p}/`, ...shape(dir, p)] : [`${p} ${/care\.json|hold|journal/.test(name) ? '' : st.size}`];
});

// A scene that is ready to be swapped, and a way back to that moment.
export async function prepared(t, small) {
  const w = await scene(t, { small });
  await whole(w);
  const saved = join(w.base, 'saved');
  const copy = (from, to) => nodeFs.cpSync(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  copy(w.data, saved);
  return { ...w, reset: () => { nodeFs.rmSync(w.data, { recursive: true, force: true }); copy(saved, w.data); } };
}
export const quiet = () => faulty({ at: Infinity }).fs; // real calls, without the flushing

// The two ends a cut may lead to.
export async function ends(t, small) {
  const w = await scene(t, { small });
  const old = snap(w.data);
  await whole(w);
  finishRestore(w.data, { now: () => NOW });
  return { old, fresh: snap(w.data) };
}
export const oneOfTwo = (w, result, { old, fresh }, where) => {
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
