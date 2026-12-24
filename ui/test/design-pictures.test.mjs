// The pictures of the CV designs that come with Ownbuddy. A one page design ends above the
// bottom margin, so the last rows of its picture must be white. Two pictures once had the
// name a second time down there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const DIR = new URL('../static/designs/', import.meta.url);

// The rows of an 8 bit PNG without interlacing (what the browser writes), as raw colour bytes.
function rowsOf(png) {
  const width = png.readUInt32BE(16);
  const channels = { 2: 3, 6: 4 }[png[25]];
  assert.ok(png[24] === 8 && channels && png[28] === 0, 'a plain 8 bit colour PNG');
  const parts = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const data = inflateSync(Buffer.concat(parts));
  const size = width * channels;
  const rows = [];
  let up = Buffer.alloc(size);
  for (let at = 0; at < data.length; at += size + 1) {
    const kind = data[at];
    const row = Buffer.from(data.subarray(at + 1, at + 1 + size));
    for (let i = 0; i < size; i += 1) {
      const a = i < channels ? 0 : row[i - channels];
      const b = up[i];
      const c = i < channels ? 0 : up[i - channels];
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      row[i] += [0, a, b, (a + b) >> 1, paeth][kind];
    }
    rows.push(row);
    up = row;
  }
  return rows;
}

const { designs } = JSON.parse(readFileSync(new URL('designs.json', DIR), 'utf8'));
for (const [name, design] of Object.entries(designs).filter(([, d]) => d.pages === 1)) {
  test(`the picture of the ${name} design has nothing below its text`, () => {
    const rows = rowsOf(readFileSync(new URL(design.picture, DIR)));
    assert.equal(rows.length, 1123, 'a whole A4 page');
    assert.ok(rows.slice(0, 200).some((row) => row.some((v) => v < 100)), 'the name is at the top');
    const inked = rows.slice(-40).filter((row) => row.some((v) => v < 200)).length;
    assert.equal(inked, 0, 'the last rows are white');
  });
}
