// A small YAML reader for the shapes the evaluator writes in a report's Machine Summary block
// (scalars, lists of text, lists of maps, one level of maps). Written with indexOf and slices,
// no backtracking patterns, so a hostile file is read in linear time. Stands in for a YAML library.
const MAX_LINE = 2000; // a line is cut to this before any text work
const cut = (s, n = MAX_LINE) => (s.length > n ? s.slice(0, n) : s);
const isSpace = (c) => c === ' ' || c === '\t' || c === '\r';
const isLetter = (c) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');

// Trim of spaces, tabs and carriage returns only, by index (no pattern).
export function trim(s) {
  let a = 0;
  let b = s.length;
  while (a < b && isSpace(s[a])) a++;
  while (b > a && isSpace(s[b - 1])) b--;
  return s.slice(a, b);
}
const indentOf = (s) => { let i = 0; while (i < s.length && isSpace(s[i])) i++; return i; };

function unquote(v) {
  const s = trim(v);
  if (s.length >= 2 && s[0] === '"' && s.endsWith('"')) {
    let out = '';
    for (let i = 1; i < s.length - 1; i++) {
      if (s[i] === '\\' && i + 1 < s.length - 1) { i++; out += s[i] === 'n' ? ' ' : s[i]; } else out += s[i];
    }
    return out;
  }
  if (s.length >= 2 && s[0] === "'" && s.endsWith("'")) return s.slice(1, -1).split("''").join("'");
  const hash = s.indexOf(' #');
  return hash >= 0 ? trim(s.slice(0, hash)) : s;
}

const isKey = (k) => {
  if (!k) return false;
  for (const c of k) if (!(isLetter(c) || (c >= '0' && c <= '9') || c === '_')) return false;
  return true;
};

// "key: value" or "key:" with a plain identifier key. Returns [key, rest] or null.
function keyValue(s) {
  const at = s.indexOf(':');
  if (at <= 0) return null;
  const key = s.slice(0, at);
  if (!isKey(key)) return null;
  const rest = s.slice(at + 1);
  if (rest !== '' && !isSpace(rest[0])) return null;
  return [key, trim(rest)];
}

const scalar = (v) => {
  const s = unquote(v);
  if (!(trim(v).startsWith('"') || trim(v).startsWith("'")) && (s === 'null' || s === '~')) return null;
  return s;
};

// Parses a block: the lines under a key, or the whole fence. Returns a string, list, map or null.
function parseValue(rest, kids) {
  const r = trim(rest);
  if (r === '[]') return [];
  if (r !== '') return scalar(r);
  const body = kids.filter((l) => trim(l) !== '');
  if (!body.length) return null;
  const first = trim(body[0]);
  if (first === '-' || first.startsWith('- ')) {
    const list = [];
    let item = null;
    for (const l of body) {
      const t = trim(l);
      if (t === '-' || t.startsWith('- ')) {
        const text = trim(t.slice(1));
        const kv = keyValue(text);
        if (kv) { item = { [kv[0]]: scalar(kv[1]) }; list.push(item); } else { item = null; list.push(scalar(text)); }
      } else if (item) {
        const kv = keyValue(t);
        if (kv) item[kv[0]] = scalar(kv[1]);
      }
    }
    return list;
  }
  const map = {};
  for (const l of body) {
    const kv = keyValue(trim(l));
    if (kv) map[kv[0]] = scalar(kv[1]);
  }
  return map;
}

export function parseYaml(lines) {
  const out = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    i++;
    if (indentOf(line) !== 0 || trim(line) === '' || line[0] === '#') continue;
    const kv = keyValue(trim(cut(line)));
    if (!kv) continue;
    const kids = [];
    while (i < lines.length && (trim(lines[i]) === '' || indentOf(lines[i]) > 0 || lines[i].startsWith('- ') || lines[i] === '-')) {
      kids.push(cut(lines[i]));
      i++;
    }
    out[kv[0]] = parseValue(kv[1], kids);
  }
  return out;
}
