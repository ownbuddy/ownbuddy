// The text of a Word (.docx) file, read here with zlib only: no other program, nothing written to disk.
// A .docx is a zip of XML parts. Sizes written in the zip are not trusted: unpacking stops at MAX_XML bytes of real output,
// all parts together, so a zip bomb cannot fill the memory. Only the body, header and footer parts are unpacked.
import { inflateRawSync } from 'node:zlib';

const MAX_XML = 20 * 1024 * 1024;
const MAX_ENTRIES = 1000;
const MAX_HEADERS = 10; // header and footer parts
const PART = /^word\/(document|header\d*|footer\d*)\.xml$/;
const END = Buffer.from('504b0506', 'hex');
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

class TooBig extends Error {}

// [{ name, method, size, at }] of the wanted parts, from the list at the end of the zip.
function parts(zip) {
  const end = zip.lastIndexOf(END);
  if (end < 0) throw new Error('not a whole zip');
  const count = zip.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw new TooBig();
  const found = new Map();
  let pos = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(pos) !== 0x02014b50) throw new Error('bad list');
    const nameLength = zip.readUInt16LE(pos + 28);
    const name = zip.toString('utf8', pos + 46, pos + 46 + nameLength);
    if (PART.test(name)) found.set(name, { name, method: zip.readUInt16LE(pos + 10), size: zip.readUInt32LE(pos + 20), at: zip.readUInt32LE(pos + 42) });
    pos += 46 + nameLength + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
  }
  return [...found.values()];
}

function unpack(zip, part, room) {
  if (zip.readUInt32LE(part.at) !== 0x04034b50) throw new Error('bad entry');
  const start = part.at + 30 + zip.readUInt16LE(part.at + 26) + zip.readUInt16LE(part.at + 28);
  if (room < 1) throw new TooBig();
  if (part.method === 8) {
    try { return inflateRawSync(zip.subarray(start), { maxOutputLength: room }); } // it stops where the packed data ends
    catch (e) { throw e.code === 'ERR_BUFFER_TOO_LARGE' ? new TooBig() : e; }
  }
  if (part.method !== 0) throw new Error('unknown packing');
  const data = zip.subarray(start, start + part.size);
  if (data.length > room) throw new TooBig();
  return data;
}

const decode = (s) => s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (all, e) => {
  if (e[0] !== '#') return ENTITY[e];
  const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n <= 0x10ffff ? String.fromCodePoint(n) : '';
});

// The words of one XML part, a line per paragraph; list items start with "- ". Stops once past max characters.
function words(xml, max) {
  let out = '';
  let line = '';
  let inText = false;
  let bullet = false;
  let skip = 0; // inside mc:Fallback, the second copy of a text box
  for (const [, tag, text] of xml.matchAll(/<([^<>]*)>|([^<]+)/g)) {
    if (text !== undefined) { if (inText && !skip) line += decode(text); continue; }
    const closing = tag.startsWith('/');
    const empty = tag.endsWith('/');
    const name = /^\/?([\w:]*)/.exec(tag)[1];
    if (name === 'mc:Fallback' && !empty) skip += closing ? -1 : 1;
    if (skip) continue;
    if (name === 'w:t') inText = !closing && !empty;
    else if (name === 'w:tab' && empty && !/w:pos=/.test(tag)) line += '\t';
    else if (name === 'w:br' || name === 'w:cr') line += '\n';
    else if (name === 'w:numPr') bullet = true;
    else if (name === 'w:p' && (closing || empty)) {
      if (line.trim()) out += `${bullet ? '- ' : ''}${line}\n`;
      line = '';
      bullet = false;
      if (out.length > max) break;
    }
  }
  return out;
}

// { text } (header, body, footer) or { error: 'big' | 'failed' }. maxChars: reading stops soon after it.
export function docxText(zip, maxChars) {
  try {
    const list = parts(zip);
    const body = list.find((p) => p.name === 'word/document.xml');
    if (!body) return { error: 'failed' };
    const around = (kind) => list.filter((p) => p.name.startsWith(`word/${kind}`)).slice(0, MAX_HEADERS);
    let room = MAX_XML;
    let text = '';
    const seen = new Set();
    for (const part of [...around('header'), body, ...around('footer')]) {
      const xml = unpack(zip, part, room);
      room -= xml.length;
      const found = words(xml.toString('utf8'), maxChars);
      if (!seen.has(found)) text += found; // Word often repeats the same header for first and other pages
      seen.add(found);
      if (text.length > maxChars) break;
    }
    return { text: text.replace(/\u0000/g, '') };
  } catch (e) {
    return { error: e instanceof TooBig ? 'big' : 'failed' };
  }
}
