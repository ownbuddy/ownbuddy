// A plain line by line difference between two texts, for the confirm page of "Your rules". Pure.
// Returns [{ type: 'added' | 'removed', line }] in the order of the text. Longest common lines stay out of the answer.
const MAX_CELLS = 4_000_000;

const split = (t) => (t ? t.replace(/\r\n/g, '\n').split('\n') : []);

export function lineDiff(before, after) {
  const a = split(before);
  const b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  const out = [];
  if ((x.length + 1) * (y.length + 1) > MAX_CELLS) {
    // Too big to line up: a line counts as kept when it exists on the other side too.
    const inY = new Set(y); const inX = new Set(x);
    for (const l of x) if (!inY.has(l)) out.push({ type: 'removed', line: l });
    for (const l of y) if (!inX.has(l)) out.push({ type: 'added', line: l });
    return out;
  }
  const w = y.length + 1;
  const t = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i -= 1) {
    for (let j = y.length - 1; j >= 0; j -= 1) {
      t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
  }
  let i = 0; let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i += 1; j += 1; }
    else if (j < y.length && (i === x.length || t[i * w + j + 1] > t[(i + 1) * w + j])) { out.push({ type: 'added', line: y[j] }); j += 1; }
    else { out.push({ type: 'removed', line: x[i] }); i += 1; }
  }
  return out;
}
