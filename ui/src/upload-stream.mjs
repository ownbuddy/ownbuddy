// Reads one multipart/form-data request with one large file (a Notes recording) and streams the file to disk as it arrives,
// so a 1 GB recording never sits in memory. The text fields must come before the file: beforeFile(fields, filename) runs
// when the file part starts (the CSRF check and the file type check), and nothing reaches the disk before it passes.
// open(name) gives a new write stream (with .path); drop(path) removes a file: both from data/notes-write.mjs, the only writer.
// Returns { fields: URLSearchParams, file: { filename, path, size } }. On any error the partial file is removed.
import { randomUUID } from 'node:crypto';
import { HttpError } from './http.mjs';

const MAX_PARTS = 12;
const MAX_HEAD = 2048;
const MAX_FIELDS = 128 * 1024;

export function boundaryOf(headers) {
  const type = String(headers['content-type'] ?? '');
  if (type.split(';')[0].trim().toLowerCase() !== 'multipart/form-data') return '';
  const m = /;\s*boundary=(?:"([^"\r\n]{1,70})"|([^;\s"]{1,70}))/i.exec(type);
  return m ? (m[1] ?? m[2]) : '';
}

const write = (out, data) => new Promise((ok, fail) => out.write(data, (e) => (e ? fail(e) : ok())));
const close = (out) => new Promise((ok, fail) => out.end((e) => (e ? fail(e) : ok())));

export async function streamUpload(req, { open, drop, limit, beforeFile }) {
  const bad = () => new HttpError(400, 'The upload could not be read');
  const boundary = boundaryOf(req.headers);
  if (!boundary) throw new HttpError(415, 'Unsupported content type');
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) throw new HttpError(413, 'The file is too big');
  const delim = Buffer.from(`\r\n--${boundary}`);
  const fields = new URLSearchParams();
  let buf = Buffer.from('\r\n'); // so the first boundary looks like every other one
  let state = 'delim';
  let total = 0;
  let fieldBytes = 0;
  let parts = 0;
  let file = null;
  let out = null;
  let head = null;

  async function step() {
    for (;;) {
      if (state === 'end') { buf = Buffer.alloc(0); return; }
      if (state === 'delim') {
        if (buf.length < delim.length + 2) return;
        if (!buf.subarray(0, delim.length).equals(delim)) throw bad();
        const after = buf.subarray(delim.length, delim.length + 2).toString('latin1');
        buf = buf.subarray(delim.length + 2);
        if (after === '--') { state = 'end'; continue; }
        if (after !== '\r\n') throw bad();
        state = 'head';
      } else if (state === 'head') {
        const at = buf.indexOf('\r\n\r\n');
        if (at < 0) { if (buf.length > MAX_HEAD) throw bad(); return; }
        const text = buf.subarray(0, at).toString('utf8');
        buf = buf.subarray(at + 4);
        if ((parts += 1) > MAX_PARTS) throw bad();
        const disp = /^content-disposition:\s*form-data;([^\r\n]*)$/im.exec(text);
        const name = disp && /[;\s]name="([^"\r\n]{1,60})"/i.exec(`;${disp[1]}`);
        if (!name) throw bad();
        const fname = /[;\s]filename="([^"\r\n]{0,200})"/i.exec(`;${disp[1]}`);
        head = { name: name[1] };
        if (fname) {
          if (file) throw bad(); // one file only
          // false: the bytes are read and thrown away, nothing is opened
          out = (await beforeFile(fields, fname[1])) === false ? null : open(`${randomUUID()}.upload`);
          file = { field: name[1], filename: fname[1], path: out?.path ?? '', size: 0 };
          state = 'file';
        } else state = 'field';
      } else if (state === 'field') {
        const at = buf.indexOf(delim);
        if (at < 0) { if (fieldBytes + buf.length > MAX_FIELDS) throw new HttpError(413, 'Too big'); return; }
        fieldBytes += at;
        if (fieldBytes > MAX_FIELDS) throw new HttpError(413, 'Too big');
        fields.append(head.name, buf.subarray(0, at).toString('utf8'));
        buf = buf.subarray(at);
        state = 'delim';
      } else { // file
        const at = buf.indexOf(delim);
        const upto = at >= 0 ? at : buf.length - delim.length + 1;
        if (upto > 0) { if (out) await write(out, buf.subarray(0, upto)); file.size += upto; buf = buf.subarray(upto); }
        if (at < 0) return;
        if (out) await close(out);
        out = null;
        state = 'delim';
      }
    }
  }

  try {
    for await (const chunk of req) {
      total += chunk.length;
      if (total > limit) throw new HttpError(413, 'The file is too big');
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      await step();
    }
    if (state !== 'end' || out) throw bad();
    return { fields, file };
  } catch (e) {
    if (out) out.destroy();
    if (file?.path) drop(file.path);
    throw e;
  }
}
