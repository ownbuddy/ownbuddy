// Goes through the data folder one entry at a time, so memory stays flat. Only lstat and folder listing, plus the first
// bytes of .pem and .key files and a run's meta.json. Links, pipes, sockets and devices are never opened.
import * as nodeFs from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { kindOf, inBackup, needsHead, liveMeta, HEAD_BYTES } from './kinds.mjs';

export const READ = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK; // never a link, never wait on a pipe
const MAX_META = 1024 * 1024;

// The first `max` bytes of a normal file (throws for anything else).
export async function headOf(file, max, fs = nodeFs) {
  const h = await fs.open(file, READ);
  try {
    if (!(await h.stat()).isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOTFILE' });
    const buf = Buffer.alloc(max);
    let n = 0;
    for (let got = 1; got && n < max; n += got) ({ bytesRead: got } = await h.read(buf, n, max - n, n));
    return buf.subarray(0, n);
  } finally { await h.close(); }
}

const why = (err) => (err?.code === 'ENOENT' ? 'gone' : 'unreadable');

// Is there anything of the person's to copy? What the app writes by itself is not: ui-state, and today's notes on Home.
const OWN = /^(ui-state(\/|$)|today\/\d{4}-\d{2}-\d{2}\.json$)/i;
// Stops at the first one.
export async function somethingToCopy(root, { fs = nodeFs } = {}) {
  for await (const item of walk(await fs.realpath(root), { fs })) {
    if ((item.type === 'file' || item.type === 'problem') && !OWN.test(item.rel)) return true;
  }
  return false;
}

// Yields, for the folder `root` (give it as a real path):
//   { type: 'file', rel, size }      a file to copy
//   { type: 'folder', rel }          a folder with nothing to copy in it
//   { type: 'link', rel } { type: 'git' } left out, to be counted; what lies behind a link is not in the backup
//   { type: 'problem', rel, why, dir? } 'unreadable', 'gone' or 'name': the backup is not complete. dir: a folder that cannot be opened
// Throws an error with code 'data' when the data folder itself cannot be read.
export async function* walk(root, { fs = nodeFs } = {}) {
  let dev;
  try { dev = (await fs.lstat(root, { bigint: true })).dev; } catch { throw Object.assign(new Error('data'), { code: 'data' }); }
  yield* folder({ root, dev, fs }, '');
}

async function* folder(ctx, rel) {
  const { root, dev, fs } = ctx;
  let names;
  try { names = await fs.readdir(join(root, rel), { encoding: 'buffer' }); } catch (err) {
    if (!rel) throw Object.assign(new Error('data'), { code: 'data' });
    yield { type: 'problem', rel, why: why(err), dir: true };
    return;
  }
  let inside = 0;
  for (const raw of names.sort(Buffer.compare)) {
    const name = raw.toString('utf8');
    const child = rel ? `${rel}/${name}` : name;
    // A name that is not UTF-8 cannot be written in the list.
    if (!Buffer.from(name, 'utf8').equals(raw)) { inside++; yield { type: 'problem', rel: child, why: 'name' }; continue; }
    const kind = kindOf(child);
    if (!inBackup(kind)) { if (name.toLowerCase() === '.git') yield { type: 'git' }; continue; }
    let st;
    try { st = await fs.lstat(join(root, child), { bigint: true }); } catch (err) { inside++; yield { type: 'problem', rel: child, why: why(err) }; continue; }
    if (st.isSymbolicLink() || (st.isDirectory() && st.dev !== dev)) { yield { type: 'link', rel: child }; continue; } // another disk is like a link
    if (st.isDirectory()) {
      if (/^ui-state\/runs\/[^/]+$/i.test(child)) {
        let meta = '';
        try { meta = (await headOf(join(root, child, 'meta.json'), MAX_META, fs)).toString('utf8'); } catch { /* no meta: a plain folder */ }
        if (!inBackup(kindOf(child, { live: liveMeta(meta) }))) continue;
      }
      inside++;
      yield* folder(ctx, child);
    } else if (st.isFile()) {
      if (needsHead(child)) {
        let head;
        try { head = await headOf(join(root, child), HEAD_BYTES, fs); } catch (err) { inside++; yield { type: 'problem', rel: child, why: why(err) }; continue; }
        if (!inBackup(kindOf(child, { head }))) continue;
      }
      inside++;
      yield { type: 'file', rel: child, size: Number(st.size) };
    }
  }
  if (rel && !inside) yield { type: 'folder', rel };
}
