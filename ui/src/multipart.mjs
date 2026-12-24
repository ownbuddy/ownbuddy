// Reads one multipart/form-data request body (the CV file upload), with the same size cap and the same CSRF field as every form.
// Zero dependencies. Text parts become a URLSearchParams (so checkToken and the actions read them as usual); file parts are
// returned as { name: { filename, data } } and never touch the disk here. Only the routes in MULTIPART_ROUTES may send one.
import { HttpError, MAX_FORM_BYTES, checkContentType, readForm } from './http.mjs';

export const MULTIPART_ROUTES = Object.freeze(['/career/do/cv-upload']);
const MAX_PARTS = 12;
const MAX_HEADER = 2048;
export const MAX_CV_FILE = 10 * 1024 * 1024; // the one file of the upload route
const CV_TOO_BIG = 'The file is too big. The limit is 10 MB. Save a smaller PDF, or paste the text of your CV instead.';

const typeOf = (headers) => String(headers['content-type'] ?? '');
export const isMultipart = (headers) => typeOf(headers).split(';')[0].trim().toLowerCase() === 'multipart/form-data';

function boundaryOf(headers) {
  const m = /;\s*boundary=(?:"([^"\r\n]{1,70})"|([^;\s"]{1,70}))/i.exec(typeOf(headers));
  return m ? (m[1] ?? m[2]) : '';
}

function readBody(req, limit) {
  return new Promise((ok, fail) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) return fail(new HttpError(413, 'Too big'));
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; req.removeAllListeners('data'); fn(v); } };
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.pause(); return finish(fail, new HttpError(413, 'Too big')); }
      chunks.push(c);
    });
    req.on('end', () => finish(ok, Buffer.concat(chunks)));
    req.on('error', (e) => finish(fail, e));
  });
}

// Pure: splits a body into parts. Returns { fields, files } or throws HttpError 400.
export function parseMultipart(body, boundary, { many = false } = {}) {
  const bad = () => new HttpError(400, 'The upload could not be read');
  if (!boundary) throw bad();
  const dash = Buffer.from(`--${boundary}`);
  const sep = Buffer.from(`\r\n--${boundary}`);
  if (body.indexOf(dash) !== 0) throw bad();
  const fields = new URLSearchParams();
  const files = {};
  const list = [];
  let pos = dash.length;
  for (let n = 0; ; n += 1) {
    if (n >= MAX_PARTS) throw bad();
    if (body.subarray(pos, pos + 2).toString('latin1') === '--') break; // the closing line
    if (body.subarray(pos, pos + 2).toString('latin1') !== '\r\n') throw bad();
    pos += 2;
    const headEnd = body.indexOf('\r\n\r\n', pos);
    if (headEnd < 0 || headEnd - pos > MAX_HEADER) throw bad();
    const head = body.subarray(pos, headEnd).toString('utf8');
    const end = body.indexOf(sep, headEnd + 4);
    if (end < 0) throw bad();
    const data = body.subarray(headEnd + 4, end);
    pos = end + sep.length;
    const disp = /^content-disposition:\s*form-data;([^\r\n]*)$/im.exec(head);
    const name = disp && /[;\s]name="([^"\r\n]{1,60})"/i.exec(`;${disp[1]}`);
    if (!name) throw bad();
    const file = /[;\s]filename="([^"\r\n]{0,200})"/i.exec(`;${disp[1]}`);
    if (file) {
      if (Object.hasOwn(files, name[1]) && !many) throw bad();
      if (!Object.hasOwn(files, name[1])) files[name[1]] = { filename: file[1], data };
      list.push({ field: name[1], filename: file[1], data });
    } else fields.append(name[1], data.toString('utf8'));
  }
  return { fields, files, list };
}

// Reads the body of a POST: a urlencoded form, or (only on a MULTIPART_ROUTES path) a multipart one. Returns { params, files }.
export async function readRequestBody(req, path, limit = MAX_FORM_BYTES) {
  if (isMultipart(req.headers)) {
    if (!MULTIPART_ROUTES.includes(path)) throw new HttpError(415, 'Unsupported content type');
    let body;
    try {
      body = await readBody(req, MAX_CV_FILE + MAX_FORM_BYTES);
    } catch (e) {
      if (e.status !== 413) throw e;
      req.resume(); // answered at once; the rest is thrown away as it comes, so the browser still gets the sentence
      throw Object.assign(new HttpError(413, CV_TOO_BIG), { keepOpen: true });
    }
    const { fields, files } = parseMultipart(body, boundaryOf(req.headers));
    if (files.file && files.file.data.length > MAX_CV_FILE) throw new HttpError(413, CV_TOO_BIG);
    return { params: fields, files };
  }
  checkContentType(req.headers);
  return { params: await readForm(req, limit), files: {} };
}

// Reads a multipart body with several files under one field name (receipt photos). Returns { fields, list }.
export async function readManyFiles(req, limit) {
  if (!isMultipart(req.headers)) throw new HttpError(415, 'Unsupported content type');
  const { fields, list } = parseMultipart(await readBody(req, limit), boundaryOf(req.headers), { many: true });
  return { fields, list };
}
