// The square code a phone camera reads: byte mode, level L, versions 1 to 6 (up to 134 bytes). No dependency.
// A longer text gives null, and the person types the address.
import { html } from '../html.mjs';

// Per version 1 to 6: data bytes, check bytes per block, blocks.
const VERSIONS = [[19, 7, 1], [34, 10, 1], [55, 15, 1], [80, 20, 1], [108, 26, 1], [136, 18, 2]];
export const QR_MAX_BYTES = VERSIONS[5][0] - 2; // the mode and length take two bytes
const EDGE = 4; // white modules around the square, needed by cameras

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// Multiply in GF(256), the field of the check bytes.
function times(a, b) {
  let r = 0;
  for (let i = 7; i >= 0; i--) r = ((r << 1) ^ ((r >>> 7) * 0x11d)) ^ (((b >>> i) & 1) * a);
  return r;
}

// Reed-Solomon: the check bytes of one block.
function check(data, count) {
  const divisor = [...Array(count - 1).fill(0), 1];
  for (let i = 0, root = 1; i < count; i++, root = times(root, 2)) {
    for (let j = 0; j < count; j++) divisor[j] = times(divisor[j], root) ^ (divisor[j + 1] ?? 0);
  }
  const rest = Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    divisor.forEach((d, i) => { rest[i] ^= times(d, factor); });
  }
  return rest;
}

// The bytes in the order they are placed: header, text, filling, then the blocks interleaved.
function codewords(bytes, [size, checks, blocks]) {
  const bits = [];
  const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(4, 4); // byte mode
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  push(0, 4); // the end mark; with it the bits are whole bytes
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < size; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = Array.from({ length: blocks }, (_, i) => data.slice((i * size) / blocks, ((i + 1) * size) / blocks));
  const weave = (lists) => lists[0].flatMap((_, i) => lists.map((list) => list[i]));
  return [...weave(parts), ...weave(parts.map((p) => check(p, checks)))];
}

// The fixed parts: finder squares, timing lines, the alignment square. `used` marks what data must leave alone.
function frame(version) {
  const n = 17 + 4 * version;
  const grid = Array.from({ length: n }, () => Array(n).fill(false));
  const used = Array.from({ length: n }, () => Array(n).fill(false));
  const set = (x, y, dark) => { grid[y][x] = dark; used[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const square = (cx, cy, r, dark) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, dark(Math.max(Math.abs(dx), Math.abs(dy))));
    }
  };
  for (const [x, y] of [[3, 3], [n - 4, 3], [3, n - 4]]) square(x, y, 4, (d) => d !== 2 && d !== 4);
  if (version > 1) square(n - 7, n - 7, 2, (d) => d !== 1);
  format(set, n, 0); // keeps its places free; written again with the chosen mask
  return { n, grid, used, set };
}

// Level and mask, 15 bits, written twice.
function format(set, n, mask) {
  const value = (1 << 3) | mask; // 01 is level L
  let rest = value;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const bits = ((value << 10) | rest) ^ 0x5412;
  const bit = (i) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i < 15; i++) {
    if (i < 6) set(8, i, bit(i));
    else if (i < 8) set(8, i + 1, bit(i));
    else if (i === 8) set(7, 8, bit(i));
    else set(14 - i, 8, bit(i));
    if (i < 8) set(n - 1 - i, 8, bit(i));
    else set(8, n - 15 + i, bit(i));
  }
  set(8, n - 8, true);
}

// Two columns at a time from the right, up and down in turn, skipping the timing column.
function place({ n, grid, used }, bytes) {
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? n - 1 - step : step;
        if (used[y][x] || i >= bytes.length * 8) continue;
        grid[y][x] = ((bytes[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
}

// How hard a picture is to read: long runs, blocks, shapes like a finder square, too much of one colour.
function penalty(grid) {
  const n = grid.length;
  let score = 0, dark = 0;
  const lines = [...grid, ...grid.map((_, x) => grid.map((row) => row[x]))].map((line) => line.map((c) => (c ? '1' : '0')).join(''));
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
    score += 40 * (`0000${line}0000`.match(/(?=00001011101|10111010000)/g) ?? []).length;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const c = grid[y][x];
    if (c) dark++;
    if (x < n - 1 && y < n - 1 && grid[y][x + 1] === c && grid[y + 1][x] === c && grid[y + 1][x + 1] === c) score += 3;
  }
  return score + 10 * Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5);
}

// Rows of booleans, true is black. null when the text is too long.
export function qrMatrix(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  const index = VERSIONS.findIndex(([size]) => bytes.length <= size - 2);
  if (index < 0) return null;
  const base = frame(index + 1);
  place(base, codewords(bytes, VERSIONS[index]));
  let best = null;
  MASKS.forEach((flip, mask) => {
    const grid = base.grid.map((row, y) => row.map((c, x) => (base.used[y][x] ? c : c !== flip(x, y))));
    format((x, y, dark) => { grid[y][x] = dark; }, base.n, mask);
    const score = penalty(grid);
    if (!best || score < best.score) best = { grid, score };
  });
  return best.grid;
}

// An inline SVG, black on white in both themes. The text itself is not written into it. qrHtml is for a page.
export function qrHtml(text) {
  const grid = qrMatrix(text);
  if (!grid) return null;
  const size = grid.length + 2 * EDGE;
  const path = grid.flatMap((row, y) => row.map((c, x) => (c ? `M${x + EDGE} ${y + EDGE}h1v1h-1z` : ''))).join('');
  return html`<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="Square code to scan with the iPhone camera" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${path}"/></svg>`;
}
export const qrSvg = (text) => qrHtml(text)?.__html ?? null;
