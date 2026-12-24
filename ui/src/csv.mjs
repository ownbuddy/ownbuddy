// parseCsv(text) -> [{ column: value }]. First row is the header (names trimmed, lower-cased).
// parseCsvDetailed(text) -> { rows, bad }: bad counts the lines swallowed by a quote that never closes.
// A quote opens a quoted field only at the start of a field; elsewhere it is a literal character.
// Handles quoted fields, commas and line breaks inside quotes, "" as a quote, CRLF, a BOM.
// Missing cells are '', blank lines are skipped, extra cells are dropped.

export function parseCsv(text) {
  return parseCsvDetailed(text).rows;
}

export function parseCsvDetailed(text) {
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  let any = false;
  let atStart = true;
  let rowStart = 0;
  const endRow = () => {
    row.push(cur);
    if (!(row.length === 1 && row[0].trim() === '' && !any)) rows.push(row);
    row = []; cur = ''; any = false; atStart = true;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && atStart) { quoted = true; any = true; atStart = false; }
    else if (c === ',') { row.push(cur); cur = ''; any = true; atStart = true; }
    else if (c === '\r') { if (s[i + 1] === '\n') i++; endRow(); rowStart = i + 1; }
    else if (c === '\n') { endRow(); rowStart = i + 1; }
    else { cur += c; any = true; atStart = false; }
  }
  let bad = 0;
  if (quoted) {
    // The open quote swallowed the rest of the file: drop that record and count its non-blank lines.
    bad = s.slice(rowStart).split(/\r\n|\r|\n/).filter((l) => l.trim() !== '').length;
  } else if (cur !== '' || row.length || any) endRow();
  if (rows.length === 0) return { rows: [], bad };
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const out = rows.slice(1).map((r) => {
    const o = {};
    headers.forEach((h, k) => { o[h] = (r[k] ?? '').trim(); });
    return o;
  });
  return { rows: out, bad };
}
